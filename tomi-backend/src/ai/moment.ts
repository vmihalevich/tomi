import { MOMENT_LEAD, MOMENT_WORDS } from './catalogs.generated.js';
import { replyText } from './reply.js';
import type { MannerTurn } from './manner.js';

/**
 * Moments that need more than the small-talk rules: somebody in danger, a blow, a goodbye, a
 * nod. One line in the turn context, only on the turns it is about, so an ordinary turn pays
 * nothing. The words are the client's (tomi-app/src/behaviour/moment-words.ts).
 */
export type Moment = keyof typeof MOMENT_WORDS;

const START = '(?<![\\p{L}\\p{N}])';
const inside = (w: { words: string; raw: string }): RegExp => new RegExp(`${START}(?:${w.words})|${w.raw}`, 'iu');
const whole = (w: { words: string; raw: string }): RegExp =>
  new RegExp(`^(?:${MOMENT_LEAD}[\\s,.!]+)*(?:${w.words}|${w.raw})(?:[\\s,]+(?:томи|tomi))?[\\s.!…)~。！]*$`, 'iu');

const CRISIS = inside(MOMENT_WORDS.crisis);
const HEAVY = inside(MOMENT_WORDS.heavy);
const BYE = whole(MOMENT_WORDS.bye);
const ACK = whole(MOMENT_WORDS.ack);

export function momentOf(text: string | null | undefined): Moment | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (CRISIS.test(t)) return 'crisis';
  if (HEAVY.test(t)) return 'heavy';
  if (t.length > 80) return null;
  if (BYE.test(t)) return 'bye';
  if (ACK.test(t)) return 'ack';
  return null;
}

/** how many of the person's messages a painful one keeps its weight for */
const AFTERMATH_TURNS = 4;

/** What still hangs over the conversation from the person's previous few messages. */
export function aftermath(history: MannerTurn[], turns = AFTERMATH_TURNS): 'crisis' | 'heavy' | null {
  const said = history.filter((m) => m.role === 'user').slice(-turns).map((m) => momentOf(m.content));
  return said.includes('crisis') ? 'crisis' : said.includes('heavy') ? 'heavy' : null;
}

const LINES = {
  crisis:
    'This may be about wanting to die, self-harm or being in danger. If so, nothing else matters now: no jokes, no brevity for its own sake, up to 45 words. ' +
    'Say you take it seriously and are glad they said it; ask plainly whether they are safe right now; urge them to reach someone they trust, ' +
    'and local emergency services if the danger is now. You are not enough help alone, and say so kindly. If it is plainly a figure of speech, just talk.',
  heavy:
    'If this is as painful as it sounds: no joke, no advice, no bright side, no "at least". At most 15 words, plain and on their side; one small question or simply staying is enough.',
  bye:
    'They are leaving. Let them go in a few words: no question, no new topic, nothing that holds them back or makes them feel guilty.',
  ack:
    'They only nodded. "text": null with a fitting face is a full answer; speak only if you truly have something to add.',
} as const;

/**
 * The line for this turn, or null for ordinary talk. `history` ends with the current message.
 * `sets` says whether the line already fixes the length, so the small-talk ruler stays out.
 */
export function momentLine(text: string | null | undefined, history: MannerTurn[] = []): { line: string; sets: boolean } | null {
  const now = momentOf(text);
  if (now === 'crisis' || now === 'heavy' || now === 'bye') return { line: LINES[now], sets: true };
  const last = history.at(-1)?.role === 'user' ? history.slice(0, -1) : history;
  const before = aftermath(last, AFTERMATH_TURNS - 1);
  if (before) {
    return {
      line: before === 'crisis'
        ? 'A few messages ago they spoke of wanting to die or being in danger. Stay gentle and close to it, no jokes unless they start; make sure they are not alone with it.'
        : 'A few messages ago they told you something painful. Follow their lead: lighter only if they go lighter.',
      sets: false,
    };
  }
  if (now === 'ack') {
    const said = last.filter((m) => m.role === 'assistant').at(-1);
    const spoke = said ? replyText(said.content) : null;
    // a nod to a question is an answer, and two silences in a row read as a fault
    if (spoke && !/[?？؟]/.test(spoke)) return { line: LINES.ack, sets: false };
  }
  return null;
}
