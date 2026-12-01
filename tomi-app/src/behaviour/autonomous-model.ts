/**
 * The ceiling on one autonomous act, however many laps that turns out to be.
 *
 * There is history in this number. Acts used to carry `loop: true`, and one looping act
 * froze the autonomous layer permanently — five rules fired in nine simulated hours and then
 * nothing at all, because the act never ended and nothing else could claim the face. `laps`
 * replaced `loop` for that reason, and this is the belt that holds even if a lap count is
 * wrong: whatever the data says, the face comes back inside 75 seconds.
 */
export const ACT_MAX_MS = 75_000;

/**
 * Restraint for the local layer: the face is the point, and everything here is something
 * nobody asked for. `autonomous.ts` reads every value.
 */
export const QUIET = {
  /**
   * Whether the layer lays the real sky (rain, snow) over the face on its own. Off: weather
   * appears when the model or the person asks for it, not as permanent scenery.
   */
  ambientWeather: false,
  /** gap after a reaction to the person (`spontaneous`) — short, so it still reads as one */
  reactGapMs: 12_000,
  /** gap after an idle look-in: `idleGapMs` … `idleGapMs + idleJitterMs` */
  idleGapMs: 60_000,
  idleJitterMs: 60_000,
  /** a rule that won the draw but could not fire waits this long before it may try again */
  retryMs: 60_000,
  /**
   * The liveliest face an idle look-in may pull, on the expression pool's 0..1 arousal axis.
   * A reaction to the person is not capped; filling a silence with a shriek is the problem.
   */
  idleArousalMax: 0.5,
  /** a local prop: one in `propOdds` offers, never two inside `propGapMs` */
  propOdds: 0.1,
  propGapMs: 15 * 60_000,
  /** a local act: never two inside `actGapMs`, and only a calm one about the face */
  actGapMs: 12 * 60_000,
  actArousalMax: 0.55,
} as const;
