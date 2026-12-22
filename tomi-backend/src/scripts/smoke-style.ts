/**
 * How Tomi talks and how much it remembers of the conversation: the style block, the per-turn
 * length line, the filler trim, the history guard and the limits the client sizes its window
 * from — part of `npm run smoke`.
 */
import { one, q } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { config } from '../config.js';
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { buildSystemPrompt, buildTurnContext } from '../ai/prompt.js';
import { CARE_RULES } from '../ai/prompt-user.js';
import { styleBlock, lengthBudget, lengthLine } from '../ai/style.js';
import { cleanReplyText, cleanReplyRaw, fillerPending, trimLeading } from '../ai/filler.js';
import { fitHistory } from '../ai/history.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
type Call = (
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; ip?: string },
) => Promise<{ status: number; body: any }>;

const IP = '47.47.47.47';

export async function styleSuite(check: Check, rawCall: Call, baseUrl: string): Promise<void> {
  const call: Call = (path, opts = {}) => rawCall(path, { ip: IP, ...opts });

  // ---- the style block ----
  const ru = styleBlock('ru');
  const de = styleBlock('de');
  check('style: Russian gets the owner\'s examples verbatim',
    ru.includes('Знаю. Пётр Первый. А что?') && ru.includes('Звучит неплохо, ты молодец. Продолжаем?') && ru.includes('«Он»'), ru);
  check('style: other languages get the English pattern and are told to reply in their own',
    de.includes('Herbert. Why?') && de.includes('reply in the conversation language') && !de.includes('Пётр'));
  check('style: bans lists, markdown and assistant closers, keeps facts honest',
    /no lists, bullets, headings, markdown/.test(ru) && ru.includes('hope that helps') && ru.includes('not sure of a fact'));
  const sys = buildSystemPrompt({ lang: 'ru', persona: 'default' });
  check('style: sits in system right after the care rules, and the old 160-character rule is gone',
    sys.indexOf(ru) === sys.indexOf(CARE_RULES) + CARE_RULES.length + 1 && !sys.includes('under 160 characters'));
  check('style: the safety rule survives untouched', CARE_RULES.includes('emergency services') && sys.includes(CARE_RULES));
  check('style: stable per language, so the cached prefix holds',
    buildSystemPrompt({ lang: 'ru', persona: 'default' }) === sys);

  // ---- the length line ----
  const short = lengthBudget('Как дела?');
  const story = lengthBudget('слово '.repeat(80));
  const explain = lengthBudget('Объясни подробно, как работает фотосинтез');
  const why = lengthBudget('А почему небо синее?');
  check('length: a short message gets a few words back', short.words <= 6 && !short.story, JSON.stringify(short));
  check('length: a long story gets a short reaction, not a retelling', story.story && story.words <= 24, JSON.stringify(story));
  check('length: asking for an explanation lifts the cap', explain.detail && explain.words >= 45, JSON.stringify(explain));
  check('length: "why" earns a sentence', why.words >= 20 && !why.detail, JSON.stringify(why));
  const ctx = buildTurnContext({ lang: 'ru', persona: 'default', userText: 'Как дела?' }) ?? '';
  check('length: the line rides in the turn context, never in system',
    ctx.includes('Reply length') && !buildSystemPrompt({ lang: 'ru', persona: 'default' }).includes('Reply length'), ctx);
  check('length: no user text, no line (an initiative has none)',
    lengthLine('') === null && buildTurnContext({ lang: 'ru', persona: 'default' }) === null);

  // ---- the filler trim ----
  const cases: [string, string][] = [
    ['Конечно! Пётр Первый.', 'Пётр Первый.'],
    ['Отличный вопрос! Это был Толстой.', 'Это был Толстой.'],
    ['Sure! Herbert.', 'Herbert.'],
    ['Пётр Первый. Надеюсь, это помогло!', 'Пётр Первый.'],
    ['Толстой. Если что — обращайся!', 'Толстой.'],
    ['Herbert. Let me know if you need anything else!', 'Herbert.'],
    ['**Толстой**, конечно.', 'Толстой, конечно.'],
    ['- раз\n- два', 'раз два'],
  ];
  for (const [inp, out] of cases) check(`filler: «${inp.replace(/\n/g, '⏎')}» → «${out}»`, cleanReplyText(inp) === out, cleanReplyText(inp));
  const kept: string[] = ['Конечно, нет.', 'Конечно!', 'Отлично! Поздравляю.', 'Well done!', 'Надеюсь, это помогло!', 'Ну да.'];
  for (const k of kept) check(`filler: «${k}» is left alone`, cleanReplyText(k) === k, cleanReplyText(k));
  check('filler: a streamed opener is held back until the next word decides',
    fillerPending('Кон') && fillerPending('Конечно') && fillerPending('Конечно! ') && !fillerPending('Конечно, нет') &&
      !fillerPending('Который') && !fillerPending('Пётр'));
  check('filler: the streamed trim is cumulative-safe',
    trimLeading('Конечно! Пётр') === 'Пётр' && trimLeading('Конечно! Пётр Первый').startsWith(trimLeading('Конечно! Пётр')));
  const RAW = '{"face":"HAPPY","text":"Толстой.","emotions":[{"name":"HAPPY","sec":3}]}';
  const twice = JSON.parse(cleanReplyRaw('Думаю о тостах. А ты? {"face":"COZY","text":"Думаю о тостах. А ты?","emotions":[{"name":"COZY","sec":5}],"next":"ponder"}'));
  check('envelope: words said before the object are not said twice', twice.text === 'Думаю о тостах. А ты?' && twice.face === 'COZY');
  check('envelope: an object without words takes the ones in front of it', JSON.parse(cleanReplyRaw('Бывает. {"face":"CALM","next":"nod"}')).text === 'Бывает.');
  check('envelope: plain words become an object', JSON.parse(cleanReplyRaw('Damn. That hurts.')).text === 'Damn. That hurts.');
  check('envelope: a half-written object is left for the client', cleanReplyRaw('Привет","next":"nod"}') === 'Привет","next":"nod"}');
  check('filler: a clean envelope stays byte-identical (it is the cached history)', cleanReplyRaw(RAW) === RAW);
  check('filler: a dirty envelope keeps its keys and loses the filler',
    JSON.parse(cleanReplyRaw('{"face":"HAPPY","text":"Конечно! Толстой.","next":"nod"}')).text === 'Толстой.' &&
      Object.keys(JSON.parse(cleanReplyRaw('{"face":"HAPPY","text":"Конечно! Толстой.","next":"nod"}'))).join() === 'face,text,next');

  // ---- the history guard ----
  const turns = (n: number, len = 10) =>
    Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:`.padEnd(len, 'x') }));
  const many = fitHistory(turns(91), { maxMessages: 70, maxChars: 1e9 });
  check('history: the oldest turns beyond the cap are dropped, the newest kept, a user turn first',
    many.messages.length <= 70 && many.messages.length >= 69 && many.messages[0].role === 'user' &&
      many.messages[many.messages.length - 1].content.startsWith('90:'), `${many.messages.length} kept, ${many.dropped} dropped`);
  const heavy = fitHistory(turns(40, 1000), { maxMessages: 70, maxChars: 12_000 });
  const heavyChars = heavy.messages.reduce((n, m) => n + m.content.length, 0);
  check('history: the character budget trims from the front too', heavyChars <= 12_000 && heavy.dropped >= 28,
    `${heavyChars} chars, ${heavy.dropped} dropped`);
  const lone = fitHistory([{ role: 'user', content: 'y'.repeat(5000) }], { maxMessages: 70, maxChars: 100 });
  check('history: the newest message always survives', lone.messages.length === 1);
  const fits = turns(10);
  check('history: a window inside the limits is passed through as the same array', fitHistory(fits, { maxMessages: 70, maxChars: 1e9 }).messages === fits);
  check('history: the defaults are the 50-70 message window', config.limits.maxMessages >= 50 && config.limits.maxMessages <= 80,
    String(config.limits.maxMessages));

  // ---- over HTTP ----
  const email = 'style@test.io';
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ($1,'x','summary') RETURNING id`, [email]))!;
  const tok = signToken({ id: u.id, email, role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });

  const seen: CallArgs[] = [];
  const DIRTY = '{"face":"HAPPY","text":"Конечно! Пётр Первый. Надеюсь, это помогло!","emotions":[{"name":"HAPPY","sec":3}],"next":"look"}';
  setProviderOverride(async (a) => {
    seen.push(a);
    // stream it the way a provider would: the opener first, then the rest
    if (a.onText) {
      for (const cut of [8, 12, 20, DIRTY.length]) a.onText(DIRTY.slice(0, DIRTY.indexOf('Конечно') + cut));
    }
    return { raw: DIRTY, toolCalls: [], inTokens: 500, outTokens: 30, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false };
  });
  try {
    const long = Array.from({ length: 95 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `реплика ${i}` }));
    const r = await call('/api/chat', { method: 'POST', token: tok, body: { lang: 'ru', messages: long } });
    const sent = seen.find((a) => a.system.startsWith('You are Tomi'))!;
    check('history over HTTP: 95 messages are accepted and trimmed, not refused',
      r.status === 200 && !!sent && sent.messages.length <= config.limits.maxMessages + 1,
      `${r.status} ${sent?.messages.length}`);
    check('history over HTTP: the reply advertises the window the client should keep',
      r.body?.history?.max_messages === config.limits.maxMessages && r.body?.history?.max_chars === config.limits.maxHistoryChars,
      JSON.stringify(r.body?.history));
    check('style over HTTP: the reply comes back without its filler',
      JSON.parse(r.body.raw).text === 'Пётр Первый.', r.body?.raw);
    const stored = await q<{ content: string }>(
      `SELECT m.content FROM messages m JOIN sessions s ON s.id = m.session_id WHERE s.user_id = $1 AND m.role = 'assistant'`, [u.id]);
    check('style over HTTP: the transcript keeps the trimmed text', stored.some((m) => m.content === 'Пётр Первый.'),
      JSON.stringify(stored));
    const lastTurn = sent?.messages[sent.messages.length - 1]?.content ?? '';
    check('style over HTTP: the length line reaches the provider on the current turn',
      lastTurn.includes('Reply length') && !sent.system.includes('Reply length'), lastTurn.slice(0, 200));

    // streamed: the opener is never shown and then taken away
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}`, 'x-forwarded-for': IP },
      body: JSON.stringify({ lang: 'ru', stream: true, messages: [{ role: 'user', content: 'кто подарил подарок Елизавете?' }] }),
    });
    const body = await res.text();
    const texts = [...body.matchAll(/event: text\ndata: (.*)\n/g)].map((m) => (JSON.parse(m[1]) as { text: string }).text);
    check('style over SSE: no streamed text starts with the filler, and each extends the last',
      texts.length > 0 && texts.every((t) => !t.startsWith('Конечно')) && texts.every((t, i) => i === 0 || t.startsWith(texts[i - 1])),
      JSON.stringify(texts));
  } finally {
    setProviderOverride(null);
  }
}
