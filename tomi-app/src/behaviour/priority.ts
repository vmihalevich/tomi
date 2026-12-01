/**
 * Who gets to decide what the face is doing.
 *
 * Six things wanted control of one variable — the model's reply, a reaction to the user, a
 * game, auto-sleep, idle micro-expressions, and the neutral drift — and all six wrote to it
 * directly. Whichever ran last won, so the bot could nod off in the middle of an emotion
 * the model was holding, and a tap that woke it could be overwritten by a drift half a
 * second later. Nothing was wrong in any single place, which is exactly why it never got
 * fixed.
 *
 * Now there is one writer and an explicit ranking. The overlay layer added later obeys the
 * same numbers through its own channel (overlay-channel.ts) rather than inventing a second
 * ladder — which is why the ranking lives in a file of its own instead of inside the module
 * that happens to arbitrate the emotion.
 */
export const PRIORITY = {
  ai: 100,
  reaction: 80,
  scene: 60,
  sleep: 40,
  spontaneous: 30,
  idle: 20,
  drift: 10,
} as const;

/**
 * An open-ended hold still yields eventually.
 *
 * The protocol lets the model hold an emotion "until the next command" (sec 0). Taken
 * literally that would mean a bot told to look happy can never fall asleep again, so an
 * indefinite claim only outranks others for a couple of minutes.
 */
export const OPEN_ENDED_MS = 120_000;
