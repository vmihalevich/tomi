/**
 * The restraint that governs speaking first, as data; `proactive.ts` reads every value here.
 *
 * Every one of them exists to stop the app talking to itself. Unprompted lines are always
 * local phrases from `i18n`, never a model call — see the note at the top of proactive.ts —
 * but even free lines become noise, so: not before the person has been idle a while, not
 * more than a few times a day, not twice in the same hour, and never at night.
 */
export const PROACTIVE = {
  /** never twice inside this window */
  minGapMs: 45 * 60_000,
  maxPerDay: 3,
  /** how long the person has to have been away from the app before it opens its mouth */
  idleBeforeMs: 12 * 60_000,
  /** local hours it may speak at all: nobody wants to be addressed by their phone at 3 am */
  activeHours: { from: 9, to: 23 },
  /** away longer than this and the line becomes "you're back" instead of "still here?" */
  backAfterHours: 6,
  /** from this hour the idle line becomes the evening one */
  eveningFromHour: 21,
  /**
   * How long after the app opens the one opening line fires.
   *
   * On the app-open timer and not on the idle one: a greeting twelve minutes in is not a
   * greeting, and "you asked me to remind you" has to land while the person is still
   * deciding what to do.
   */
  openingDelayMs: 25_000,
  /** the morning greeting's window; outside it the daily hello is simply skipped */
  morningHours: { from: 5, to: 12 },
} as const;
