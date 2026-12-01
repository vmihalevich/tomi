/**
 * The idle layer's numbers, as data: `behaviour/index.ts` and `behaviour/gaze.ts` read every
 * value from here rather than holding literals of their own.
 *
 * Everything here is JSON-serialisable: numbers and plain objects. No functions, no
 * `Math.random`, no imports. `*Ms` is milliseconds, `*W` is a probability weight 0..1, and an
 * hour is a local 0..23. `as const` throughout, so a wrong key is a type error at the point
 * of use rather than an `undefined` in a draw path.
 */

/**
 * Auto-sleep.
 *
 * Twelve to twenty-five minutes of nothing by day, drawn afresh on **every waking** rather
 * than once a session: a constant would make this a screensaver, and one draw per session
 * would let a single unlucky roll govern a five-hour sitting. The floor sits above the first
 * initiative and act windows, so a quiet afternoon shows some life before it shows sleep.
 *
 * Night is the same draw scaled by `nightFactor` (about 5–10 minutes) — a derivative rather
 * than a second pair of constants, so changing the band moves the night with it.
 *
 * `S.sleepDelay`, in minutes, overrides the draw entirely; `S.autoSleep` switches the whole
 * thing off. Neither is in here, because both are user settings rather than model numbers.
 */
export const SLEEP = {
  /** the day band: `dayMinMs` … `dayMinMs + daySpanMs` */
  dayMinMs: 720_000,
  daySpanMs: 780_000,
  /** what is left of the day's patience after dark */
  nightFactor: 0.4,
  /** night wraps midnight: from `nightFrom` on, or before `nightTo` */
  nightFrom: 22,
  nightTo: 6,
} as const;

/**
 * The idle rotation and the neutral drift.
 *
 * Two schedules, and they are different kinds of thing. The **idle look-in** is a whole
 * expression drawn from the pool and held for a few seconds; the **drift** is one neutral
 * replacing another, the smallest sign of life there is and the first thing any other claim
 * should be able to interrupt.
 */
export const IDLE = {
  /** how long after boot each of the two first becomes possible */
  firstMs: 50_000,
  driftFirstMs: 20_000,
  /** how long an idle expression is held, and when a non-transient one is handed back */
  holdMs: 3400,
  revertMs: 3200,
  /** the gap to the next look-in: `minMs` … `minMs + jitterMs` */
  minMs: 90_000,
  jitterMs: 120_000,
  driftMinMs: 15_000,
  driftJitterMs: 15_000,
} as const;

/**
 * How likely an idle look-in asks for the *tired* corner of the pool, by the hour.
 *
 * People yawn in the morning, in the after-lunch dip and late at night rather than uniformly
 * through the day. The clock says so by biasing a tag request — never by naming an emotion,
 * which is what lets the whole tired corner of a growing catalogue be reached without a line
 * of code per face.
 */
export const SLEEPY = {
  /** the small hours and late evening: before `earlyBefore`, or from `lateFrom` on */
  earlyBefore: 8,
  lateFrom: 22,
  earlyLateW: 0.45,
  /** the after-lunch dip */
  lunchFrom: 13,
  lunchTo: 15,
  lunchW: 0.22,
  /** the rest of the day */
  otherW: 0.06,
} as const;

/**
 * Noticing that somebody came back.
 *
 * Under a minute away is tab switching and reacting to it would be noise. Being greeted after
 * an hour is most of what makes something feel like it was waiting for you — and after a long
 * absence at either end of the day the greeting is a yawn rather than a grin.
 */
export const PRESENCE = {
  /** the shortest absence worth noticing */
  awayMs: 60_000,
  /** an absence this long, at these hours, is greeted sleepily */
  yawnAfterHours: 3,
  yawnBefore: 10,
  yawnFrom: 22,
  /** how long the greeting is held */
  greetHoldMs: 2500,
} as const;

/**
 * Where the eyes look when nothing has claimed them, and how the plain macro-saccade is
 * scheduled — the numbers `behaviour/gaze.ts` reads rather than holds as its own literals.
 *
 * Not included: the self-directed `wander` glance's amplitude and interval, which stay in
 * `gaze.ts`. They are deliberately smaller and distinct — a glance off to a side reads
 * differently from either a cursor or a macro-saccade.
 */
export const GAZE = {
  /** the full pointer-follow / saccade range, before the run-time amplitude multiplier */
  xMax: 11,
  yMax: 6,
  /** next plain macro-saccade: `sacMinMs` … `sacMinMs + sacJitterMs` after the one before it */
  sacMinMs: 1500,
  sacJitterMs: 2200,
  /** how long after the last real pointermove the cursor still leads the eyes */
  pointerFreshMs: 4000,
  /** how far ahead the saccade schedule is pushed while pointer-follow or wander owns the gaze */
  sacDeferMs: 1600,
} as const;
