/**
 * Reading trainer — part of `npm run smoke`: the server frame around the client's progression
 * rules (migration 024, reading/store.ts), the `reading_progress` tool and a scripted turn in
 * which the model reaches for it.
 */
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { setProviderOverride, type CallArgs, type CallResult, type ToolCall } from '../ai/providers.js';
import { ALL_TOOLS, runTool, toolsForTurn } from '../ai/tools/registry.js';
import type { ToolContext } from '../ai/tools/types.js';
import { buildSystemPrompt } from '../ai/prompt.js';
import { DAILY_SESSION_CAP, HISTORY_CAP, LIST_LIMIT } from '../reading/store.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '66.66.66.66';

const parse = (s: string): any => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

const result = (raw: string, toolCalls: ToolCall[] = []): CallResult => ({
  raw, toolCalls, inTokens: 100, outTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
});

export async function readingSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });
  const newUser = async (email: string): Promise<{ id: number; tok: string }> => {
    const u = (await one<{ id: number }>(
      `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','summary') RETURNING id`,
      [email],
    ))!;
    return { id: u.id, tok: signToken({ id: u.id, email, role: 'user', token_version: 0 }) };
  };
  const rows = async (userId: number): Promise<number> =>
    Number((await one<{ c: number }>('SELECT count(*)::int AS c FROM reading_sessions WHERE user_id = $1', [userId]))?.c);
  const train = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    kind: 'train', text_id: 'l4-lighthouse', lang: 'en', words: 210, wpm: 160, sprint_wpm: 195, correct: 3, total: 3, ...over,
  });
  const post = (tok: string, body: unknown) => call('/api/reading/sessions', { method: 'POST', token: tok, body });
  const put = (tok: string, body: unknown) => call('/api/reading/progress', { method: 'PUT', token: tok, body });

  // ---------------------------------------------------------------------------
  // progress
  // ---------------------------------------------------------------------------
  check('the reading API needs a token', (await call('/api/reading')).status === 401);

  const a = await newUser('reader-a@test.io');
  const empty = await call('/api/reading', { token: a.tok });
  check('a newcomer has no base yet, auto mode and an empty history',
    empty.status === 200 && empty.body?.progress?.base_wpm === null && empty.body.progress.calibrated_wpm === null &&
      empty.body.progress.mode === 'auto' && empty.body.progress.auto === true &&
      typeof empty.body.progress.updated_at === 'string' && Array.isArray(empty.body.sessions) && empty.body.sessions.length === 0,
    JSON.stringify(empty.body));
  check('reading the state writes nothing', !(await one('SELECT 1 FROM reading_progress WHERE user_id = $1', [a.id])));

  const set = await put(a.tok, { base_wpm: 160, mode: 'rsvp' });
  check('PUT sets the base and the mode and answers with the progress',
    set.status === 200 && set.body?.base_wpm === 160 && set.body.mode === 'rsvp' && set.body.auto === true,
    JSON.stringify(set.body));
  const partial = await put(a.tok, { auto: false });
  check('PUT is partial: absent keys stay as they were',
    partial.status === 200 && partial.body?.base_wpm === 160 && partial.body.mode === 'rsvp' && partial.body.auto === false,
    JSON.stringify(partial.body));
  const badPut = [
    await put(a.tok, { base_wpm: 9 }), await put(a.tok, { base_wpm: 1001 }), await put(a.tok, { base_wpm: 150.5 }),
    await put(a.tok, { mode: 'fast' }), await put(a.tok, { auto: 'yes' }),
  ];
  check('PUT refuses a speed outside 10…1000 or fractional, an unknown mode, a non-boolean auto',
    badPut.every((r) => r.status === 400 && r.body?.code === 'bad_reading'), badPut.map((r) => r.status).join(','));
  const cleared = await put(a.tok, { base_wpm: null });
  check('base_wpm: null hands the base back to the age table', cleared.status === 200 && cleared.body?.base_wpm === null);
  await put(a.tok, { base_wpm: 160, auto: true });

  // ---------------------------------------------------------------------------
  // sessions
  // ---------------------------------------------------------------------------
  const s1 = await post(a.tok, train({ base_after: 163 }));
  check('a training session is stored and moves the base',
    s1.status === 200 && s1.body?.progress?.base_wpm === 163 && s1.body.sessions?.length === 1 &&
      s1.body.sessions[0].kind === 'train' && s1.body.sessions[0].wpm === 160 && s1.body.sessions[0].sprint_wpm === 195 &&
      s1.body.sessions[0].base_after === 163 && typeof s1.body.sessions[0].id === 'number' &&
      !('base_before' in s1.body.sessions[0]) && !('user_id' in s1.body.sessions[0]),
    JSON.stringify(s1.body));
  const s2 = await post(a.tok, train({ correct: 2, sprint_wpm: undefined }));
  check('a session without base_after leaves the base alone; sprint_wpm is optional',
    s2.status === 200 && s2.body?.progress?.base_wpm === 163 && s2.body.sessions[0].sprint_wpm === null &&
      s2.body.sessions[0].base_after === null && s2.body.sessions[1].id === s1.body.sessions[0].id,
    JSON.stringify(s2.body?.sessions?.map((x: { id: number }) => x.id)));

  const before = await rows(a.id);
  const bad = {
    'correct > total': await post(a.tok, train({ correct: 3, total: 2 })),
    'total > 10': await post(a.tok, train({ correct: 1, total: 11 })),
    'negative correct': await post(a.tok, train({ correct: -1 })),
    'wpm 1001': await post(a.tok, train({ wpm: 1001 })),
    'wpm 9': await post(a.tok, train({ wpm: 9 })),
    'words 0': await post(a.tok, train({ words: 0 })),
    'words 5001': await post(a.tok, train({ words: 5001 })),
    'text_id with capitals': await post(a.tok, train({ text_id: 'Lighthouse' })),
    'text_id of 41 chars': await post(a.tok, train({ text_id: 'a'.repeat(41) })),
    'unknown lang': await post(a.tok, train({ lang: 'xx' })),
    'unknown kind': await post(a.tok, train({ kind: 'race' })),
    'missing total': await post(a.tok, { kind: 'train', text_id: 'x', lang: 'en', words: 10, wpm: 100, correct: 0 }),
  };
  const notRefused = Object.entries(bad).filter(([, r]) => r.status !== 400).map(([k, r]) => `${k}: ${r.status}`);
  check('the session frame refuses every out-of-range field', notRefused.length === 0, notRefused.join('; '));
  check('and none of them left a row', (await rows(a.id)) === before);

  const jumpUp = await post(a.tok, train({ base_after: 180 }));
  const jumpDown = await post(a.tok, train({ base_after: 146 }));
  check('a training step that moves the base more than 10 % is refused as reading_jump',
    jumpUp.status === 400 && jumpUp.body?.code === 'reading_jump' && jumpDown.status === 400 && jumpDown.body?.code === 'reading_jump',
    `${jumpUp.status} ${jumpDown.status}`);
  const edge = await post(a.tok, train({ base_after: 179 }));
  check('exactly 10 % is still inside the frame', edge.status === 200 && edge.body?.progress?.base_wpm === 179,
    JSON.stringify(edge.body?.progress));
  check('a refused jump stores nothing', (await rows(a.id)) === before + 1);

  const chk = await post(a.tok, { kind: 'check', text_id: 'l4-check-1', lang: 'ru', words: 200, wpm: 260, correct: 3, total: 3, base_after: 232 });
  check('a speed check records the measured speed and may re-anchor the base beyond 10 %',
    chk.status === 200 && chk.body?.progress?.calibrated_wpm === 260 && chk.body.progress.base_wpm === 232,
    JSON.stringify(chk.body?.progress));
  const chkOver = await post(a.tok, { kind: 'check', text_id: 'l4-check-1', lang: 'en', words: 200, wpm: 200, correct: 3, total: 3, base_after: 201 });
  check('but never above the speed it measured', chkOver.status === 400 && chkOver.body?.code === 'reading_jump');
  const noBase = await newUser('reader-nobase@test.io');
  const firstStep = await post(noBase.tok, train({ base_after: 400 }));
  check('with no base yet, the first session may set any base in range',
    firstStep.status === 200 && firstStep.body?.progress?.base_wpm === 400);

  // ---------------------------------------------------------------------------
  // scoping
  // ---------------------------------------------------------------------------
  const b = await newUser('reader-b@test.io');
  const aRows = await rows(a.id);
  const aBase = (await call('/api/reading', { token: a.tok })).body?.progress?.base_wpm;
  const sneaky = await post(b.tok, { ...train({ base_after: 500 }), user_id: a.id });
  const sneakyPut = await put(b.tok, { base_wpm: 999, user_id: a.id });
  const bState = await call('/api/reading', { token: b.tok });
  const aAfter = await call('/api/reading', { token: a.tok });
  check("a user_id in the body is ignored: the write lands on the caller, never on someone else",
    sneaky.status === 200 && sneakyPut.status === 200 && (await rows(a.id)) === aRows && (await rows(b.id)) === 1 &&
      aAfter.body?.progress?.base_wpm === aBase && bState.body?.progress?.base_wpm === 999,
    `a ${aAfter.body?.progress?.base_wpm} b ${bState.body?.progress?.base_wpm}`);
  check("one user's history never shows another's",
    bState.body?.sessions?.length === 1 && !aAfter.body?.sessions?.some((x: { id: number }) => x.id === bState.body.sessions[0].id));

  // ---------------------------------------------------------------------------
  // caps
  // ---------------------------------------------------------------------------
  const seed = async (userId: number, n: number, age: string): Promise<void> => {
    await q(
      `INSERT INTO reading_sessions (user_id, at, kind, text_id, lang, words, wpm, correct, total)
       SELECT $1, now() - $3::interval - make_interval(secs => g), 'train', 'seed', 'en', 100, 150, 2, 3
         FROM generate_series(1, $2::int) AS g`,
      [userId, n, age],
    );
  };
  const c = await newUser('reader-cap@test.io');
  await seed(c.id, DAILY_SESSION_CAP - 1, '1 hour');
  const last = await post(c.tok, train());
  const over = await post(c.tok, train());
  check(`session ${DAILY_SESSION_CAP} of the day is accepted, session ${DAILY_SESSION_CAP + 1} is 429`,
    last.status === 200 && over.status === 429 && over.body?.code === 'reading_daily_limit', `${last.status} ${over.status}`);
  await q(`UPDATE reading_sessions SET at = at - interval '1 day' WHERE user_id = $1`, [c.id]);
  check('the cap is a rolling day: yesterday does not count', (await post(c.tok, train())).status === 200);

  const race = await newUser('reader-race@test.io');
  await seed(race.id, DAILY_SESSION_CAP - 2, '1 hour');
  const burst = await Promise.all(Array.from({ length: 6 }, () => post(race.tok, train())));
  check('parallel posts cannot overrun the daily cap',
    burst.filter((r) => r.status === 200).length === 2 && burst.filter((r) => r.status === 429).length === 4 &&
      (await rows(race.id)) === DAILY_SESSION_CAP,
    burst.map((r) => r.status).join(','));

  const h = await newUser('reader-history@test.io');
  await seed(h.id, HISTORY_CAP + 20, '2 days');
  const oldest = await one<{ id: number }>('SELECT id FROM reading_sessions WHERE user_id = $1 ORDER BY at, id LIMIT 1', [h.id]);
  const trimmed = await post(h.tok, train({ text_id: 'newest' }));
  check(`history is trimmed to the latest ${HISTORY_CAP} rows in the same write, the new one kept`,
    trimmed.status === 200 && (await rows(h.id)) === HISTORY_CAP &&
      !(await one('SELECT 1 FROM reading_sessions WHERE id = $1', [oldest?.id])) &&
      trimmed.body?.sessions?.[0]?.text_id === 'newest',
    String(await rows(h.id)));
  check(`GET lists the latest ${LIST_LIMIT}, newest first`,
    trimmed.body?.sessions?.length === LIST_LIMIT &&
      trimmed.body.sessions.every((x: { at: string }, i: number, xs: { at: string }[]) => i === 0 || xs[i - 1].at >= x.at));

  // ---------------------------------------------------------------------------
  // the tool
  // ---------------------------------------------------------------------------
  const ctxFor = (userId: number, over: Partial<ToolContext> = {}): ToolContext => ({
    userId, lang: 'en', timezone: 'Europe/Berlin', audience: 'adult', memoryMode: 'summary', sessionId: null, location: null, ...over,
  });
  const run = (args: unknown, ctx: ToolContext) =>
    runTool(ALL_TOOLS, { id: 'r1', name: 'reading_progress', args }, ctx);

  const fresh = await newUser('reader-fresh@test.io');
  const none = parse((await run({}, ctxFor(fresh.id))).content);
  check('reading_progress on a newcomer says there is nothing yet', none?.started === false, JSON.stringify(none));

  const rep = await run({ days: 30 }, ctxFor(a.id));
  const rj = parse(rep.content);
  // a: base 160 before its first session, 232 now; 3 trainings and 1 check, 11 of 12 answers right
  check('reading_progress reports the base, the last check, the period and comprehension',
    rep.ok && rj?.started === true && rj.base_wpm === 232 && rj.mode === 'rsvp' && rj.auto_progress === true &&
      rj.last_check?.wpm === 260 && /^\d{4}-\d{2}-\d{2}$/.test(rj.last_check.date) &&
      rj.training_sessions === 3 && rj.speed_checks === 1 && rj.comprehension_pct === 92 && rj.base_change_pct === 45,
    rep.content);
  const before30 = await rows(a.id);
  await run({}, ctxFor(a.id, { audience: 'child' }));
  check('the tool changes nothing', (await rows(a.id)) === before30);
  const badDays = [parse((await run({ days: 0 }, ctxFor(a.id))).content), parse((await run({ days: 91 }, ctxFor(a.id))).content)];
  check('days outside 1…90 is an argument error', badDays.every((x) => x?.error === 'invalid_arguments'));

  const kidTools = toolsForTurn({ audience: 'child', memoryMode: 'off' });
  check('a child with memory off is still offered reading_progress', kidTools.some((t) => t.name === 'reading_progress'));
  const withRead = buildSystemPrompt({ lang: 'en', persona: 'default', tools: ['reading_progress'] });
  const withoutRead = buildSystemPrompt({ lang: 'en', persona: 'default', tools: ['calculate'] });
  check('the reading line is in the prompt only when the tool is offered, and forbids promising a multiplier',
    withRead.includes('call reading_progress') && withRead.includes('"app":"reader"') && withRead.includes('settings.readWpm') &&
      /never promise to multiply/i.test(withRead) && !withoutRead.includes('reading_progress'));

  // ---------------------------------------------------------------------------
  // a turn: "how is my reading?" reaches the tool
  // ---------------------------------------------------------------------------
  const seen: CallArgs[] = [];
  setProviderOverride(async (args) => {
    seen.push(args);
    if (seen.length === 1) {
      return args.tools?.some((t) => t.name === 'reading_progress')
        ? result('', [{ id: 'rp1', name: 'reading_progress', args: { days: 30 } }])
        : result(JSON.stringify({ text: 'no tool offered', emotions: [] }));
    }
    const tool = parse(args.messages.find((m) => m.role === 'tool')?.content ?? '');
    return result(JSON.stringify({ text: `You read at ${tool?.base_wpm} words a minute`, emotions: [{ name: 'HAPPY', sec: 3 }] }));
  });
  try {
    await grantCredits({ userId: a.id, micros: 2_000_000, reason: 'admin_grant' });
    const turn = await call('/api/chat', {
      method: 'POST', token: a.tok,
      body: { messages: [{ role: 'user', content: 'how is my reading going?' }], tz: 'Europe/Berlin' },
    });
    check('asked about reading, a free user\'s turn runs reading_progress and answers from its result',
      turn.status === 200 && JSON.stringify(turn.body?.tools) === JSON.stringify([{ name: 'reading_progress', ok: true }]) &&
        parse(turn.body?.raw)?.text === 'You read at 232 words a minute' &&
        (seen[0]?.system ?? '').includes('call reading_progress'),
      `${turn.status} ${JSON.stringify(turn.body)}`);
  } finally {
    setProviderOverride(null);
  }
}
