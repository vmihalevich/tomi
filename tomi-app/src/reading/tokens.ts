/**
 * Text → display units for the reading trainer and the word-by-word reply.
 *
 * Pure on purpose: no DOM, no settings, no `@/` imports — `scripts/check-reading.mjs` loads
 * this file straight from disk.
 */

/** 0 none · 1 clause (, ; : —) · 2 sentence end · 3 paragraph end */
export type Pause = 0 | 1 | 2 | 3;

export interface Token {
  /** what is shown: the word with the punctuation glued to it */
  text: string;
  /** length of the word itself in code points, punctuation excluded */
  len: number;
  /** UTF-16 offset into `text` of the fixation letter, and that letter's UTF-16 length */
  orp: number;
  orpLen: number;
  pause: Pause;
  num: boolean;
  /** UTF-16 span of `text` in the source string */
  start: number;
  end: number;
}

const CLAUSE = /[,;:‒-―、，；：،؛]/;
const SENTENCE = /[.!?…。！？؟।]/;
/** always open the word after them, even with no space before (CJK runs have none) */
const OPENER = /^[«“„‘‚(\[{¿¡「『（【〔《〈]+$/;
const HYPHEN = /^[-‐‑]$/;
const SPACE = /^\s+$/;

/** Fixation letter by word length: 1 → 0, 2–5 → 1, 6–9 → 2, 10–13 → 3, longer → 4. */
export function orpIndex(len: number): number {
  if (len <= 1) return 0;
  if (len <= 5) return 1;
  if (len <= 9) return 2;
  if (len <= 13) return 3;
  return 4;
}

interface Seg {
  s: string;
  i: number;
  word: boolean;
}

const segmenters = new Map<string, Intl.Segmenter | null>();
function segmenterFor(locale: string): Intl.Segmenter | null {
  if (segmenters.has(locale)) return segmenters.get(locale) ?? null;
  let sg: Intl.Segmenter | null = null;
  try {
    if (typeof Intl.Segmenter === 'function') sg = new Intl.Segmenter(locale, { granularity: 'word' });
  } catch {
    sg = null;
  }
  segmenters.set(locale, sg);
  return sg;
}

function segments(text: string, locale: string): Seg[] {
  const sg = segmenterFor(locale);
  if (sg) {
    return Array.from(sg.segment(text), (x) => ({ s: x.segment, i: x.index, word: Boolean(x.isWordLike) }));
  }
  // no Segmenter (old Safari/Firefox): spaces and letter runs; CJK degrades to whole runs
  const out: Seg[] = [];
  for (const m of text.matchAll(/(\s+)|([\p{L}\p{N}\p{M}'’]+)|([^\s\p{L}\p{N}\p{M}]+)/gu)) {
    out.push({ s: m[0], i: m.index ?? 0, word: Boolean(m[2]) });
  }
  return out;
}

const cpLen = (s: string): number => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};

function pauseOf(s: string): Pause {
  if (SENTENCE.test(s)) return 2;
  if (CLAUSE.test(s)) return 1;
  return 0;
}

/** UTF-16 offset of code point `cp` inside `s`. */
function cpOffset(s: string, cp: number): { at: number; len: number } {
  let at = 0;
  let k = 0;
  for (const ch of s) {
    if (k === cp) return { at, len: ch.length };
    at += ch.length;
    k++;
  }
  return { at: Math.max(0, s.length - 1), len: s.length ? 1 : 0 };
}

function setOrp(t: Token, prefixLen: number): void {
  const word = t.text.slice(prefixLen);
  const { at, len } = cpOffset(word, Math.min(orpIndex(t.len), Math.max(0, t.len - 1)));
  t.orp = prefixLen + at;
  t.orpLen = len;
}

/**
 * Split into display units. Punctuation sticks to the word before it; an opening quote or
 * bracket sticks to the word after it; a hyphenated compound stays one unit. For CJK and
 * Thai a unit is whatever the segmenter calls a word.
 */
export function tokenize(text: string, locale = 'en'): Token[] {
  const segs = segments(text, locale);
  const out: Token[] = [];
  /** prefix length (UTF-16) of the last token, kept so a hyphen merge can recompute its ORP */
  let lastPrefix = 0;
  let prefix = '';
  let prefixAt = -1;
  let gap = true;

  for (let k = 0; k < segs.length; k++) {
    const { s, i, word } = segs[k];
    const last = out.length ? out[out.length - 1] : null;

    if (word) {
      const t: Token = {
        text: prefix + s,
        len: cpLen(s),
        orp: 0,
        orpLen: 0,
        pause: 0,
        num: /\p{Nd}/u.test(s),
        start: prefix ? prefixAt : i,
        end: i + s.length,
      };
      lastPrefix = prefix.length;
      setOrp(t, lastPrefix);
      out.push(t);
      prefix = '';
      prefixAt = -1;
      gap = false;
      continue;
    }

    if (SPACE.test(s)) {
      if (last && s.includes('\n')) last.pause = 3;
      if (prefix && last) {
        // an opener followed by a space opens nothing — give it back to the word before
        last.text += prefix;
        last.end = prefixAt + prefix.length;
        prefix = '';
        prefixAt = -1;
      }
      gap = true;
      continue;
    }

    const next = segs[k + 1];
    if (last && !gap && HYPHEN.test(s) && next?.word) {
      last.text += s + next.s;
      last.len += 1 + cpLen(next.s);
      last.end = next.i + next.s.length;
      last.num = last.num || /\p{Nd}/u.test(next.s);
      setOrp(last, lastPrefix);
      k++;
      continue;
    }
    if (next?.word && (gap || !last || OPENER.test(s))) {
      if (prefixAt < 0) prefixAt = i;
      prefix += s;
    } else if (last) {
      // a dash standing apart ("word — word") keeps its space; "word," does not gain one
      last.text += gap ? ` ${s}` : s;
      last.end = i + s.length;
      const p = pauseOf(s);
      if (p > last.pause) last.pause = p;
    } else {
      if (prefixAt < 0) prefixAt = i;
      prefix += s;
    }
    gap = false;
  }
  if (prefix && out.length) {
    const last = out[out.length - 1];
    last.text += prefix;
    last.end = prefixAt + prefix.length;
  }
  return out;
}

/** Scripts whose letters join or stack: a word is drawn whole there, never split per letter. */
export const COMPLEX_SCRIPT = /[֐-ࣿऀ-෿฀-๿ༀ-࿿က-႟]/;
export const RTL_SCRIPT = /[֐-ࣿ]/;
