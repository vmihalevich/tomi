import { Router } from 'express';
import { z } from 'zod';
import { q, one } from '../db/pool.js';
import { grantCredits, limits } from '../billing.js';
import { MAIL_WARNING, PRICE_STALE_DAYS } from '../config.js';
import { PROVIDERS, providerStatus } from '../ai/registry.js';
import { REASONING_FLOORS, reasoningFloorAllowed, reasoningVocab } from '../ai/providers.js';
import { statsOverview, usageDaily, usageHourly, usageByModel, recentCredits } from '../analytics.js';
import {
  normaliseRange, overview, activeUsers, retention, returnFrequency, sessionStats,
  geography, platforms, referrers, funnel, costSeries, modelBreakdown, spendByKind,
  errorBreakdown, memoryStats, storageStats, type Range,
} from '../analytics-extra.js';

export const adminRouter = Router();

const Id = z.coerce.number().int().positive();
const Days = z.coerce.number().int().min(1).max(90).catch(30);
const Limit = z.coerce.number().int().min(1).max(200).catch(50);

/**
 * Builds `SET a = $1, b = $2` from an explicit column list.
 *
 * The previous version iterated Object.entries() of the parsed body and interpolated the
 * keys straight into SQL. It happened to be safe only because zod strips unknown keys by
 * default — swap the validator, or add one `.loose()`, and it becomes column-name
 * injection (`UPDATE users SET role = 'admin' …`). Four lines to remove a whole class of
 * future bug.
 */
function setClause<T extends object>(data: T, allowed: readonly (keyof T)[]): { sql: string; vals: unknown[] } {
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const k of allowed) {
    if (!(k in data)) continue;
    sets.push(`${String(k)} = $${sets.length + 1}`);
    vals.push(data[k]);
  }
  return { sql: sets.join(', '), vals };
}

// ---- overview & analytics (SQL lives in analytics.ts so smoke can run it) ----
adminRouter.get('/stats', async (_req, res) => {
  res.json(await statsOverview());
});

adminRouter.get('/usage/daily', async (req, res) => {
  res.json(await usageDaily(Days.parse(req.query.days ?? 30)));
});

const TzOffset = z.coerce.number().int().min(-840).max(840).catch(0);

adminRouter.get('/usage/hourly', async (req, res) => {
  res.json(await usageHourly(Days.parse(req.query.days ?? 7), TzOffset.parse(req.query.tz ?? 0)));
});

adminRouter.get('/usage/by-model', async (_req, res) => {
  res.json(await usageByModel());
});

adminRouter.get('/credits/recent', async (req, res) => {
  res.json(await recentCredits(
    Limit.parse(req.query.limit ?? 50),
    z.coerce.number().int().positive().optional().parse(req.query.before),
  ));
});

// ---- analytics over an arbitrary window ----
//
// Everything above answers "the last N days" or "this month", which are the only two
// questions the old panel could ask. These take a date range, read the daily rollup for
// anything settled and the raw tables for today, and cover engagement, geography, cost and
// memory — the dashboard's whole surface.

const range = (req: { query: Record<string, unknown> }): Range =>
  normaliseRange(
    typeof req.query.from === 'string' ? req.query.from : undefined,
    typeof req.query.to === 'string' ? req.query.to : undefined,
  );

adminRouter.get('/analytics/overview', async (req, res) => {
  res.json({ range: range(req), cards: await overview(range(req)) });
});

adminRouter.get('/analytics/active', async (req, res) => {
  res.json(await activeUsers(range(req)));
});

adminRouter.get('/analytics/retention', async (req, res) => {
  const cohort = req.query.cohort === 'month' ? 'month' : 'week';
  const span = z.coerce.number().int().min(2).max(26).catch(12).parse(req.query.span ?? 12);
  res.json(await retention(cohort, span));
});

adminRouter.get('/analytics/frequency', async (req, res) => {
  res.json(await returnFrequency(range(req)));
});

adminRouter.get('/analytics/sessions', async (req, res) => {
  res.json(await sessionStats(range(req)));
});

