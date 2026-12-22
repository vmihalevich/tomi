import { momentOf } from './moment';
import { toneOf } from './appraise';
import {
  COMPANY, back, createCompany, gentle, heard, mayOpen, moodNow, restValence, spokeFirst, type Company,
} from './company-model';

/**
 * Whether the person is here, how the last hours went, and what that leaves in Tomi: kept across
 * reloads, never a word of what was said. The rules are in `company-model.ts`.
 */

const KEY = 'tomi.company';
/** a mood younger than this belongs to the conversation, which the model already sees */
const EARLIER_MS = 20 * 60_000;

function load(): Company {
  const blank = createCompany();
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...blank, ...(JSON.parse(raw) as Partial<Company>) } : blank;
  } catch {
    return blank;
  }
}
const c = load();

function keep(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* private mode: lives in memory only */
  }
}

/** The person's message. Returns true when it was a goodbye. */
export function companyHears(text: string): boolean {
  heard(c, momentOf(text), toneOf(text), Date.now());
  keep();
  return c.leftAt > 0;
}

/** A tap, a key, or the app opened again. */
export function companyTouched(): void {
  if (back(c, Date.now())) keep();
}

/** Tomi said something nobody asked for. */
export function companySpoke(): void {
  spokeFirst(c, Date.now());
  keep();
}

export const welcome = (): boolean => mayOpen(c, Date.now());
export const gentleNow = (): boolean => gentle(c, Date.now());
export const restingValence = (): number => restValence(c, Date.now());

/** What is left of an earlier mood, for the model; undefined when nothing is. */
export function moodForModel(): { cause: string; strength: number; ago_min: number } | undefined {
  const now = Date.now();
  const strength = moodNow(c.mood, now);
  if (!c.mood || strength < COMPANY.mood.min || now - c.mood.at < EARLIER_MS) return undefined;
  return {
    cause: c.mood.cause,
    strength: Math.round(strength * 100) / 100,
    ago_min: Math.min(2880, Math.round((now - c.mood.at) / 60_000)),
  };
}
