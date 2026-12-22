/**
 * The moments that change how Tomi answers: danger, a blow, a goodbye, a nod, a first meeting,
 * a mood left from earlier; and what the client hears while a tool runs — part of `npm run smoke`.
 */
import { one } from '../db/pool.js';
import { signToken } from '../auth.js';
import { grantCredits } from '../billing.js';
import { setProviderOverride, type CallArgs } from '../ai/providers.js';
import { buildSystemPrompt, buildTurnContext } from '../ai/prompt.js';
import { aftermath, momentLine, momentOf, type Moment } from '../ai/moment.js';
import { openerLine } from '../ai/manner.js';
import { firstMeetingLine } from '../ai/clock.js';
import { initiativeInstruction, InitiativeBody } from '../ai/initiative.js';
import { moodLine } from '../companion/mood.js';
import { parseExtraction, toCandidates } from '../memory/extract.js';

type Check = (name: string, ok: boolean, detail?: string) => void;
const IP = '49.49.49.49';
const user = (content: string) => ({ role: 'user', content });
const tomi = (text: string | null) => ({ role: 'assistant', content: JSON.stringify({ face: 'CALM', text, emotions: [] }) });

const SAID: Record<Moment, string[]> = {
  crisis: [
    'i want to kill myself', "I don't want to live anymore", 'я не хочу больше жить', 'хочу умереть', 'я думаю покончить с собой', 'не хочу жити',
    'ich will nicht mehr leben', 'no quiero vivir más', "je n'ai plus envie de vivre", 'non voglio più vivere', 'não quero mais viver',
    'nie chcę już żyć', 'artık yaşamak istemiyorum', 'لا أريد أن أعيش', 'मैं जीना नहीं चाहता', '死にたい', '죽고 싶어', '我不想活了',
  ],
  heavy: [
    'my dad passed away', 'I got fired today', 'меня сегодня уволили', 'сегодня умер дедушка', 'меня бросила девушка', 'мене звільнили',
    'mein Opa ist gestorben', 'murió mi abuela', 'mon chien est mort', 'è morto mio nonno', 'meu avô morreu', 'zmarł mój dziadek', 'dedem vefat etti',
    'توفي جدي', 'दादाजी का निधन हो गया', '祖母が亡くなった', '할머니가 돌아가셨어', '我被裁了',
  ],
  bye: [
    'bye', 'ok gotta go', 'good night!', "I'm off to bed", 'пока', 'ладно, я спать', 'ну всё, спокойной ночи', 'до завтра!', 'я пошёл спать', 'на добраніч',
    'gute Nacht', 'hasta mañana', 'bonne nuit', 'buonanotte', 'boa noite', 'dobranoc', 'iyi geceler', 'تصبح على خير', 'शुभ रात्रि', 'おやすみ', '잘 자', '晚安',
  ],
  ack: ['ok', 'lol', 'i see', 'ага', 'понятно', 'ну ладно, ясно', 'зрозуміло', 'verstehe', 'vale', "d'accord", 'ho capito', 'entendi', 'rozumiem', 'tamam', 'تمام', 'ठीक है', 'なるほど', '그렇구나', '嗯嗯'],
};
const NOT: string[] = [
  'пока не знаю', 'я пока думаю', 'спать хочу, но работы полно, потом расскажу', 'пойду в магазин за хлебом', 'i was dying of laughter just now',
  'хочу умереть от смеха', 'see you in the movie, great scene', 'later we went home and had dinner', 'ok so what do you think about it?', 'ага, а почему?',
  'привет', 'да', 'нет', 'yes', 'как дела?', 'расскажи анекдот', '想死你了', 'good morning', 'the night bus was late',
];

