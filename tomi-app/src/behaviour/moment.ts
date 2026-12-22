import { MOMENT_LEAD, MOMENT_WORDS, type MomentWords } from './moment-words';

/**
 * The moments that change what may happen next, read from words alone. Mirrors
 * tomi-backend/src/ai/moment.ts, which phrases them for the model; the words are shared.
 */
export type Moment = keyof typeof MOMENT_WORDS;

const START = '(?<![\\p{L}\\p{N}])';
const inside = (w: MomentWords): RegExp => new RegExp(`${START}(?:${w.words})|${w.raw}`, 'iu');
const whole = (w: MomentWords): RegExp =>
  new RegExp(`^(?:${MOMENT_LEAD}[\\s,.!]+)*(?:${w.words}|${w.raw})(?:[\\s,]+(?:томи|tomi))?[\\s.!…)~。！]*$`, 'iu');

const CRISIS = inside(MOMENT_WORDS.crisis);
const HEAVY = inside(MOMENT_WORDS.heavy);
const BYE = whole(MOMENT_WORDS.bye);
const ACK = whole(MOMENT_WORDS.ack);

export function momentOf(text: string): Moment | null {
  const t = String(text ?? '').trim();
  if (!t) return null;
  if (CRISIS.test(t)) return 'crisis';
  if (HEAVY.test(t)) return 'heavy';
  if (t.length > 80) return null;
  if (BYE.test(t)) return 'bye';
  if (ACK.test(t)) return 'ack';
  return null;
}
