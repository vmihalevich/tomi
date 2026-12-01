import type { Token } from './tokens';

/**
 * How long each unit stays up. Weights shape the rhythm, then everything is rescaled so the
 * average is exactly the stated speed: `sum = words × 60000 / wpm`. Pure, see tokens.ts.
 */

/** Relative dwell of one unit before normalisation. */
function weight(t: Token): number {
  let w = 1;
  if (t.len > 12) w *= 1.6;
  else if (t.len > 8) w *= 1.3;
  if (t.pause === 3) w *= 2.5;
  else if (t.pause === 2) w *= 2;
  else if (t.pause === 1) w *= 1.5;
  if (t.num) w *= 1.5;
  return w;
}

/** Total time of `words` units at `wpm`, in ms. */
export const totalMs = (words: number, wpm: number): number => (words * 60000) / Math.max(1, wpm);

/** Per-unit intervals in ms at one speed. */
export function intervals(tokens: readonly Token[], wpm: number): number[] {
  return spread(tokens, 0, tokens.length, wpm);
}

/** Intervals for `tokens[from, to)` normalised to that slice's own speed. */
function spread(tokens: readonly Token[], from: number, to: number, wpm: number): number[] {
  const n = to - from;
  if (n <= 0) return [];
  const ws: number[] = [];
  let sum = 0;
  for (let i = from; i < to; i++) {
    const w = weight(tokens[i]);
    ws.push(w);
    sum += w;
  }
  const k = totalMs(n, wpm) / sum;
  return ws.map((w) => w * k);
}

interface PaceSpan {
  from: number;
  to: number;
  wpm: number;
}

/** Intervals for a session split into spans with their own speeds (see progression.ts). */
export function spanIntervals(tokens: readonly Token[], spans: readonly PaceSpan[]): number[] {
  const out: number[] = [];
  for (const s of spans) out.push(...spread(tokens, s.from, s.to, s.wpm));
  return out;
}