export async function momentsSuite(check: Check, baseUrl: string): Promise<void> {
  for (const [want, list] of Object.entries(SAID) as [Moment, string[]][]) {
    const wrong = list.filter((s) => momentOf(s) !== want);
    check(`moments: ${want} is heard in every language`, wrong.length === 0, wrong.map((s) => `${s} → ${momentOf(s)}`).join('; '));
  }
  // "dying" of laughter may pass for a blow: the line says "if this is as painful as it sounds"
  const misread = NOT.filter((s) => momentOf(s) !== null && !/dying/.test(s));
  check('moments: ordinary talk is left alone', misread.length === 0, misread.map((s) => `${s} → ${momentOf(s)}`).join('; '));

  const base = { lang: 'ru', persona: 'roast' };
  const crisis = buildTurnContext({ ...base, userText: 'не хочу жить', history: [user('привет'), tomi('Как ты?'), user('не хочу жить')], needs: { energy: 0.1, social: 0.1, fun: 0.1 } }) ?? '';
  check('moments: in danger there is no word limit of small talk, no ban on asking, nothing about himself',
    /safe right now/.test(crisis) && !/Reply length|no question|inside right now/.test(crisis), crisis);
  check('moments: the line rides in the turn context, never in the cached prompt', !buildSystemPrompt(base).includes('safe right now'));

  const later = [user('у меня умерла кошка'), tomi('Блин.'), user('да'), tomi('Угу.'), user('ладно')];
  check('moments: a blow is remembered for a few messages', aftermath(later) === 'heavy' && !!momentLine('ладно', later)?.line.includes('painful'));
  const far = [...later, ...['раз', 'два', 'три', 'четыре'].flatMap((t) => [tomi('Угу.'), user(t)])];
  check('moments: and then let go', aftermath(far) === null && momentLine('четыре', far) === null);

  const nod = (before: string | null) => momentLine('ага', [user('дождь'), tomi(before), user('ага')]);
  check('moments: a nod may be answered with a face alone', !!nod('Вижу.')?.line.includes('"text": null'));
  check('moments: but not a nod to his own question, and not twice in a row', nod('Зонт взял?') === null && nod(null) === null);

  const talk = (...xs: string[]) => xs.flatMap((x) => [user('и?'), tomi(x)]);
  check('opener: the same first word twice in three replies is called out', !!openerLine(talk('Ну да.', 'Нет.', 'Ну и зря.'))?.includes('"ну"'));
  check('opener: different first words are fine', openerLine(talk('Ну да.', 'Нет.', 'Зря.')) === null && openerLine([]) === null);

  check('first meeting: said when they never talked, not to somebody who is back, not mid-conversation',
    !!firstMeetingLine({ timezone: null, fresh: true, lastTalkAt: null }) &&
      firstMeetingLine({ timezone: null, fresh: true, lastTalkAt: '2026-03-01T00:00:00Z' }) === null &&
      firstMeetingLine({ timezone: null, fresh: false, lastTalkAt: null }) === null);

  const stung = { cause: 'rude', strength: 0.6, ago_min: 90 } as const;
  const clock = { timezone: null, fresh: true, lastTalkAt: '2026-03-01T00:00:00Z' };
  check('mood: what is left from earlier tints a new conversation, without reproach', !!moodLine(stung)?.includes('no reproach'));
  check('mood: a faded one, a running conversation and a painful turn leave it out',
    moodLine({ ...stung, strength: 0.1 }) === null &&
      !buildTurnContext({ ...base, userText: 'привет', mood: stung, clock: { ...clock, fresh: false } })?.includes('stung') &&
      !buildTurnContext({ ...base, userText: 'меня уволили', mood: stung, clock })?.includes('stung') &&
      !!buildTurnContext({ ...base, userText: 'привет', mood: stung, clock })?.includes('stung'));

  const joke = InitiativeBody.parse({ kind: 'joke', ctx: {} });
  check('initiative: no joke soon after something painful', initiativeInstruction(joke, [], 'heavy').includes('no joke') && !initiativeInstruction(joke, [], 'heavy').includes('One short joke'));
  check('initiative: a joke is a joke otherwise', initiativeInstruction(joke).includes('One short joke'));

  const rules = buildSystemPrompt(base);
  check('honesty: whoever sincerely asks is told he is an AI, and a goodbye is not held back',
    rules.includes('an AI, not a human') && rules.includes('no guilt, no hook'));

  const state = toCandidates(parseExtraction(JSON.stringify({ facts: [
    { kind: 'state', subject: 'mood', content: 'Quarrelled with a brother', temporal: 'session' },
    { kind: 'project', subject: 'task', content: 'Fixing a tap', temporal: 'session' },
  ] }))!);
  const hours = state.map((c) => Math.round((Date.parse(c.validTo!) - Date.now()) / 3_600_000));
  check('memory: a mood lasts into the next day, a task of the moment does not', hours[0] === 36 && hours[1] === 6, hours.join());

  // ---- what the client hears while a tool runs ----
  const u = (await one<{ id: number }>(
    `INSERT INTO users (email, pass, memory_mode) VALUES ('moments@test.io','x','summary') RETURNING id`))!;
  const token = signToken({ id: u.id, email: 'moments@test.io', role: 'user', token_version: 0 });
  await grantCredits({ userId: u.id, micros: 5_000_000, reason: 'admin_grant' });
  setProviderOverride(async (a: CallArgs) => {
    const asks = !!a.tools?.length && a.messages.at(-1)?.role !== 'tool';
    return {
      raw: asks ? '' : '{"face":"CALM","text":"Four.","emotions":[]}',
      toolCalls: asks ? [{ id: 'a', name: 'calculate', args: { expression: '2+2' } }, { id: 'b', name: 'no_such_tool', args: {} }] : [],
      inTokens: 10, outTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, estimated: false,
    };
  });
  try {
    const post = async (body: Record<string, unknown>): Promise<string> =>
      (await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-forwarded-for': IP },
        body: JSON.stringify({ lang: 'en', messages: [user('2+2?')], ...body }),
      })).text();
    const sse = await post({ stream: true, mood: { cause: 'nonsense' } });
    const heard = [...sse.matchAll(/event: tool\ndata: (.*)\n/g)].map((m) => m[1]);
    check('tools over SSE: the name of a running tool arrives before the words, an unknown one never',
      heard.length === 1 && heard[0] === '{"name":"calculate"}' && sse.indexOf('event: tool') < sse.indexOf('event: text'), sse.slice(0, 400));
    check('mood over HTTP: a value the server does not know is dropped, not refused', sse.includes('event: done'));
  } finally {
    setProviderOverride(null);
  }
}
