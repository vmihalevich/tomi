/**
 * Every rule of how reading speed moves. The client is the only place these rules live; the
 * server only keeps a ±10 % frame around them. Pure, see tokens.ts — check-reading.mjs
 * exercises every branch.
 */

export type ReadView = 'rsvp' | 'pacer';
export type Level = 1 | 2 | 3 | 4;

export interface AgeBand {
  /** starting RSVP speed, words per minute */
  start: number;
  /** ceiling for the base at this age */
  max: number;
  view: ReadView;
  level: Level;
}

export const MIN_WPM = 20;

/** `null` (age unknown) reads as an adult. */
export function startFor(age: number | null): AgeBand {
  if (age === null || !Number.isFinite(age)) return { start: 160, max: 500, view: 'rsvp', level: 4 };
  if (age <= 7) return { start: 30, max: 70, view: 'pacer', level: 1 };
  if (age <= 8) return { start: 50, max: 110, view: 'pacer', level: 2 };
  if (age <= 9) return { start: 70, max: 150, view: 'pacer', level: 2 };
  if (age <= 10) return { start: 85, max: 180, view: 'rsvp', level: 3 };
  if (age <= 12) return { start: 100, max: 220, view: 'rsvp', level: 3 };
  if (age <= 15) return { start: 130, max: 320, view: 'rsvp', level: 4 };
  if (age >= 65) return { start: 140, max: 400, view: 'rsvp', level: 4 };
  return { start: 160, max: 500, view: 'rsvp', level: 4 };
}

export const clampBase = (n: number, max: number): number =>
  Math.min(Math.max(MIN_WPM, max), Math.max(MIN_WPM, Math.round(n)));

// ---- one session ----------------------------------------------------------------------

export type SegmentKind = 'warmup' | 'work' | 'sprint' | 'return';

export interface Segment {
  kind: SegmentKind;
  /** word range [from, to) */
  from: number;
  to: number;
  /** multiplier on the base */
  mult: number;
}

const PLAN: readonly [SegmentKind, number, number][] = [
  ['warmup', 0.15, 0.9],
  ['work', 0.5, 1],
  ['sprint', 0.2, 1.22],
  ['return', 0.15, 1.03],
];

/** the text cut into four spans by word share. */
export function planSession(words: number): Segment[] {
  const out: Segment[] = [];
  let acc = 0;
  let from = 0;
  for (let k = 0; k < PLAN.length; k++) {
    const [kind, share, mult] = PLAN[k];
    acc += share;
    const to = k === PLAN.length - 1 ? words : Math.round(words * acc);
    out.push({ kind, from, to: Math.max(from, to), mult });
    from = Math.max(from, to);
  }
  return out;
}

// ---- the base between sessions ----------------------------------------------------------

export type ChangeWhy = 'up' | 'down' | 'break' | 'check' | 'manual';

export interface BaseChange {
  /** calendar day in the client's own timezone, YYYY-MM-DD */
  day: string;
  from: number;
  to: number;
  why: ChangeWhy;
}

export type Verdict = 'up' | 'hold' | 'down' | 'day_limit' | 'week_limit';

interface NextBase {
  base: number;
  /** what to append to the change log; null when the base did not move */
  change: BaseChange | null;
  verdict: Verdict;
}

interface NextBaseInput {
  base: number;
  max: number;
  correct: number;
  total: number;
  today: string;
  changes: readonly BaseChange[];
}

const WEEK_CAP = 0.05;

/** Local calendar day of an epoch-ms instant. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole calendar days from `a` to `b` (both YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  const ms = (s: string): number => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

const isDrop = (c: BaseChange): boolean => c.why === 'down' || c.why === 'break';

function result(base: number, to: number, today: string, why: ChangeWhy, verdict: Verdict): NextBase {
  return to === base
    ? { base, change: null, verdict: verdict === 'up' || verdict === 'down' ? 'hold' : verdict }
    : { base: to, change: { day: today, from: base, to, why }, verdict };
}

/**
 * `c ≥ 0.8` → +2 % (at least +1), `0.6 ≤ c < 0.8` → hold, `c < 0.6` →
 * −5 %. At most one rise and one drop per calendar day, rises within the last seven days
 * add up to no more than +5 % of the base they started from, the result stays in
 * `[20, max]`.
 */
export function nextBase(i: NextBaseInput): NextBase {
  const base = clampBase(i.base, i.max);
  const c = i.total > 0 ? i.correct / i.total : 0;

  if (c >= 0.8) {
    if (i.changes.some((x) => x.day === i.today && x.why === 'up')) {
      return { base, change: null, verdict: 'day_limit' };
    }
    const week = i.changes
      .filter((x) => {
        const d = daysBetween(x.day, i.today);
        return x.why === 'up' && d >= 0 && d < 7;
      })
      .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    const ref = week.length ? week[0].from : base;
    const room = Math.floor(ref * WEEK_CAP + 1e-9) - week.reduce((s, x) => s + (x.to - x.from), 0);
    if (room <= 0) return { base, change: null, verdict: 'week_limit' };
    const want = Math.max(1, Math.round(base * 0.02));
    const to = clampBase(base + Math.min(want, room), i.max);
    return result(base, to, i.today, 'up', want > room ? 'week_limit' : 'up');
  }

  if (c >= 0.6) return { base, change: null, verdict: 'hold' };

  if (i.changes.some((x) => x.day === i.today && isDrop(x))) {
    return { base, change: null, verdict: 'day_limit' };
  }
  return result(base, clampBase(base * 0.95, i.max), i.today, 'down', 'down');
}

interface BreakInput {
  base: number;
  max: number;
  /** epoch ms of the last recorded session; null = never */
  lastAt: number | null;
  /** the `lastAt` a break drop was already applied for */
  breakFor: number | null;
  now: number;
  changes: readonly BaseChange[];
}

export const BREAK_MS = 3 * 86_400_000;

/**
 * A gap of more than three days costs −5 % once, before the next session. It counts as the
 * day's drop, so a weak session right after a break does not take a second 5 %.
 */
export function breakBase(i: BreakInput): NextBase | null {
  if (i.lastAt === null || i.now - i.lastAt <= BREAK_MS || i.breakFor === i.lastAt) return null;
  const today = dayKey(i.now);
  if (i.changes.some((x) => x.day === today && isDrop(x))) return null;
  const base = clampBase(i.base, i.max);
  return result(base, clampBase(base * 0.95, i.max), today, 'break', 'down');
}

/** after a plain-text check the base is 90 % of it, 80 % on < 2 of 3. */
export function calibratedBase(measured: number, correct: number, total: number, max: number): number {
  const weak = total > 0 && correct / total < 2 / 3;
  return clampBase(measured * (weak ? 0.8 : 0.9), max);
}
