import { tokenize, type Token } from './tokens';
import { spanIntervals } from './pace';
import { planSession, type ReadView, type Segment } from './progression';
import type { LibText } from './library';

/**
 * One reading session as a state machine: read → quiz → done. No drawing and no clock of its
 * own — the scene feeds it time, which is what lets a session pause while a reply covers the
 * screen instead of racing ahead.
 */

export type RunKind = 'train' | 'check';
export type RunPhase = 'read' | 'quiz' | 'done';

export interface Run {
  kind: RunKind;
  view: ReadView;
  text: LibText;
  tokens: Token[];
  base: number;
  segs: Segment[];
  /** per-word dwell in ms; empty for a check, which the reader paces */
  iv: number[];
  /** current word, and ms already spent on it */
  i: number;
  t: number;
  /** ms of reading so far, pauses excluded */
  elapsed: number;
  phase: RunPhase;
  q: number;
  picks: number[];
}

const SPRINT = 1.22;

export function newRun(kind: RunKind, view: ReadView, text: LibText, base: number): Run {
  const tokens = tokenize(text.body, text.lang);
  const segs = planSession(tokens.length);
  const iv = kind === 'train'
    ? spanIntervals(tokens, segs.map((s) => ({ from: s.from, to: s.to, wpm: base * s.mult })))
    : [];
  return { kind, view, text, tokens, base, segs, iv, i: 0, t: 0, elapsed: 0, phase: 'read', q: 0, picks: [] };
}

/** Advance by `dtMs` of reading time. A training run turns to the quiz after its last word. */
export function tickRun(r: Run, dtMs: number): void {
  if (r.phase !== 'read') return;
  r.elapsed += dtMs;
  if (r.kind !== 'train') return;
  r.t += dtMs;
  while (r.i < r.tokens.length && r.t >= r.iv[r.i]) {
    r.t -= r.iv[r.i];
    r.i++;
  }
  if (r.i >= r.tokens.length) {
    r.i = r.tokens.length - 1;
    r.phase = 'quiz';
  }
}

/** The reader says "done" on a check. */
export function finishReading(r: Run): void {
  if (r.phase === 'read') r.phase = 'quiz';
}

export const segmentOf = (r: Run): Segment | null =>
  r.segs.find((s) => r.i >= s.from && r.i < s.to) ?? null;

export function progressOf(r: Run): number {
  if (!r.tokens.length) return 1;
  if (r.phase !== 'read') return 1;
  return Math.min(1, (r.i + (r.iv[r.i] ? r.t / r.iv[r.i] : 0)) / r.tokens.length);
}

/** Record an answer; true if it was right. */
export function answer(r: Run, k: number): boolean {
  if (r.phase !== 'quiz') return false;
  const q = r.text.questions[r.q];
  r.picks.push(k);
  r.q++;
  if (r.q >= r.text.questions.length) r.phase = 'done';
  return q.answer === k;
}

const correctCount = (r: Run): number =>
  r.picks.filter((k, i) => r.text.questions[i]?.answer === k).length;

export interface Outcome {
  kind: RunKind;
  text_id: string;
  lang: string;
  words: number;
  /** the working speed of a training, or the measured speed of a check */
  wpm: number;
  sprint_wpm: number | null;
  correct: number;
  total: number;
}

/** Server bounds for any speed, words per minute. */
const WPM_FLOOR = 10;
const WPM_CEIL = 1000;

export function outcomeOf(r: Run): Outcome {
  const words = r.tokens.length;
  const measured = r.elapsed > 0 ? (words * 60000) / r.elapsed : WPM_CEIL;
  const wpm = r.kind === 'train' ? r.base : measured;
  return {
    kind: r.kind,
    text_id: r.text.id,
    lang: r.text.lang,
    words,
    wpm: Math.min(WPM_CEIL, Math.max(WPM_FLOOR, Math.round(wpm))),
    sprint_wpm: r.kind === 'train' ? Math.min(WPM_CEIL, Math.round(r.base * SPRINT)) : null,
    correct: correctCount(r),
    total: r.text.questions.length,
  };
}