adminRouter.get('/analytics/geo', async (req, res) => {
  const r = range(req);
  const [countries, platform, refs] = await Promise.all([geography(r), platforms(r), referrers(r)]);
  res.json({ countries, platforms: platform, referrers: refs });
});

adminRouter.get('/analytics/funnel', async (req, res) => {
  res.json(await funnel(range(req)));
});

adminRouter.get('/analytics/series', async (req, res) => {
  res.json(await costSeries(range(req)));
});

adminRouter.get('/ai/models', async (req, res) => {
  res.json(await modelBreakdown(range(req)));
});

adminRouter.get('/ai/kinds', async (req, res) => {
  res.json(await spendByKind(range(req)));
});

adminRouter.get('/ai/errors', async (req, res) => {
  res.json(await errorBreakdown(range(req)));
});

adminRouter.get('/memory/stats', async (_req, res) => {
  res.json(await memoryStats());
});

adminRouter.get('/system', async (_req, res) => {
  const [storage, pending] = await Promise.all([
    storageStats(),
    one<{ n: number; oldest: string | null }>(
      `SELECT count(*)::int AS n, min(created_at) AS oldest FROM usage_events WHERE pending`,
    ),
  ]);
  res.json({
    ...storage,
    pending_reservations: pending,
    uptime_seconds: Math.round(process.uptime()),
    node: process.version,
    memory_rss_bytes: process.memoryUsage().rss,
    // Configuration the box is running *without*. An array rather than one field because the
    // next one of these will want to arrive without a second endpoint — and because the panel
    // is the only place an operator reliably looks: a boot log is read once, by whoever
    // happened to be watching the deploy.
    warnings: [MAIL_WARNING].filter((w): w is string => Boolean(w)),
  });
});

// ---- users ----
// Lists page properly rather than stopping at 200 rows and saying nothing.
//
// Every list here was capped and silently truncated, so a panel over 200 users showed 200
// users and looked complete. The audit trail pages by id, which is stable while new rows
// arrive; the user list pages by offset, because it is ordered by spend and an id cursor
// would skip rows as the ordering shifts under it.
const Offset = z.coerce.number().int().min(0).max(100_000).catch(0);
const Before = z.coerce.number().int().positive().optional();

adminRouter.get('/users', async (req, res) => {
  const search = String(req.query.q ?? '').trim().slice(0, 200);
  const limit = Limit.parse(req.query.limit ?? 50);
  const offset = Offset.parse(req.query.offset ?? 0);

  res.json(
    await q(
      `SELECT u.id, u.email, u.role, u.credits_micros, u.disabled,
              u.created_at, u.last_seen_at, u.unlimited,
              COALESCE(m.month_micros, 0) AS month_micros,
              COALESCE(m.calls, 0) AS month_calls
         FROM users u
         LEFT JOIN (
           SELECT user_id, sum(cost_micros) AS month_micros, count(*) AS calls
             FROM usage_events
            WHERE created_at >= date_trunc('month', now())
            GROUP BY user_id
         ) m ON m.user_id = u.id
        WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%')
        ORDER BY COALESCE(m.month_micros, 0) DESC, u.id DESC
        LIMIT $2 OFFSET $3`,
      [search, limit, offset],
    ),
  );
});

adminRouter.get('/users/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  const u = await one(
    `SELECT u.*, l.rpm_limit, l.rpd_limit, l.monthly_credits_micros AS monthly_cap_micros,
            pm.label AS preferred_model_label
       FROM users u
       CROSS JOIN usage_limits l
       LEFT JOIN models pm ON pm.id = u.preferred_model_pk
      WHERE u.id = $1`,
    [id.data],
  );
  if (!u) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  delete (u as any).pass; // never leave the server

  const [usage, credits, month] = await Promise.all([
    q(`SELECT id, provider, model_id, kind, in_tokens, out_tokens, cost_micros, estimated, ok, error, created_at
         FROM usage_events WHERE user_id = $1 ORDER BY id DESC LIMIT 50`, [id.data]),
    q(`SELECT id, delta_micros, reason, note, created_at
         FROM credit_events WHERE user_id = $1 ORDER BY id DESC LIMIT 50`, [id.data]),
    // What this user has spent this month, and when the allowance renews: the calendar
    // month, the same boundary refillIfDue() uses.
    one<{ micros: number; calls: number; resets_at: string }>(
      `SELECT COALESCE(sum(cost_micros), 0)::bigint AS micros,
              count(*)::int AS calls,
              (date_trunc('month', now()) + interval '1 month') AS resets_at
         FROM usage_events
        WHERE user_id = $1 AND created_at >= date_trunc('month', now())`,
      [id.data],
    ),
  ]);

  res.json({ user: u, usage, credits, month });
});

