/**
 * Cache accounting and provider-cost audit — part of `npm run smoke`.
 *
 * Runs against a dedicated priced model row so the expectations are exact integers and do not
 * move when the seeded price list does.
 */
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits, reserve, settle } from '../billing.js';
import { cacheHitRate } from '../analytics-extra.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const MODEL = 'cost-test-1';

export async function costSuite(check: Check, call: Call): Promise<void> {
  await q(
    `INSERT INTO models (provider, model_id, label, price_in_micros_per_mtok, price_out_micros_per_mtok,
                         price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok, enabled)
     VALUES ('costtest', $1, 'Cost test', 3000000, 15000000, 300000, 3750000, false)`,
    [MODEL],
  );
  const model = (await one<any>('SELECT * FROM models WHERE model_id = $1', [MODEL]))!;

  const mkUser = async (email: string, role = 'user'): Promise<{ id: number; tok: string }> => {
    const u = (await one<{ id: number }>(
      `INSERT INTO users (email, pass, role) VALUES ($1,'x',$2) RETURNING id`, [email, role],
    ))!;
    return { id: u.id, tok: signToken({ id: u.id, email, role: role as 'user', token_version: 0 }) };
  };
  const user = await mkUser('cost-user@test.io');
  const admin = await mkUser('cost-admin@test.io', 'admin');
  await grantCredits({ userId: user.id, micros: 50_000_000, reason: 'admin_grant' });

  // ---- settle persists the provider's own figure -------------------------------------
  const msgs = [{ content: 'hello' }];
  const settleOne = async (providerCostMicros?: number): Promise<number> => {
    const held = await reserve({ userId: user.id, model, system: 'sys', messages: msgs });
    await settle({
      userId: user.id, res: held,
      use: { in: 1000, out: 100, providerCostMicros },
      estimated: false, ok: true, latencyMs: 5,
    });
    return held.usageId;
  };
  const stored = async (id: number): Promise<string | null | undefined> =>
    (await one<{ p: string | null }>('SELECT provider_cost_micros AS p FROM usage_events WHERE id = $1', [id]))?.p;

  const withCost = await settleOne(4321);
  check('settle stores the provider-reported cost', Number(await stored(withCost)) === 4321, String(await stored(withCost)));
  const without = await settleOne();
  check('settle leaves it NULL when the provider reported nothing', (await stored(without)) === null);
  const zero = await settleOne(0);
  check('a reported zero stays zero, not NULL', (await stored(zero)) !== null && Number(await stored(zero)) === 0);
  const charged = await one<{ cost_micros: string }>('SELECT cost_micros FROM usage_events WHERE id = $1', [withCost]);
  check('the charge ignores the provider figure (1000 in + 100 out = 3000 + 1500)',
    Number(charged?.cost_micros) === 4500, String(charged?.cost_micros));

  // ---- aggregates over hand-made rows -----------------------------------------------
  await q(`DELETE FROM usage_events WHERE model_id = $1`, [MODEL]);
  const ins = (inT: number, read: number, write: number, cost: number, provider: number | null) =>
    q(
      `INSERT INTO usage_events (user_id, model_pk, provider, model_id, kind, pending, ok,
                                 in_tokens, out_tokens, cache_read_tokens, cache_write_tokens,
                                 cost_micros, provider_cost_micros)
       VALUES ($1,$2,'costtest',$3,'chat',false,true,$4,0,$5,$6,$7,$8)`,
      [user.id, model.id, MODEL, inT, read, write, cost, provider],
    );
  await ins(1000, 9001, 0, 120, 100);
  await ins(500, 1500, 2000, 40, 50);
  await ins(100, 0, 0, 999, null);

  // a day either side: the range is read in the database's time zone, the date here in UTC
  const day = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  const res = await call(`/api/admin/ai/models?from=${day(-1)}&to=${day(1)}`, { token: admin.tok });
  const row = (res.body as any[] | undefined)?.find((m) => m.model_id === MODEL);
  check('the admin endpoint lists the model with the new fields',
    res.status === 200 && !!row && 'cache_hit_rate' in row && 'saved_micros' in row && 'provider_cost_micros' in row,
    JSON.stringify(row ?? res.body));
  if (!row) return;

  // in 1600, read 10501, write 2000 → 10501 / 14101
  check('uncached input, cache read and write sums are exact',
    Number(row.in_tokens) === 1600 && Number(row.cache_read_tokens) === 10501 && Number(row.cache_write_tokens) === 2000,
    JSON.stringify(row));
  check('hit rate is read / (in + read + write)',
    Math.abs(row.cache_hit_rate - 10501 / 14101) < 1e-12, String(row.cache_hit_rate));
  // 10501 × (3_000_000 − 300_000) / 1e6 = 28352.7, rounded down
  check('saved micros are integer and rounded down', Number(row.saved_micros) === 28352, String(row.saved_micros));
  check('provider-reported cost covers only the rows that reported',
    Number(row.provider_reported_calls) === 2 && Number(row.provider_cost_micros) === 150
      && Number(row.our_cost_reported_micros) === 160,
    JSON.stringify(row));

  check('hit rate is null when there was no input at all', cacheHitRate(0, 0, 0) === null);
  check('hit rate is 1 when every input token came from cache', cacheHitRate(0, 500, 0) === 1);
}
