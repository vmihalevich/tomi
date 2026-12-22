/**
 * A light trim of assistant filler the style rules did not prevent: a stand-alone "Sure!" in
 * front of the answer, praise of the question, a "hope that helps" closer, markdown. The
 * prompt is the real fix; this is the safety net, so it is conservative — it removes whole
 * interjections and whole closing sentences, never words inside the answer, and never leaves
 * an empty reply.
 */

import { mendReplyRaw } from './reply.js';

const B = '(?<![\\p{L}\\p{N}])';

/** Stand-alone interjections: removed only when a "!" or "." makes them a sentence of their own. */
// "Отлично!" or "Great!" is a reaction to the user's news, not filler, so it is not here.
const INTERJECTIONS = [
  'конечно', 'разумеется', 'безусловно', 'с удовольствием',
  'sure', 'of course', 'certainly', 'absolutely',
];
/** Praise of the question and empty lead-ins: removed with any punctuation after them. */
const LEADS = [
  'отличный вопрос', 'хороший вопрос', 'интересный вопрос', 'прекрасный вопрос', 'классный вопрос',
  'что ж', 'итак', 'давай разберёмся', 'давай разберемся',
  'great question', 'good question', 'interesting question', 'what a great question', 'well', 'so',
];

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const INTERJECTION_RX = new RegExp(`^\\s*(?:${INTERJECTIONS.map(esc).join('|')})\\s*[!.…]+\\s+`, 'iu');
const LEAD_RX = new RegExp(`^\\s*(?:${LEADS.map(esc).join('|')})\\s*[!.,:…—–-]+\\s+`, 'iu');

/** Whole closing sentences an assistant adds and a friend never would. */
const CLOSERS = [
  `${B}если (?:что|будут вопросы|нужно (?:что-то )?ещё|понадобится)[^.!?]*[.!?…]*`,
  `${B}чем (?:ещё )?(?:я )?могу помочь[^.!?]*[.!?…]*`,
  `${B}обращайся[^.!?]*[.!?…]*`,
  `${B}надеюсь,? (?:это |я )?помог(?:ло|ла|у)?[^.!?]*[.!?…]*`,
  `${B}рад(?:а)? (?:был(?:а)? )?помочь[^.!?]*[.!?…]*`,
  `${B}дай(?:те)? знать,? если[^.!?]*[.!?…]*`,
  `${B}hope (?:this|that|it) helps[^.!?]*[.!?…]*`,
  `${B}let me know if[^.!?]*[.!?…]*`,
  `${B}(?:is there )?anything else[^.!?]*[.!?…]*`,
  `${B}feel free to[^.!?]*[.!?…]*`,
  `${B}happy to help[^.!?]*[.!?…]*`,
];
const CLOSER_RX = new RegExp(`(?:^|(?<=[.!?…]))\\s*(?:${CLOSERS.join('|')})\\s*$`, 'iu');

const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;
const upperFirst = (s: string): string => s.replace(/^(\s*[«"(]?)(\p{Ll})/u, (_, p: string, c: string) => p + c.toUpperCase());

/** Markdown has nowhere to render on the display: bold, headings and bullets become plain text. */
function plain(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
}

/** The opening interjection or lead-in, removed when something worth saying follows it. */
export function trimLeading(text: string): string {
  let out = text;
  for (let i = 0; i < 2; i++) {
    const m = out.match(LEAD_RX) ?? out.match(INTERJECTION_RX);
    if (!m) break;
    const rest = out.slice(m[0].length);
    if (!words(rest)) break;
    out = upperFirst(rest);
  }
  return out;
}

/**
 * Whether a streamed prefix may still turn out to be a removable opener: hold it back a few
 * tokens instead of showing "Конечно" and then taking it away.
 */
export function fillerPending(text: string): boolean {
  const t = text.trimStart().toLowerCase();
  if (!t || t.length > 32) return false;
  for (const p of [...INTERJECTIONS, ...LEADS]) {
    if (p.startsWith(t)) return true;
    // the word is complete; what follows it decides, so wait for the next word
    if (t.startsWith(p) && /^[\s!.,:…—–-]*$/.test(t.slice(p.length))) return true;
  }
  return false;
}

export function cleanReplyText(text: string): string {
  let out = plain(text);
  out = trimLeading(out);
  for (let i = 0; i < 2; i++) {
    const cut = out.replace(CLOSER_RX, '').trim();
    if (cut === out || !words(cut)) break;
    out = cut;
  }
  return out || text;
}

function stripFences(raw: string): string {
  return String(raw).trim().replace(/^```(json)?\s*/i, '').replace(/```\s*$/, '').trim();
}

/**
 * The reply envelope with its text cleaned. Byte-identical when nothing changed: the client
 * resends this as history, and a cached prefix needs the same bytes every turn.
 */
export function cleanReplyRaw(said: string): string {
  const raw = mendReplyRaw(said);
  let j: unknown;
  try {
    j = JSON.parse(stripFences(raw));
  } catch {
    return raw;
  }
  if (typeof j !== 'object' || j === null || Array.isArray(j)) return raw;
  const t = (j as Record<string, unknown>).text;
  if (typeof t !== 'string') return raw;
  const cleaned = cleanReplyText(t);
  return cleaned === t ? raw : JSON.stringify({ ...(j as Record<string, unknown>), text: cleaned });
}