const UserPatch = z.object({
  /** trusted account: no balance check, no rate limit */
  unlimited: z.boolean().optional(),
  role: z.enum(['user', 'admin']).optional(),
  disabled: z.boolean().optional(),
});

adminRouter.patch('/users/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  const p = UserPatch.safeParse(req.body);
  if (!id.success || !p.success) {
    res.status(400).json({ error: 'unlimited, role or disabled expected' });
    return;
  }

  // an admin locking themselves out is a support ticket at best and a dead service at worst
  if (id.data === req.user!.id && (p.data.role === 'user' || p.data.disabled)) {
    res.status(400).json({ error: 'refusing to demote or disable yourself' });
    return;
  }
  const { sql, vals } = setClause(p.data, ['unlimited', 'role', 'disabled'] as const);
  if (!sql) {
    res.status(400).json({ error: 'nothing to change' });
    return;
  }

  // A role change or a ban must take effect immediately, not when the JWT expires — bumping
  // token_version is what makes authenticate() reject the tokens already out there.
  // `unlimited` is not carried in the token, so changing it does not sign anyone out.
  const revoke = p.data.role !== undefined || p.data.disabled !== undefined;
  vals.push(id.data);
  const upd = await q(
    `UPDATE users SET ${sql}${revoke ? ', token_version = token_version + 1' : ''}
      WHERE id = $${vals.length} RETURNING id`,
    vals,
  );
  if (!upd.length) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  res.json({ ok: true });
});

const Grant = z.object({
  micros: z.number().int(),
  note: z.string().max(200).optional(),
});

adminRouter.post('/users/:id/credits', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  const p = Grant.safeParse(req.body);
  if (!id.success || !p.success) {
    res.status(400).json({ error: 'micros (integer, may be negative) required' });
    return;
  }
  const balance = await grantCredits({
    userId: id.data,
    micros: p.data.micros,
    reason: p.data.micros >= 0 ? 'admin_grant' : 'admin_deduct',
    actorId: req.user!.id,
    note: p.data.note,
  });
  res.json({ ok: true, credits_micros: balance });
});

// ---- models & prices ----
adminRouter.get('/models', async (_req, res) => {
  const rows = await q<{ provider: string; model_id: string; kind: string; reasoning_floor: string | null }>(
    `SELECT *,
            (price_checked_at IS NULL
             OR price_checked_at < now() - ($1 || ' days')::interval) AS price_stale
       FROM models ORDER BY provider, model_id`, [PRICE_STALE_DAYS],
  );
  // a floor stored before validation existed, or by SQL, shows up here rather than on save
  res.json(rows.map((r) => ({
    ...r,
    reasoning_vocab: r.kind === 'chat' ? reasoningVocab(r.provider, r.model_id) ?? null : null,
    reasoning_floor_problem: floorProblem(r.provider, r.model_id, r.kind, r.reasoning_floor),
  })));
});

/**
 * Which providers exist, what each can serve, and whether its key is set here.
 *
 * The panel's model list is a list of rows; this is what those rows can be. Without it the
 * only way to find out that OPENAI_API_KEY is empty was to watch a user get "the model is
 * unavailable right now" — the server holds the key and the browser cannot see it, so the
 * panel could not say. It still cannot see the key: one boolean crosses the wire.
 */
