/**
 * When Tomi's own lines are welcome, and what is left of his mood. Pure; the runtime half is
 * `company.ts`.
 */
import type { Moment } from './moment';
import type { Tone } from './appraise';

const HOUR = 3600_000;

export const COMPANY = {
  /** lines of his own with no answer before he keeps them to himself */
  unansweredMax: 2,
  /** and after this long he may try once more */
  forgetMs: 6 * HOUR,
  /** jokes and silly acts stay away this long after something painful */
  gentleMs: 8 * HOUR,
  /** a touch this soon after a goodbye is still the goodbye */
  leavingMs: 60_000,
  mood: { halfLifeMs: 5 * HOUR, min: 0.15, rude: 0.5, praise: 0.35, sad: 0.45, glad: 0.4 },
  /** share of the day's mood the face rests at */
  restShare: 0.3,
} as const;

export interface DayMood { cause: Tone; strength: number; at: number }
export interface Company {
  /** when the person said goodbye; 0 = they are here */
  leftAt: number;
  painfulAt: number;
  unanswered: number;
  lastOwnAt: number;
  mood: DayMood | null;
}

export const createCompany = (): Company => ({ leftAt: 0, painfulAt: 0, unanswered: 0, lastOwnAt: 0, mood: null });

export function moodNow(m: DayMood | null, now: number): number {
  return m ? m.strength * Math.pow(0.5, Math.max(0, now - m.at) / COMPANY.mood.halfLifeMs) : 0;
}

const GOOD: ReadonlySet<Tone> = new Set(['praise', 'glad']);

function feel(c: Company, tone: Tone, now: number): void {
  const left = moodNow(c.mood, now);
  const add = COMPANY.mood[tone];
  const same = c.mood && GOOD.has(c.mood.cause) === GOOD.has(tone);
  // a kind word first has to wear off the sting
  if (c.mood && !same && left > add) c.mood = { ...c.mood, strength: left - add, at: now };
  else c.mood = { cause: tone, strength: Math.min(1, add + (same ? left * 0.6 : 0)), at: now };
}

/** The person wrote or said something. */
export function heard(c: Company, moment: Moment | null, tone: Tone | null, now: number): void {
  c.unanswered = 0;
  c.leftAt = moment === 'bye' ? now : 0;
  const painful = moment === 'crisis' || moment === 'heavy';
  if (painful) c.painfulAt = now;
  const felt = painful ? 'sad' : tone;
  if (felt) feel(c, felt, now);
}

/** They touched the app again after a goodbye. */
export function back(c: Company, now: number): boolean {
  if (!c.leftAt || now - c.leftAt < COMPANY.leavingMs) return false;
  c.leftAt = 0;
  return true;
}

export function spokeFirst(c: Company, now: number): void {
  c.unanswered++;
  c.lastOwnAt = now;
}

/** May he say something nobody asked for? Not to a person who left, and not a third time into silence. */
export function mayOpen(c: Company, now: number): boolean {
  if (c.leftAt) return false;
  return c.unanswered < COMPANY.unansweredMax || now - c.lastOwnAt > COMPANY.forgetMs;
}

export const gentle = (c: Company, now: number): boolean => c.painfulAt > 0 && now - c.painfulAt < COMPANY.gentleMs;

/** -1..1: where the mood settles when nothing is happening. */
export function restValence(c: Company, now: number): number {
  const s = moodNow(c.mood, now) * COMPANY.restShare;
  return c.mood && GOOD.has(c.mood.cause) ? s : -s;
}
