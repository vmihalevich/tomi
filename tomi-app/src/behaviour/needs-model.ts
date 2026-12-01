/**
 * Tomi's three needs, the tamagotchi half of its life: pure numbers, no DOM, no clock.
 *
 * Each need is 0..1 (1 = satisfied). They drift down with time and come back with care:
 * `energy` with sleep, `social` with being talked to or touched, `fun` with games and
 * activities. A low need never blocks anything and never nags in words — it only shows on the
 * face and nudges the clock (a tired Tomi falls asleep sooner). Time with the app closed counts,
 * capped, so coming back after a day finds a Tomi that missed you rather than one in crisis.
 */

export interface Needs {
  energy: number;
  social: number;
  fun: number;
}

export type Need = keyof Needs;

const HOUR = 3_600_000;

export const NEEDS = {
  /** per hour awake / asleep; a full day awake takes energy from full to about a third */
  energyDrainPerH: 0.04,
  energySleepPerH: 0.25,
  /** alone for ~6 h from full reaches "lonely" */
  socialDrainPerH: 0.11,
  funDrainPerH: 0.08,
  /** what one act of care is worth */
  socialPerTurn: 0.08,
  socialPerTouch: 0.02,
  /** per minute of an activity on screen */
  funPerActivityMin: 0.03,
  /** offline time is counted up to this, so a week away is not seven times a day away */
  offlineCapMs: 18 * HOUR,
  /** below this a need shows on the face */
  low: 0.3,
  /** at most one need beat per this long */
  beatGapMs: [3 * 60_000, 7 * 60_000] as const,
} as const;

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

export const fullNeeds = (): Needs => ({ energy: 1, social: 0.8, fun: 0.8 });

/** Drift over `ms`. Asleep restores energy instead of draining it; company slows loneliness. */
export function drift(n: Needs, ms: number, o: { asleep: boolean; company: boolean }): Needs {
  const h = Math.max(0, ms) / HOUR;
  return {
    energy: clamp01(n.energy + (o.asleep ? NEEDS.energySleepPerH : -NEEDS.energyDrainPerH) * h),
    social: clamp01(n.social - (o.company ? 0 : NEEDS.socialDrainPerH) * h),
    // sleep does not get bored
    fun: clamp01(n.fun - (o.asleep ? 0 : NEEDS.funDrainPerH) * h),
  };
}

export function care(n: Needs, need: Need, amount: number): Needs {
  return { ...n, [need]: clamp01(n[need] + amount) };
}

/** The need that most wants attention, or null when all are fine. Ties go to energy first. */
export function lowest(n: Needs): Need | null {
  const order: Need[] = ['energy', 'social', 'fun'];
  let best: Need | null = null;
  for (const k of order) if (n[k] < NEEDS.low && (best === null || n[k] < n[best])) best = k;
  return best;
}

/** How much sooner a tired Tomi nods off: 1 at full energy, 0.45 when exhausted. */
export const sleepFactor = (n: Needs): number => (n.energy >= 0.5 ? 1 : 0.45 + 1.1 * n.energy);

export function sanitize(raw: unknown): Needs {
  const d = fullNeeds();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : dflt);
  return { energy: num(r.energy, d.energy), social: num(r.social, d.social), fun: num(r.fun, d.fun) };
}