adminRouter.get('/providers', async (_req, res) => {
  // How many rows each provider already has, so the panel can show "3 models · key set"
  // rather than a list of eight names with nothing attached to them.
  const counts = await q<{ provider: string; kind: string; n: number; on: number }>(
    `SELECT provider, kind, count(*)::int AS n,
            count(*) FILTER (WHERE enabled)::int AS on
       FROM models GROUP BY provider, kind`,
  );
  res.json({
    providers: providerStatus().map((p) => ({ ...p, reasoningFloors: REASONING_FLOORS[p.id] ?? null })),
    counts,
    /** what the memory column is wide; an embedding model of another width cannot be used */
    embeddingDims: 1536,
  });
});

/**
 * Add a model.
 *
 * Adding one used to mean writing a migration, which is why this table has rows for six
 * providers and keys for eight. Everything the row needs is here, and the three things
 * that are easy to get wrong are refused rather than accepted:
 *
 *  - a provider this code has no chat dialect for cannot be given `kind = 'chat'`. It
 *    would insert happily and then answer every user with "unknown provider".
 *  - a provider that lives somewhere other than its vendor's own address — Groq,
 *    ElevenLabs, a local box — must carry `base_url`, or every call 404s from the wrong
 *    host.
 *  - the row is inserted switched OFF and is never the default. Enabling is a second,
 *    deliberate click, after the price has been read off the provider's page: a row that
 *    arrived enabled with a guessed price would start charging real credits at it.
 */
/** mirrors the CHECK in 025; which values each provider takes is REASONING_FLOORS */
const ReasoningFloor = z.preprocess(
  // an emptied input clears the column, same as null
  (v) => (v === '' ? null : v),
  z.string().regex(/^[a-z0-9_]{1,32}$/, 'a reasoning floor is lowercase letters, digits and _').nullable(),
);

/** Why this floor cannot go on a row of this provider and kind, or null when it can. */
function floorProblem(
  provider: string, modelId: string, kind: string, floor: string | null | undefined,
): string | null {
  if (!floor) return null;
  if (kind !== 'chat') return 'a reasoning floor applies to chat models only';
  if (reasoningFloorAllowed(provider, floor, modelId)) return null;
  const label = PROVIDERS[provider]?.label ?? provider;
  const v = reasoningVocab(provider, modelId);
  if (!v) return `${label} has no reasoning setting — leave the floor empty`;
  const budget = v.budgetMax !== undefined ? ` or a thinking budget ${v.budgetMin ?? 0}–${v.budgetMax}` : '';
  return `${label} does not take reasoning floor "${floor}": use ${v.words.join(', ')}${budget}, or leave it empty for off`;
}

const ModelNew = z.object({
  provider: z.string().min(1).max(40),
  model_id: z.string().min(1).max(160),
  label: z.string().min(1).max(120),
  kind: z.enum(['chat', 'embedding', 'stt', 'tts']),
  unit: z.enum(['mtok', 'minute', 'mchar', 'second']).default('mtok'),
  price_in_micros_per_mtok: z.number().int().min(0),
  price_out_micros_per_mtok: z.number().int().min(0),
  price_cache_read_micros_per_mtok: z.number().int().min(0).default(0),
  price_cache_write_micros_per_mtok: z.number().int().min(0).default(0),
  max_output_tokens: z.number().int().min(1).max(8192).default(400),
  chars_per_token: z.number().min(0.1).max(10).default(2),
  min_billed_units: z.number().int().min(0).default(0),
  base_url: z.string().url().max(300).nullish(),
  param_style: z.enum(['classic', 'reasoning']).default('classic'),
  reasoning_floor: ReasoningFloor.nullish(),
  /** comma-separated ids for tts, exactly as the provider spells them */
  voices: z.string().max(500).nullish(),
  price_source: z.string().max(300).optional(),
});

