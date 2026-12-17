/**
 * What makes Tomi talk like somebody who was there yesterday: the clock, the habits read from
 * the conversation, unfinished threads and when they stop being offered — part of `npm run smoke`.
 */
import { one, q } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { clockLine } from '../ai/clock.js';
import { mannerLine, questionLine } from '../ai/manner.js';
import { buildTurnContext } from '../ai/prompt.js';
import { extractSession, parseExtraction, toCandidates } from '../memory/extract.js';
import { liveFacts, rememberFacts } from '../memory/facts.js';
import { noteRecall, recentLifeFacts } from '../memory/recall.js';
import { updateProfile } from '../memory/profile.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '48.48.48.48';
const json = (v: unknown): string => JSON.stringify(v);
const users = (...said: string[]) => said.map((content) => ({ role: 'user', content }));
const tomi = (text: string) => ({ role: 'assistant', content: json({ text, emotions: [{ name: 'HAPPY', sec: 3 }] }) });

export async function humanSuite(check: Check, rawCall: Call): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  // ---- the clock ----
  const now = new Date('2026-03-12T07:30:00Z');
  const berlin = (lastTalkAt: string | null, fresh = true) => clockLine({ timezone: 'Europe/Berlin', lastTalkAt, fresh }, now) ?? '';
  check('clock: local weekday, date and time', berlin(null) === 'Now for them: Thursday 2026-03-12, 08:30.', berlin(null));
  check('clock: last night is yesterday, not "9 hours ago"', berlin('2026-03-11T22:30:00Z').includes('You last talked yesterday'));
  check('clock: a short break is not mentioned', !berlin('2026-03-12T06:00:00Z').includes('last talked'));
  check('clock: a long gap may get a word, without reproach',
    berlin('2026-02-10T12:00:00Z').includes('30 days ago') && berlin('2026-02-10T12:00:00Z').includes('no reproach'));
  check('clock: inside a conversation the gap is not repeated', !berlin('2026-02-10T12:00:00Z', false).includes('last talked'));
  check('clock: no zone, no invented hour', !/\d\d:\d\d/.test(clockLine({ timezone: null }, now) ?? '') && clockLine(null) === null);

  // ---- how they write ----
  check('manner: three messages say nothing yet', mannerLine(users('ага', 'да', 'нет')) === null);
  const terse = mannerLine(users('ага', 'ты как', 'норм', 'да бля', 'хуйня день')) ?? '';
  check('manner: short, lowercase, informal, swearing', ['a few words', 'no capitals', 'informal address', 'swears'].every((w) => terse.includes(w)), terse);
  const child = mannerLine(users('ага', 'ты как', 'норм', 'да бля', 'хуйня день'), { child: true }) ?? '';
  check('manner: a child swearing is not answered in kind', child.length > 0 && !child.includes('swear'), child);
  const formal = mannerLine(users('Добрый вечер.', 'Как вы поживаете?', 'Расскажите, что у вас нового.', 'Спасибо.')) ?? '';
  check('manner: formal address is kept', formal.includes('formal address') && !formal.includes('informal'), formal);
  check('manner: an ordinary writer gets no line',
    mannerLine(users('I went to the shop and it was closed.', 'So I came back home again.', 'Then it rained for an hour.', 'Now I am reading a book.')) === null);

  check('questions: after one of its own, Tomi is told not to ask', !!questionLine([...users('привет'), tomi('Привет. Что нового?'), ...users('ничего')]));
  check('questions: after a statement there is no such note', questionLine([...users('привет'), tomi('Привет.'), ...users('ага')]) === null);
  const asking = buildTurnContext({
    lang: 'ru', persona: 'default', userText: 'привет', history: [...users('пока'), tomi('Пока. Завтра придёшь?'), ...users('привет')],
    recent: [{ kind: 'event', subject: 'exam', content: 'Exam on 2026-03-11' }],
  }) ?? '';
  check('questions: an unfinished thread may still be asked about', asking.includes('Lately in their life') && !asking.includes('no question this time'), asking);

  // ---- unfinished threads ----
  const email = 'human@test.io';
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','summary') RETURNING id`, [email]))!;
  const tok = signToken({ id: u.id, email, role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });
  await rememberFacts(u.id, [{ kind: 'event', subject: 'interview', content: 'Interview at a bank on 2026-03-11' }]);
  const offered = async (): Promise<number[]> => (await recentLifeFacts(u.id)).map((f) => Number(f.id));
  const [thread] = await offered();
  await noteRecall([thread], null);
  check('threads: being recalled by a search does not use one up', (await offered()).includes(thread));
  await noteRecall([thread], null, [thread]);
  check('threads: one offered today is not offered again today', !(await offered()).includes(thread));
  await q(`UPDATE memory_facts SET last_confirmed_at = now() - interval '5 days' WHERE id = $1`, [thread]);
  await q(`UPDATE memory_retrievals SET created_at = now() - interval '2 days' WHERE fact_id = $1`, [thread]);
  check('threads: the next day it may come up once more', (await offered()).includes(thread));
  await noteRecall([thread], null, [thread]);
  await q(`UPDATE memory_retrievals SET created_at = now() - interval '2 days' WHERE fact_id = $1`, [thread]);
  check('threads: after two conversations it rests', !(await offered()).includes(thread));
  await q('UPDATE memory_facts SET last_confirmed_at = now() WHERE id = $1', [thread]);
  check('threads: hearing about it again wakes it', (await offered()).includes(thread));

  const finished = await rememberFacts(u.id, [
    { kind: 'event', subject: 'Interview', content: 'Got the job after the interview on 2026-03-11', replaces: true }]);
  const live = (await liveFacts(u.id, ['event'])).map((f) => f.content);
  check('threads: the outcome replaces the plan', finished.superseded === 1 && live.length === 1 && live[0].startsWith('Got the job'), json(live));

  // ---- the extractor ----
  const parsed = parseExtraction(json({ facts: [
    { kind: 'event', subject: 'exam', content: 'Exam on 2026-03-20', temporal: 'until', valid_to: '2026-03-20' },
    { kind: 'boundary', subject: 'ex', content: 'Do not mention the ex', temporal: 'until', valid_to: '2026-03-20' },
    { kind: 'style', subject: 'swearing', content: 'Swears freely' },
    { kind: 'style', subject: 'tone', content: 'Dry' },
  ] }))!;
  const cands = toCandidates(parsed);
  check('extract: an event outlives its date by a week, so Tomi can ask how it went',
    cands[0].validTo?.slice(0, 10) === '2026-03-27' && cands[1].validTo?.slice(0, 10) === '2026-03-20', json(cands.map((c) => c.validTo)));
  const kid = toCandidates(parsed, { child: true }).filter((c) => c.kind === 'style').map((c) => c.subject);
  check('extract: a child gets no swearing or running-joke facts', json(kid) === '["tone"]', json(kid));

  // ---- over HTTP ----
  await updateProfile(u.id, { timezone: 'Europe/Berlin' }, 'user');
  const seen: CallArgs[] = [];
  let extraction = '';
  setProviderOverride(async (a) => {
    const extracting = a.system.startsWith('You extract durable facts');
    if (!extracting) seen.push(a);
    else extraction = a.messages[0].content;
    return {
      raw: extracting ? json({ facts: [], working: { topic: 'x', mood: null, open_loops: [] } }) : json({ text: 'ok', emotions: [{ name: 'HAPPY', sec: 3 }] }),
      toolCalls: [], inTokens: 100, outTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
    };
  });
  const lastTurn = (): string => seen[seen.length - 1]?.messages.at(-1)?.content ?? '';
  const say = (content: string, session_id?: number) =>
    call('/api/chat', { method: 'POST', token: tok, body: { lang: 'en', session_id, messages: [{ role: 'user', content }] } });
  try {
    const first = await say('hi');
    const sid = first.body?.session_id as number;
    check('over HTTP: a new conversation knows the time and what is going on',
      /Now for them: \w+ \d{4}-/.test(lastTurn()) && lastTurn().includes('Got the job') && !seen[0].system.includes('Now for them'), lastTurn());
    await say('ok', sid);
    check('over HTTP: the next turn of it does not bring the thread up again', !lastTurn().includes('Lately in their life'), lastTurn());

    // the client keeps the id of a session the server has closed
    await q(`UPDATE sessions SET ended_at = now() WHERE id = $1`, [sid]);
    await q(`UPDATE usage_events SET created_at = created_at - interval '3 days' WHERE user_id = $1`, [u.id]);
    await q(`UPDATE memory_retrievals SET created_at = created_at - interval '3 days' WHERE session_id = $1`, [sid]);
    await q(`UPDATE memory_facts SET last_confirmed_at = now() - interval '4 days' WHERE user_id = $1`, [u.id]);
    const back = await say('hey', sid);
    check('over HTTP: returning to a closed session is a new conversation',
      back.body?.session_id !== sid && lastTurn().includes('You last talked 3 days ago') && lastTurn().includes('Got the job'), lastTurn());

    const chat = back.body.session_id as number;
    await q(`INSERT INTO messages (session_id, role, content) VALUES ($1,'user',$2)`, [chat, 'I have a dentist appointment tomorrow. '.repeat(8)]);
    await extractSession(u.id, chat, { force: true });
    check('extract: the call carries the day of the conversation and the open threads',
      extraction.includes('Now for them:') && extraction.includes('Open threads: Interview.') && extraction.includes('Known profile:'), extraction.slice(0, 300));
  } finally {
    setProviderOverride(null);
  }
}
