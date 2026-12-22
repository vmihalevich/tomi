/**
 * How a line is said: where it pauses, how fast it runs and what the head does with it. Pure,
 * so the timing of every reply can be checked without a screen (`scripts/check-alive.mjs`).
 */

type Rand = () => number;
export type MarkKind = 'comma' | 'stop' | 'ask' | 'bang' | 'trail';
export interface Mark {
  /** index just past the punctuation: the reveal waits here */
  at: number;
  kind: MarkKind;
}

export const DELIVERY = {
  /** ms per character at an unhurried pace */
  charMs: 24,
  /** up to this many characters behind, the pace is unhurried */
  easyBacklog: 40,
  /** every this many characters more add one unhurried pace on top, up to `rushMax` */
  rushChars: 80,
  rushMax: 4,
  pauseMs: { comma: 110, stop: 260, ask: 260, bang: 220, trail: 460 } satisfies Record<MarkKind, number>,
  /** a pause is a breath between phrases: after a shorter phrase than this it is halved */
  shortPhrase: 9,
  /** with this much still unsaid the pauses shrink towards `pauseMin` */
  pauseBacklog: 220,
  pauseMin: 0.45,
  /** the stream has given nothing new for this long: he is looking for a word */
  stallMs: 650,
  /** at least this long between two head moves of one reply */
  gestureGapMs: 1500,
  gesturesMax: 3,
} as const;

const MARK = /(\.{2,}|…+)|([.!?。！？؟।]+)|([,;:،、，；：]|(?<=\s)[—–](?=\s))/gu;
const CLOSERS = /["'»”’)\]」』]/;
const WIDE = /[。！？、，；：]/;

export function marksOf(text: string): Mark[] {
  const out: Mark[] = [];
  for (const m of text.matchAll(MARK)) {
    let at = m.index + m[0].length;
    while (at < text.length && CLOSERS.test(text[at])) at++;
    // "3.5", "12:30" and "e.g" are not pauses; scripts without spaces pause on their own marks
    if (at < text.length && !/\s/.test(text[at]) && !WIDE.test(m[0])) continue;
    const kind: MarkKind = m[1] ? 'trail' : m[3] ? 'comma' : /[?？؟]/.test(m[2]) ? 'ask' : /[!！]/.test(m[2]) ? 'bang' : 'stop';
    out.push({ at, kind });
  }
  return out;
}

/** Characters a ms with `behind` characters written and not yet said. */
export function pace(behind: number): number {
  const rush = 1 + Math.max(0, behind - DELIVERY.easyBacklog) / DELIVERY.rushChars;
  return Math.min(DELIVERY.rushMax, rush) / DELIVERY.charMs;
}

export function pauseMs(mark: Mark, phrase: number, behind: number): number {
  const hurry = Math.max(DELIVERY.pauseMin, 1 - behind / DELIVERY.pauseBacklog);
  return DELIVERY.pauseMs[mark.kind] * hurry * (phrase < DELIVERY.shortPhrase ? 0.5 : 1);
}

export interface Reveal {
  /** the reveal position with its fraction */
  ch: number;
  pauseUntil: number;
  /** where the current phrase began */
  phraseAt: number;
}
export const createReveal = (ch = 0): Reveal => ({ ch, pauseUntil: 0, phraseAt: ch });

/** Advance by `dt`; returns the mark reached, if any. The last mark of the text is its end, not a pause. */
export function stepReveal(v: Reveal, marks: readonly Mark[], length: number, now: number, dt: number): Mark | null {
  if (now < v.pauseUntil || v.ch >= length) return null;
  const to = Math.min(length, v.ch + dt * pace(length - v.ch));
  const mark = marks.find((m) => m.at > v.ch && m.at <= to && m.at < length);
  if (!mark) {
    v.ch = to;
    return null;
  }
  v.pauseUntil = now + pauseMs(mark, mark.at - v.phraseAt, length - mark.at);
  v.ch = mark.at;
  v.phraseAt = mark.at;
  return mark;
}

const S = '(?:(?![\\p{L}\\p{N}])|$)';
const YES = new RegExp(`^(?:да|ага|угу|точно|конечно|верно|так|yes|yeah|yep|sure|right|exactly|ja|genau|sí|claro|oui|ouais|sì|certo|sim|tak|jasne|evet|tabii|نعم|أجل|हाँ|हां)${S}|^(?:はい|うん|そう|네|응|맞아|是的?|对|對|嗯)`, 'iu');
const NO = new RegExp(`^(?:нет|неа|ні|no|nope|nah|nein|nee|non|não|nie|hayır|yok|لا|नहीं)${S}|^(?:いや|いいえ|ううん|아니|不|没有|沒有)`, 'iu');
/** Does this phrase answer yes or no? In the app's languages; anything else is neither. */
export const yesNo = (s: string): 'yes' | 'no' | null => {
  const t = s.trim();
  return NO.test(t) ? 'no' : YES.test(t) ? 'yes' : null;
};

export type HeadMove = 'nod' | 'shake' | 'tilt' | 'beat';

/**
 * The head's part in one phrase, or null: a yes nods, a no shakes, a question tilts, and an
 * ordinary full stop now and then gets a small beat. After something painful only a slow nod is left.
 */
export function headMove(phrase: string, kind: MarkKind | 'end', opening: boolean, gentle: boolean, r: Rand): HeadMove | null {
  const said = opening ? yesNo(phrase) : null;
  if (gentle) return opening && r() < 0.5 ? 'beat' : null;
  if (said) return said === 'yes' ? 'nod' : 'shake';
  if (kind === 'ask') return 'tilt';
  if (kind === 'bang') return r() < 0.5 ? 'nod' : null;
  if (kind === 'stop' || kind === 'end') return phrase.length > 18 && r() < 0.35 ? 'beat' : null;
  return null;
}
