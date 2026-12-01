/**
 * Profile, audience, extraction-to-profile and session summaries — part of `npm run smoke`.
 *
 * Imported dynamically by smoke.ts once the embedded database is up and migrated, and handed
 * its `check` and HTTP `call` helpers, so it runs inside the same numbered suite. Provider
 * calls fail at the key check here, exactly as in the rest of the suite, so everything that
 * would need a model is exercised either up to the reservation or as a pure function.
 */
import { q, one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import {
  ageToAudience, audienceFor, effectiveAge, getProfile, updateProfile, promptProfile,
  adoptClientProfile, emptyProfile, type UserProfile,
} from '../memory/profile.js';
import {
  parseExtraction, sanitizeProfile, toCandidates, birthDateFromFacts, knownProfileLine, closeIdleSessions, retryDeferredExtractions,
} from '../memory/extract.js';
import { rememberFacts } from '../memory/facts.js';
import { memoryContext } from '../memory/context.js';
import { cleanSummary, recentSummaries, searchSummaries } from '../memory/summaries.js';
import { buildSystemPrompt, buildTurnContext, PROMPT_BUDGETS } from '../ai/prompt.js';
import { AUDIENCE_RULES, CARE_RULES, memoryBlock, relativeDay } from '../ai/prompt-user.js';
import { purgeExpiredTranscripts } from '../maintenance.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

// its own address: the blanket per-IP ceiling is exhausted for some addresses by then
const IP = '44.44.44.44';

export async function profileSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  const newUser = async (email: string, mode = 'summary'): Promise<{ id: number; tok: string }> => {
    const u = (await one<{ id: number }>(
      `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x',$2) RETURNING id`,
      [email, mode],
    ))!;
    return { id: u.id, tok: signToken({ id: u.id, email, role: 'user', token_version: 0 }) };
  };

  // ---- profile: the schema ----
  const style = await one<{ days: number }>(`SELECT days FROM memory_half_life WHERE kind = 'style'`);
  check('the style fact kind exists with a year to half-life', Number(style?.days) === 365, String(style?.days));

  // ---- profile: age and audience ----
  check('audience thresholds: 12 child, 13 teen, 17 teen, 18 adult, 64 adult, 65 senior',
    ageToAudience(12) === 'child' && ageToAudience(13) === 'teen' && ageToAudience(17) === 'teen' &&
      ageToAudience(18) === 'adult' && ageToAudience(64) === 'adult' && ageToAudience(65) === 'senior');
  check('no age, no audience — never a guess', ageToAudience(null) === null && audienceFor(emptyProfile()) === null);

  const born = { ...emptyProfile(), birth_date: '2014-09-23' };
  check('a birth date gives the exact age, turning over on the day',
    effectiveAge(born, new Date('2026-09-22T12:00:00Z')) === 11 &&
      effectiveAge(born, new Date('2026-09-23T12:00:00Z')) === 12);
  check('and the audience follows it across the 12/13 line',
    audienceFor(born, new Date('2027-09-22T12:00:00Z')) === 'child' &&
      audienceFor(born, new Date('2027-09-23T12:00:00Z')) === 'teen');

  const said = { ...emptyProfile(), age_years: 17, age_set_at: '2025-06-01T00:00:00Z' };
  check('a stated age is advanced by whole years since it was stated',
    effectiveAge(said, new Date('2026-05-31T00:00:00Z')) === 17 &&
      effectiveAge(said, new Date('2026-06-01T00:00:00Z')) === 18);
  check('so a 17-year-old becomes an adult a year later without anyone editing anything',
    audienceFor(said, new Date('2025-12-01T00:00:00Z')) === 'teen' &&
      audienceFor(said, new Date('2026-06-02T00:00:00Z')) === 'adult');
  const oldie = { ...emptyProfile(), age_years: 64, age_set_at: '2025-01-01T00:00:00Z' };
  check('64 becomes 65 and a senior on the anniversary',
    audienceFor(oldie, new Date('2025-12-31T00:00:00Z')) === 'adult' &&
      audienceFor(oldie, new Date('2026-01-01T00:00:00Z')) === 'senior');
  check('a birth date wins over a stated age',
    effectiveAge({ ...born, age_years: 40, age_set_at: '2026-01-01T00:00:00Z' }, new Date('2026-09-23T00:00:00Z')) === 12);
  check('an explicit audience overrides the age',
    audienceFor({ ...said, audience: 'senior' }, new Date('2026-01-01T00:00:00Z')) === 'senior');

  // ---- profile: over HTTP ----
  const pu = await newUser('profile@test.io');
  const empty = await call('/api/profile', { token: pu.tok });
  check('GET /api/profile on a new account is an empty profile, audience unknown',
    empty.status === 200 && empty.body?.profile?.preferred_name === null && empty.body?.audience === null,
    `${empty.status} ${JSON.stringify(empty.body)}`);

  const set = await call('/api/profile', {
    method: 'PATCH', token: pu.tok,
    body: {
      preferred_name: '  Вова \n', gender: 'm', age_years: 9, occupation: 'школьник',
      location: 'Минск', timezone: 'europe/minsk', preferred_language: 'ru',
      custom: { favourite_color: 'синий', pet: 'кот Барсик' },
    },
  });
  check('PATCH /api/profile stores the fields and derives the audience',
    set.status === 200 && set.body?.profile?.preferred_name === 'Вова' &&
      set.body?.effective_age === 9 && set.body?.audience === 'child' && set.body?.audience_source === 'age' &&
      set.body?.profile?.custom?.pet === 'кот Барсик',
    `${set.status} ${JSON.stringify(set.body)}`);
  check('a timezone is stored in its canonical IANA spelling',
    set.body?.profile?.timezone === 'Europe/Minsk', String(set.body?.profile?.timezone));
  check('the internal per-field sources are not part of the response',
    set.body?.profile && !('sources' in set.body.profile) && !('age_set_at' in set.body.profile));

  const bads: [string, unknown][] = [
    ['an unknown field', { nickname: 'x' }],
    ['an unknown timezone', { timezone: 'Mars/Olympus_Mons' }],
    ['an impossible date', { birth_date: '2020-02-30' }],
    ['a birth date in the future', { birth_date: '2099-01-01' }],
    ['an age of zero', { age_years: 0 }],
    ['a gender outside the list', { gender: 'x' }],
    ['a custom key with spaces', { custom: { 'Bad Key': 'v' } }],
    ['an oversized about', { about: 'a'.repeat(4001) }],
    ['a language that is not a code', { preferred_language: 'english; drop table' }],
  ];
  const refused: string[] = [];
  for (const [label, body] of bads) {
    const r = await call('/api/profile', { method: 'PATCH', token: pu.tok, body });
    if (r.status !== 400 || r.body?.code !== 'bad_profile') refused.push(`${label}: ${r.status}`);
  }
  check('PATCH /api/profile refuses malformed values with a code', refused.length === 0, refused.join('; '));

  const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 'v']));
  const tooMany = await call('/api/profile', { method: 'PATCH', token: pu.tok, body: { custom: many } });
  check('more than twenty custom fields is refused', tooMany.status === 400, String(tooMany.status));

  const cleared = await call('/api/profile', {
    method: 'PATCH', token: pu.tok, body: { occupation: '', custom: { pet: null }, audience: 'teen' },
  });
  check('an empty string clears a field, a null custom value removes that key, others stay',
    cleared.status === 200 && cleared.body?.profile?.occupation === null &&
      !('pet' in (cleared.body?.profile?.custom ?? {})) && cleared.body?.profile?.custom?.favourite_color === 'синий' &&
      cleared.body?.profile?.preferred_name === 'Вова',
    JSON.stringify(cleared.body));
  check('an explicit audience is reported as explicit',
    cleared.body?.audience === 'teen' && cleared.body?.audience_source === 'explicit', JSON.stringify(cleared.body));
  await call('/api/profile', { method: 'PATCH', token: pu.tok, body: { audience: null } });

  const me = await call('/api/me', { token: pu.tok });
  check('/api/me tells the client who it is talking to', me.status === 200 && me.body?.audience === 'child',
    String(me.body?.audience));

  // ---- profile: who may overwrite whom ----
  const afterExtract = await updateProfile(pu.id, {
    preferred_name: 'Владимир', occupation: 'ученик 3 класса', location: null,
  }, 'extract');
  check('the extractor never overwrites what the person typed',
    afterExtract.preferred_name === 'Вова', String(afterExtract.preferred_name));
  check('but fills what is empty', afterExtract.occupation === 'ученик 3 класса', String(afterExtract.occupation));
  check('and never clears anything', afterExtract.location === 'Минск', String(afterExtract.location));
  const corrected = await updateProfile(pu.id, { occupation: 'ученик 4 класса' }, 'extract');
  check('it may correct a value it wrote itself', corrected.occupation === 'ученик 4 класса');
  const byClient = await updateProfile(pu.id, { preferred_name: 'Client', occupation: 'x' }, 'client');
  check('the legacy client profile only fills an empty field',
    byClient.preferred_name === 'Вова' && byClient.occupation === 'ученик 4 класса');

  await q(`UPDATE user_profiles SET age_set_at = now() - interval '400 days' WHERE user_id = $1`, [pu.id]);
  const resent = await call('/api/profile', { method: 'PATCH', token: pu.tok, body: { age_years: 9 } });
  check('the app re-sending the same age does not restart the clock',
    resent.body?.effective_age === 10, String(resent.body?.effective_age));

  // ---- profile: the chat endpoint adopts the client's copy ----
  const cu = await newUser('adopt@test.io');
  await grantCredits({ userId: cu.id, micros: 1_000_000, reason: 'admin_grant' });
  await call('/api/chat', {
    method: 'POST', token: cu.tok,
    body: { profile: { name: 'Лёша', gender: 'm', age: 70, about: 'на пенсии, внуки' }, messages: [{ role: 'user', content: 'привет' }] },
  });
  const adopted = await getProfile(cu.id);
  check('a first chat turn copies the device profile into an empty server profile',
    adopted?.preferred_name === 'Лёша' && adopted?.age_years === 70 && adopted?.gender === 'm' &&
      adopted?.sources.preferred_name === 'client',
    JSON.stringify(adopted));
  await call('/api/chat', {
    method: 'POST', token: cu.tok,
    body: { profile: { name: 'Someone Else', age: 20 }, messages: [{ role: 'user', content: 'ещё раз' }] },
  });
  const kept = await getProfile(cu.id);
  check('and never again once the server has one', kept?.preferred_name === 'Лёша' && kept?.age_years === 70,
    JSON.stringify(kept));
  const nothing = await adoptClientProfile(cu.id, { name: 'X' });
  check('adoption is a no-op against an existing row', nothing === null);

  const ctx = await memoryContext(cu.id, null, 'как дела', { name: 'Client', age: 20, about: 'client about' });
  check('the server profile wins field by field in the prompt',
    ctx.profile.name === 'Лёша' && ctx.profile.age === 70 && ctx.profile.audience === 'senior',
    JSON.stringify(ctx.profile));
  const merged = promptProfile({ ...emptyProfile(), preferred_name: 'S' }, { name: 'C', age: 15, about: 'from client' });
  check('the client copy still fills what the server does not have',
    merged.name === 'S' && merged.age === 15 && merged.audience === 'teen' && merged.about === 'from client',
    JSON.stringify(merged));
  const offView = promptProfile(
    { ...emptyProfile(), preferred_name: 'Typed', occupation: 'Learned', sources: { preferred_name: 'user', occupation: 'extract' } },
    undefined, new Date(), { hideExtracted: true },
  );
  check("with memory off, what the extractor learned stays out of the prompt, what was typed stays in",
    offView.name === 'Typed' && offView.occupation === null, JSON.stringify(offView));

  // ---- extraction fills the profile without a second call ----
  const raw = 'Sure! ```json\n' + JSON.stringify({
    facts: [
      { kind: 'identity', subject: 'birthday', content: '1990-04-12, сказал между делом', confidence: 0.9 },
      { kind: 'style', subject: 'tone', content: 'Пишет коротко, без смайликов' },
      { kind: 'style', subject: 42, content: ['not', 'a', 'string'] },
      { kind: 'nonsense', subject: 'x', content: 'y' },
    ],
    working: { topic: 'день рождения', mood: 'рад', open_loops: [] },
    profile: {
      preferred_name: 'Вова', age_years: 36, birth_date: '1990-04-12', occupation: 'программист',
      location: 'Берлин', timezone: 'Europe/Berlin', preferred_language: 'ru',
    },
  }) + '\n```';
  const parsed = parseExtraction(raw);
  check('the extractor output is parsed out of prose and fences', parsed !== null && parsed.facts.length === 4);
  const cands = parsed ? toCandidates(parsed) : [];
  check('style facts are accepted, malformed ones and unknown kinds are not',
    cands.length === 2 && cands.some((c) => c.kind === 'style'), cands.map((c) => c.kind).join(','));
  const good = sanitizeProfile(parsed?.profile, { now: new Date('2026-09-22T00:00:00Z') });
  check('a clean profile object passes whole',
    good.preferred_name === 'Вова' && good.age_years === 36 && good.birth_date === '1990-04-12' &&
      good.occupation === 'программист' && good.location === 'Берлин' && good.timezone === 'Europe/Berlin' &&
      good.preferred_language === 'ru',
    JSON.stringify(good));

  const hostile = sanitizeProfile({
    preferred_name: '12345', age_years: 500, birth_date: '1990-02-30', occupation: 'x'.repeat(500),
    location: 'ул. Ленина 5, кв 12', timezone: 'Mars/Olympus', preferred_language: 'english; drop table',
  });
  check('hostile or malformed profile values are dropped field by field, never coerced',
    Object.keys(hostile).length === 0, JSON.stringify(hostile));
  const sneaky = sanitizeProfile({ age_years: '12abc', birth_date: 'next tuesday', timezone: 'UTC', preferred_name: '' });
  check('half-numbers, prose dates, bare "UTC" and empty strings are all dropped',
    Object.keys(sneaky).length === 0, JSON.stringify(sneaky));
  const future = sanitizeProfile({ birth_date: '2099-01-01', age_years: 0 });
  check('a birth date in the future and an age of zero are dropped', Object.keys(future).length === 0);
  check('a profile that is not an object yields nothing',
    Object.keys(sanitizeProfile('Вова')).length === 0 && Object.keys(sanitizeProfile([1, 2])).length === 0 &&
      Object.keys(sanitizeProfile(null)).length === 0);
  check('a secret never becomes a profile field',
    sanitizeProfile({ occupation: 'password: hunter2hunter2' }).occupation === undefined);
  const childPatch = sanitizeProfile({ preferred_name: 'Маша', location: 'Минск' }, { child: true });
  check("a child's location is never stored", childPatch.location === undefined && childPatch.preferred_name === 'Маша');

  check('a full birthday fact is mirrored into the profile date',
    birthDateFromFacts(cands, new Date('2026-09-22T00:00:00Z')) === '1990-04-12');
  check('a yearless birthday or somebody else\'s is not',
    birthDateFromFacts([{ kind: 'identity', subject: 'birthday', content: '--04-12' }]) === null &&
      birthDateFromFacts([{ kind: 'relation', subject: 'birthday', content: '1960-01-01 мамин' }]) === null);
  check('the extractor is told what is already known, so it can tell a repeat from a correction',
    knownProfileLine({ ...emptyProfile(), preferred_name: 'Вова', age_years: 9 }).includes('preferred_name=Вова; age_years=9') &&
      knownProfileLine(null) === 'Known profile: nothing yet.');

  // ---- the prompt: audience, profile, grouped memory, previous conversations ----
  const now = new Date('2026-09-22T12:00:00Z');
  const base = buildSystemPrompt({ lang: 'ru', persona: 'friendly', now });
  const kid = buildSystemPrompt({
    lang: 'ru', persona: 'friendly', now,
    profile: { name: 'Вова', gender: 'm', age: 9, audience: 'child' },
  });
  const senior = buildSystemPrompt({
    lang: 'ru', persona: 'friendly', now,
    profile: { name: 'Лёша', age: 70, audience: 'senior', about: 'на пенсии, внуки' },
  });
  const firstLine = (s: string): string => s.slice(0, s.indexOf('\n'));
  check('the catalogue rules are byte-identical whoever the user is — the cacheable prefix',
    firstLine(base) === firstLine(kid) && firstLine(kid) === firstLine(senior) && !firstLine(kid).includes('AUDIENCE'));
  check('a child gets the child block and not the others',
    kid.includes(AUDIENCE_RULES.child) && !kid.includes(AUDIENCE_RULES.adult) && !kid.includes(AUDIENCE_RULES.unknown));
  check('a senior gets the senior block', senior.includes(AUDIENCE_RULES.senior) && !senior.includes(AUDIENCE_RULES.child));
  check('an unknown audience is treated carefully, not as an adult',
    base.includes(AUDIENCE_RULES.unknown) && !base.includes(AUDIENCE_RULES.adult));
  check('the care line is there for everyone', base.includes(CARE_RULES) && kid.includes(CARE_RULES));
  check('the profile is a tagged block',
    kid.includes('<user_profile>\nname: Вова (friends rarely say it: at most once in several replies, never to open a reply)\ngender: male'));

  const facts = [
    { kind: 'preference', subject: 'coffee', content: 'Пьёт чай', date: '2026-09-01' },
    { kind: 'identity', subject: 'name', content: 'Вова', date: '2026-08-01' },
    { kind: 'style', subject: 'tone', content: 'Пишет коротко', date: '2026-09-10' },
  ];
  const grouped = buildTurnContext({ lang: 'ru', persona: 'friendly', now, memory: facts }) ?? '';
  const iId = grouped.indexOf('## identity');
  const iStyle = grouped.indexOf('## how they like to be talked to');
  const iPref = grouped.indexOf('## likes and dislikes');
  check('recalled facts are grouped by kind, identity first, style before preferences',
    iId > 0 && iStyle > iId && iPref > iStyle, `${iId} ${iStyle} ${iPref}`);
  check('each fact carries its date', grouped.includes('- [2026-09-10] tone: Пишет коротко'));
  check('nothing says "more not shown" when everything fits', !grouped.includes('more remembered facts'));

  const lots = Array.from({ length: 60 }, (_, i) => ({
    kind: i % 2 ? 'preference' : 'project', subject: `thing ${i}`, content: `a fact about thing number ${i} `.repeat(2), date: '2026-09-01',
  }));
  const small = memoryBlock(lots, PROMPT_BUDGETS.facts) ?? '';
  check('the memory block stays inside its budget and says when facts were left out',
    small.length <= PROMPT_BUDGETS.facts + 60 && small.includes('more remembered facts are not shown'),
    `${small.length} chars`);

  const summaries = [
    { content: 'Говорили про экзамен в пятницу, пользователь волновался.', at: '2026-09-19T10:00:00Z' },
    { content: 'Обсуждали кота Барсика.', at: '2026-08-20T10:00:00Z' },
  ];
  const withSummaries = buildSystemPrompt({ lang: 'ru', persona: 'friendly', now, summaries });
  const withoutSummaries = buildSystemPrompt({ lang: 'ru', persona: 'friendly', now, summaries: [] });
  check('previous conversations appear in the prompt, with a relative date',
    withSummaries.includes('<previous_conversations>\n- 3 days ago: Говорили про экзамен'), withSummaries.slice(-400));
  check('and no empty block without them', !withoutSummaries.includes('previous_conversations'));
  check('relative dates read like a person would say them',
    relativeDay('2026-09-22T01:00:00Z', now) === 'today' && relativeDay('2026-09-21T01:00:00Z', now) === 'yesterday' &&
      relativeDay('2026-08-20T10:00:00Z', now) === '4 weeks ago');
  const longSummaries = Array.from({ length: 5 }, () => ({ content: 'слово '.repeat(200), at: '2026-09-01T00:00:00Z' }));
  const capped = buildSystemPrompt({ lang: 'ru', persona: 'friendly', now, summaries: longSummaries });
  const block = capped.slice(capped.indexOf('<previous_conversations>'), capped.indexOf('</previous_conversations>'));
  check('the previous-conversations block keeps to its budget',
    block.length > 0 && block.length <= PROMPT_BUDGETS.summaries + 30, `${block.length} chars`);

  // ---- summaries reach the prompt ----
  const ua = await newUser('summary-a@test.io');
  const ub = await newUser('summary-b@test.io');
  for (const u of [ua, ub]) {
    const s = (await one<{ id: number }>(
      `INSERT INTO sessions (user_id, ended_at) VALUES ($1, now() - interval '3 days') RETURNING id`, [u.id]))!;
    await q(`INSERT INTO summaries (user_id, session_id, content) VALUES ($1,$2,'Говорили про экзамен и кота Барсика.')`,
      [u.id, s.id]);
  }
  const uaCtx = await memoryContext(ua.id, null, 'привет', undefined);
  const ubCtx = await memoryContext(ub.id, null, 'привет', undefined);
  check('every account gets its previous conversations',
    uaCtx.summaries.length === 1 && ubCtx.summaries.length === 1, JSON.stringify(ubCtx.summaries));
  const found = await searchSummaries(ub.id, 'когда был экзамен');
  check('past conversations can be searched by their summaries', found.length === 1, String(found.length));
  const recent = await recentSummaries(ub.id);
  check('recent summaries carry a timestamp for the relative date', !Number.isNaN(Date.parse(recent[0]?.at ?? '')));
  check('a model answer is cleaned into plain stored text',
    cleanSummary('```\n"Говорили  про\nкота."\n```') === 'Говорили про кота.');

  // ---- a new conversation knows what is going on lately ----
  await rememberFacts(ua.id, [{ kind: 'event', subject: 'exam', content: 'Сдаёт экзамен по математике в пятницу' }]);
  const fresh = await memoryContext(ua.id, null, 'привет', undefined);
  check('a new conversation carries recent events', fresh.recent.some((f) => f.subject === 'exam'), JSON.stringify(fresh.recent));
  const freshCtx = buildTurnContext({ lang: 'ru', persona: 'default', recent: fresh.recent }) ?? '';
  check('and they reach the turn context, not the system prompt',
    freshCtx.includes('Lately in their life') && freshCtx.includes('экзамен'));
  const ongoingSid = (await one<{ id: number }>('INSERT INTO sessions (user_id) VALUES ($1) RETURNING id', [ua.id]))!.id;
  const ongoing = await memoryContext(ua.id, ongoingSid, 'привет', undefined);
  check('an ongoing conversation does not repeat them', ongoing.recent.length === 0);

  // ---- closing a session: a summary, quietly failing, never blocking ----
  const talk = async (userId: number): Promise<number> => {
    const s = (await one<{ id: number }>(
      `INSERT INTO sessions (user_id, last_activity_at) VALUES ($1, now() - interval '2 hours') RETURNING id`, [userId]))!;
    for (let i = 0; i < 5; i++) {
      await q(`INSERT INTO messages (session_id, role, content) VALUES ($1,'user',$2), ($1,'assistant','ага, понятно')`,
        [s.id, `сообщение номер ${i}, в котором достаточно текста, чтобы экстрактору было что читать`]);
    }
    return s.id;
  };
  await grantCredits({ userId: ub.id, micros: 1_000_000, reason: 'admin_grant' });
  await grantCredits({ userId: ua.id, micros: 1_000_000, reason: 'admin_grant' });
  const ubSession = await talk(ub.id);
  const uaSession = await talk(ua.id);
  await closeIdleSessions(30, 50);

  const closed = await q<{ id: number; ended: boolean }>(
    'SELECT id, ended_at IS NOT NULL AS ended FROM sessions WHERE id = ANY($1)', [[ubSession, uaSession]]);
  check('both sessions are closed even though every model call failed',
    closed.length === 2 && closed.every((r) => r.ended), JSON.stringify(closed));
  const summaryCalls = async (userId: number): Promise<number> => Number((await one<{ c: number }>(
    `SELECT count(*)::int AS c FROM usage_events WHERE user_id = $1 AND kind = 'summary'`, [userId]))?.c);
  check('closing attempts the summary through the billed path',
    (await summaryCalls(ub.id)) === 1 && (await summaryCalls(ua.id)) === 1, String(await summaryCalls(ub.id)));
  const leftPending = await one<{ c: number }>(
    `SELECT count(*)::int AS c FROM usage_events WHERE user_id = $1 AND pending`, [ub.id]);
  check('and the failed call is settled, not left reserved', Number(leftPending?.c) === 0, String(leftPending?.c));
  const noSummary = await one('SELECT 1 FROM summaries WHERE session_id = $1', [ubSession]);
  check('a failed summary stores nothing', noSummary === null);

  const msgsIn = async (): Promise<number> => Number((await one<{ c: number }>(
    'SELECT count(*)::int AS c FROM messages WHERE session_id = ANY($1)', [[ubSession, uaSession]]))?.c);
  // every model call failed above, so the final extraction was deferred, not done
  await purgeExpiredTranscripts();
  check("a closed session's transcript waits for an extraction that was skipped", (await msgsIn()) === 20, String(await msgsIn()));
  const extractCalls = async (): Promise<number> => Number((await one<{ c: number }>(
    `SELECT count(*)::int AS c FROM usage_events WHERE user_id = ANY($1) AND kind = 'extract'`, [[ub.id, ua.id]]))?.c);
  const before = await extractCalls();
  await retryDeferredExtractions({ limit: 50 });
  check('a deferred extraction is not retried in the same breath', (await extractCalls()) === before);
  const later = Date.now() + 31 * 60_000;
  await retryDeferredExtractions({ limit: 50, now: later });
  check('it is retried on a later sweep', (await extractCalls()) === before + 2, `${before} → ${await extractCalls()}`);
  await retryDeferredExtractions({ limit: 50, now: later });
  check('and a retry that fails again waits before the next one', (await extractCalls()) === before + 2);
  // extraction has read them (as a successful retry would): no summary is needed for the purge
  await q('UPDATE sessions SET extracted_upto = (SELECT max(id) FROM messages WHERE session_id = sessions.id) WHERE id = $1',
    [uaSession]);
  await q(`UPDATE sessions SET ended_at = now() - interval '8 days' WHERE id = $1`, [ubSession]);
  await purgeExpiredTranscripts();
  check("on 'summary' mode a closed session's transcript is purged once read, without waiting for a summary",
    (await msgsIn()) === 0, String(await msgsIn()));

  // ---- the summarize endpoint ----
  const ps = await talk(ub.id);
  const tried = await call(`/api/sessions/${ps}/summarize`, { method: 'POST', token: ub.tok });
  check('summarising gets as far as the model, which fails without leaking why',
    tried.status === 502 && typeof tried.body?.error === 'string' && !tried.body.error.includes('key'),
    `${tried.status} ${JSON.stringify(tried.body)}`);

  // ---- export and erase cover the profile ----
  await rememberFacts(pu.id, [{ kind: 'style', subject: 'emoji', content: 'Любит смайлики' }]);
  const exp = await call('/api/memory/export', { token: pu.tok });
  check('the export includes the profile, with where each field came from',
    exp.status === 200 && exp.body?.user_profile?.preferred_name === 'Вова' &&
      exp.body?.user_profile?.sources?.preferred_name === 'user' &&
      (exp.body?.facts as { kind: string }[]).some((f) => f.kind === 'style'),
    JSON.stringify(exp.body?.user_profile));
  const erase = await call('/api/memory/all', { method: 'DELETE', token: pu.tok });
  const gone = (await getProfile(pu.id)) as UserProfile | null;
  check('erasing memory erases the profile too', erase.status === 200 && gone === null,
    `${erase.status} ${JSON.stringify(erase.body)} ${JSON.stringify(gone)}`);
}