adminRouter.post('/models', async (req, res) => {
  const p = ModelNew.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: p.error.issues[0]?.message ?? 'bad request' });
    return;
  }
  const m = p.data;
  const info = PROVIDERS[m.provider];
  if (!info) {
    res.status(400).json({ error: `unknown provider "${m.provider}"` });
    return;
  }
  if (m.kind === 'chat' && !info.chatDialect) {
    res.status(400).json({
      error: `${info.label} cannot serve chat: this server has no request dialect for it`,
    });
    return;
  }
  if (info.needsBaseUrl && !m.base_url) {
    res.status(400).json({ error: `${info.label} needs a base URL — it does not answer at a default address` });
    return;
  }
  const badFloor = floorProblem(m.provider, m.model_id, m.kind, m.reasoning_floor);
  if (badFloor) {
    res.status(400).json({ error: badFloor });
    return;
  }

  const existing = await one<{ id: number }>(
    'SELECT id FROM models WHERE provider = $1 AND model_id = $2', [m.provider, m.model_id],
  );
  if (existing) {
    res.status(409).json({ error: 'that provider already has a row for that model id' });
    return;
  }

  const row = await one<{ id: number }>(
    `INSERT INTO models (provider, model_id, label, kind, unit,
                         price_in_micros_per_mtok, price_out_micros_per_mtok,
                         price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
                         max_output_tokens, chars_per_token, min_billed_units,
                         base_url, param_style, voices, price_source, reasoning_floor,
                         enabled, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, false, false)
     RETURNING id`,
    [m.provider, m.model_id, m.label, m.kind, m.unit,
      m.price_in_micros_per_mtok, m.price_out_micros_per_mtok,
      m.price_cache_read_micros_per_mtok, m.price_cache_write_micros_per_mtok,
      m.max_output_tokens, m.chars_per_token, m.min_billed_units,
      m.base_url ?? null, m.param_style, m.voices ?? null, m.price_source ?? null,
      m.reasoning_floor ?? null],
  );
  res.json({ ok: true, id: row?.id });
});

const ModelPatch = z.object({
  label: z.string().max(120).optional(),
  price_in_micros_per_mtok: z.number().int().min(0).optional(),
  price_out_micros_per_mtok: z.number().int().min(0).optional(),
  price_cache_read_micros_per_mtok: z.number().int().min(0).optional(),
  price_cache_write_micros_per_mtok: z.number().int().min(0).optional(),
  max_output_tokens: z.number().int().min(1).max(8192).optional(),
  chars_per_token: z.number().min(0.1).max(10).optional(),
  min_billed_units: z.number().int().min(0).optional(),
  /** where this model answers. Changing it repoints the row at another host entirely. */
  base_url: z.string().url().max(300).nullish(),
  param_style: z.enum(['classic', 'reasoning']).optional(),
  reasoning_floor: ReasoningFloor.nullish(),
  voices: z.string().max(500).nullish(),
  enabled: z.boolean().optional(),
  /** chat rows only: the model reads images, so a camera frame may go with the turn */
  vision: z.boolean().optional(),
  /** stamp the price as verified now — only the human doing the checking can say this */
  mark_price_checked: z.boolean().optional(),
  price_source: z.string().max(300).optional(),
});

adminRouter.patch('/models/:id', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  const p = ModelPatch.safeParse(req.body);
  if (!id.success || !p.success) {
    res.status(400).json({ error: p.success ? 'bad id' : (p.error.issues[0]?.message ?? 'bad request') });
    return;
  }
  const { mark_price_checked, ...fields } = p.data;

  if (fields.reasoning_floor) {
    const row = await one<{ provider: string; model_id: string; kind: string }>(
      'SELECT provider, model_id, kind FROM models WHERE id = $1', [id.data],
    );
    if (!row) {
      res.status(404).json({ error: 'no such model' });
      return;
    }
    const badFloor = floorProblem(row.provider, row.model_id, row.kind, fields.reasoning_floor);
    if (badFloor) {
      res.status(400).json({ error: badFloor });
      return;
    }
  }

  const { sql, vals } = setClause(fields, [
    'label', 'price_in_micros_per_mtok', 'price_out_micros_per_mtok',
    'price_cache_read_micros_per_mtok', 'price_cache_write_micros_per_mtok',
    'max_output_tokens', 'chars_per_token', 'min_billed_units',
    'base_url', 'param_style', 'reasoning_floor', 'voices', 'enabled', 'price_source', 'vision',
  ] as const);

  const parts = sql ? [sql] : [];
  if (mark_price_checked) parts.push('price_checked_at = now()');
  if (!parts.length) {
    res.status(400).json({ error: 'nothing to change' });
    return;
  }
  vals.push(id.data);

  await q(`UPDATE models SET ${parts.join(', ')} WHERE id = $${vals.length}`, vals);
  res.json({ ok: true });
});

