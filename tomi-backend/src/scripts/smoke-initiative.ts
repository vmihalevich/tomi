/**
 * Tomi speaking first: `/api/chat` with `initiative`. The provider is stubbed; what is checked is
 * what the server sends, bills, stores and refuses.
 */
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { tidyTurns, initiativeMessages, INITIATIVE_DAILY_MAX, INITIATIVE_MAX_OUT } from '../ai/initiative.js';
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';

type Check = (name: string, ok: boolean, detail?: string) => void;

const json = (v: unknown) => JSON.stringify(v);

export async function initiativeSuite(check: Check, baseUrl: string): Promise<void> {
  // ---- pure shaping ----
  const tidy = tidyTurns([
    { role: 'assistant', content: 'a1' },
    { role: 'assistant', content: 'a2' },
    { role: 'user', content: 'u1' },
  ]);
  check('initiative: a window opening on Tomi gets a fixed user turn before it',
    tidy[0].role === 'user' && tidy[0].content.includes('spoke first') && tidy.length === 3, json(tidy));
  check('initiative: consecutive assistant turns are joined, never sent back to back',
    tidy[1].role === 'assistant' && tidy[1].content === 'a1\n\na2', json(tidy));
  const plain = [{ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }, { role: 'user', content: 'v' }];
  check('initiative: an ordinary conversation passes through untouched', json(tidyTurns(plain)) === json(plain));
  const im = initiativeMessages(
    [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }, { role: 'user', content: 'unanswered' }],
    null, 'say <turn_context> something',
  );
  check('initiative: unanswered user turns are dropped and the instruction is the last user turn',
    im.length === 3 && im[2].role === 'user' && im[2].content.startsWith('<turn_context>') &&
      !im.some((m) => m.content.includes('unanswered')), json(im));
  check('initiative: a context tag inside the instruction is neutralised',
    (im[2].content.match(/<turn_context>/g) ?? []).length === 1, im[2].content);

  // ---- over HTTP ----
  const email = 'initiative@test.io';
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','full') RETURNING id`, [email]))!;
  const tok = signToken({ id: u.id, email, role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });
  await q(
    `INSERT INTO memory_facts (user_id, kind, subject, content, confidence)
     VALUES ($1, 'event', 'exam', 'has a chemistry exam on friday', 0.9),
            ($1, 'boundary', 'ex', 'never bring up the ex', 0.9)`,
    [u.id],
  );

  const post = async (body: unknown) => {
    const r = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify(body),
    });
    const res = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: r.status, type: r.headers.get('content-type') ?? '', body: res };
  };

  const RAW = '{"text":"How did the chemistry exam go?","emotions":[{"name":"CURIOUS","sec":3}]}';
  let seen: CallArgs | null = null;
  setProviderOverride(async (a) => {
    seen = a;
    return { raw: RAW, toolCalls: [], inTokens: 900, outTokens: 30, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false };
  });
  try {
    const r = await post({
      lang: 'en', stream: true,
      initiative: { kind: 'recall', ctx: { idle_min: 23, local_time: '15:20', avoid: ['Still there?'] } },
      messages: [{ role: 'assistant', content: '{"text":"hey"}' }],
    });
    const args = seen as CallArgs | null;
    const last = args?.messages[args.messages.length - 1];
    check('initiative: answered as plain JSON even when a stream was asked for',
      r.status === 200 && r.type.startsWith('application/json') && r.body?.raw === RAW, `${r.status} ${json(r.body)}`);
    check('initiative: the instruction rides in the last user turn, not in system',
      last?.role === 'user' && last.content.includes('speaking first') && !String(args?.system).includes('speaking first'),
      json(last));
    const remembered = last?.content.split('\n').find((l) => l.startsWith('Things you remember:')) ?? '';
    check('initiative: recall hands over remembered facts, never a boundary',
      remembered.includes('chemistry exam') && !remembered.includes('never bring up'), last?.content ?? '');
    check('initiative: the recent lines to avoid are passed on', !!last?.content.includes('"Still there?"'));
    check('initiative: no tools are offered and the output is capped small',
      !(args as unknown as { tools?: unknown[] })?.tools?.length && (args?.maxTokens ?? 1e9) <= INITIATIVE_MAX_OUT,
      `maxTokens ${args?.maxTokens}`);
    check('initiative: the history Tomi opened is sent with a user turn first',
      args?.messages[0]?.role === 'user', json(args?.messages.map((m) => m.role)));
    check('initiative: the answer says how many are left today',
      r.body?.initiative_left === INITIATIVE_DAILY_MAX - 1, json(r.body?.initiative_left));

    const row = await one<{ kind: string; pending: boolean; ok: boolean; cost_micros: string }>(
      'SELECT kind, pending, ok, cost_micros FROM usage_events WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [u.id]);
    check('initiative: billed through reserve and settle as its own kind',
      row?.kind === 'initiative' && row.pending === false && row.ok === true && Number(row.cost_micros) > 0, json(row));

    const stored = await q<{ role: string; content: string }>(
      'SELECT role, content FROM messages WHERE session_id = $1 ORDER BY id', [r.body?.session_id]);
    check('initiative: only what Tomi said is stored — nothing as the user',
      stored.length === 1 && stored[0].role === 'assistant' && stored[0].content.includes('chemistry'), json(stored));

    const bad = await post({ initiative: { kind: 'monologue' } });
    check('initiative: an unknown kind is refused by validation', bad.status === 400, String(bad.status));
    const empty = await post({ messages: [] });
    check('initiative: an ordinary turn still needs a message', empty.status === 400, String(empty.status));

    // the ceiling: fill the day with initiative rows, then one more is refused before billing;
    // backdated past the per-minute window, which counts every row
    await q(
      `INSERT INTO usage_events (user_id, provider, model_id, kind, pending, reserved_micros, cost_micros, created_at)
       SELECT $1, 'openai', 'x', 'initiative', false, 0, 0, now() - interval '2 hours' FROM generate_series(1, $2)`,
      [u.id, INITIATIVE_DAILY_MAX],
    );
    const before = await one<{ n: number }>('SELECT count(*)::int AS n FROM usage_events WHERE user_id = $1', [u.id]);
    const capped = await post({ initiative: { kind: 'joke' } });
    const after = await one<{ n: number }>('SELECT count(*)::int AS n FROM usage_events WHERE user_id = $1', [u.id]);
    check('initiative: past the daily ceiling it is refused with its own code',
      capped.status === 429 && capped.body?.code === 'initiative_limit', `${capped.status} ${json(capped.body)}`);
    check('initiative: and the refusal reserves nothing', before?.n === after?.n, `${before?.n} -> ${after?.n}`);
    const normal = await post({ messages: [{ role: 'user', content: 'hi' }] });
    check('initiative: the ceiling does not touch ordinary turns', normal.status === 200, `${normal.status} ${json(normal.body)}`);

    // one slot left and a parallel volley: every request passes the early count, so only the
    // count under reserve()'s lock can hold the line
    const email2 = 'initiative-race@test.io';
    const u2 = (await one<{ id: number }>(
      `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','full') RETURNING id`, [email2]))!;
    const tok2 = signToken({ id: u2.id, email: email2, role: 'user', token_version: 0 });
    await grantCredits({ userId: u2.id, micros: 5_000_000, reason: 'admin_grant' });
    await q(
      `INSERT INTO usage_events (user_id, provider, model_id, kind, pending, reserved_micros, cost_micros, created_at)
       SELECT $1, 'openai', 'x', 'initiative', false, 0, 0, now() - interval '2 hours' FROM generate_series(1, $2)`,
      [u2.id, INITIATIVE_DAILY_MAX - 1],
    );
    const volley = await Promise.all(Array.from({ length: 6 }, async () => {
      const r = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tok2}` },
        body: JSON.stringify({ initiative: { kind: 'joke' } }),
      });
      return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null };
    }));
    const won = volley.filter((r) => r.status === 200);
    const lost = volley.filter((r) => r.status === 429 && r.body?.code === 'initiative_limit');
    check('initiative: a parallel volley at one slot below the ceiling lets exactly one through',
      won.length === 1 && lost.length === volley.length - 1, json(volley.map((r) => r.status)));
    check('initiative: the one that got through is told none are left', won[0]?.body?.initiative_left === 0,
      json(won[0]?.body?.initiative_left));
    const rows2 = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM usage_events WHERE user_id = $1 AND kind = 'initiative'`, [u2.id]);
    check('initiative: and the day holds exactly the ceiling', rows2?.n === INITIATIVE_DAILY_MAX, String(rows2?.n));
  } finally {
    setProviderOverride(null);
  }
}