/** Switch the model everyone gets. One statement, takes effect on the next request. */
adminRouter.post('/models/:id/default', async (req, res) => {
  const id = Id.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'bad id' });
    return;
  }
  const m = await one<{ enabled: boolean; kind: string }>('SELECT enabled, kind FROM models WHERE id = $1', [id.data]);
  if (!m) {
    res.status(404).json({ error: 'no such model' });
    return;
  }
  if (!m.enabled) {
    res.status(400).json({ error: 'enable the model before making it the default' });
    return;
  }
  // Default is per kind — a default chat model and a default embedding model coexist.
  // Clearing the flag table-wide here would silently unset the embedding default and take
  // memory offline the next time anything tried to embed.
  await q('UPDATE models SET is_default = false WHERE is_default AND kind = $1', [m.kind]);
  await q('UPDATE models SET is_default = true WHERE id = $1', [id.data]);
  res.json({ ok: true });
});

// ---- limits ----
// One row for every account: the monthly allowance and the rate limits (billing.ts).
adminRouter.get('/limits', async (_req, res) => {
  res.json(await limits());
});

const LimitsPatch = z.object({
  monthly_credits_micros: z.number().int().min(0).optional(),
  rpm_limit: z.number().int().min(1).max(1000).optional(),
  rpd_limit: z.number().int().min(1).max(100000).optional(),
});

adminRouter.patch('/limits', async (req, res) => {
  const p = LimitsPatch.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: p.error.issues[0]?.message ?? 'bad request' });
    return;
  }
  const { sql, vals } = setClause(p.data, ['monthly_credits_micros', 'rpm_limit', 'rpd_limit'] as const);
  if (!sql) {
    res.status(400).json({ error: 'nothing to change' });
    return;
  }
  await q(`UPDATE usage_limits SET ${sql}, updated_at = now()`, vals);
  res.json({ ok: true });
});

// ---- release waiting list ----
// Collected by the public POST /api/notify from the four download pages. This is the only
// way to read it back; the panel has no screen for it yet, and does not need one until
// there is a build to announce. The counts come with the page because "how many are waiting
// for Windows" is the whole question — the addresses are what you export on the day.
adminRouter.get('/notify', async (req, res) => {
  const limit = Limit.parse(req.query.limit ?? 50);
  const offset = Offset.parse(req.query.offset ?? 0);
  const [by_platform, rows] = await Promise.all([
    q(`SELECT platform, count(*)::int AS n, max(created_at) AS latest
         FROM release_notify GROUP BY platform ORDER BY n DESC`),
    q(`SELECT id, email, platform, lang, created_at FROM release_notify
        ORDER BY id DESC LIMIT $1 OFFSET $2`, [limit, offset]),
  ]);
  res.json({ by_platform, rows });
});

// ---- recent activity ----
adminRouter.get('/usage/recent', async (req, res) => {
  const limit = Limit.parse(req.query.limit ?? 50);
  const before = Before.parse(req.query.before);
  res.json(
    await q(
      `SELECT e.id, e.user_id, u.email, e.provider, e.model_id, e.kind,
              e.in_tokens, e.out_tokens, e.cost_micros, e.estimated, e.ok, e.error,
              e.latency_ms, e.created_at, e.session_id, e.request_id
         FROM usage_events e JOIN users u ON u.id = e.user_id
        WHERE ($2::bigint IS NULL OR e.id < $2)
        ORDER BY e.id DESC LIMIT $1`,
      [limit, before ?? null],
    ),
  );
});
