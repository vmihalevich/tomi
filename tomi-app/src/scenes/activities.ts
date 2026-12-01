import { sceneSignals } from './signals';

/**
 * The things Tomi may start doing on its own.
 *
 * The owner's brief was that when nobody is talking to it the bot should start doing
 * something by itself — thinking about something, drawing, listening to music (animation
 * only), yawning now and then, and eventually falling asleep. The state machine that decides
 * *when* belongs to the idle layer in `behaviour/`; this file is the other half of that
 * contract, and it exists so the idle layer does not have to hold a list of scene ids and a
 * set of assumptions about each one.
 *
 * What an activity is, and what it is not: an activity is a scene Tomi enters *for itself*.
 * It has a beginning, an end it reaches without help, and no controls the person is expected
 * to operate. Everything else in the registry is an instrument — a countdown, a game, a
 * clock — and starting one of those unprompted would be picking up the person's tools.
 *
 * The contract, in three lines:
 *
 *     start(pick())          // begin one; false if it declines
 *     sceneSignals.done      // it reached its own end
 *     stop()                 // put the face back
 *
 * and the two things worth knowing:
 *
 * - Nothing here calls the model, plays audio, or writes to the face outside the arbiter.
 *   Every activity claims at `PRIORITY.scene` through `scenes/face-link.ts` like any other
 *   scene, so a reaction to the person or a reply from the model still outranks it, and the
 *   claim is handed back the moment the scene exits.
 * - An activity started this way is opened `by: 'self'`, which gives it the twenty-second
 *   auto-return window in `scenes/autoreturn.ts`. That window only begins once the scene
 *   stops holding its screen, so the mechanism is: the activity runs as long as it needs,
 *   then finishes, then twenty seconds later Tomi is back on the face without the idle layer
 *   having to schedule anything. Calling `stop()` is still allowed and is immediate.
 */

export interface Activity {
  /** scene id — the same string `showScene` takes */
  id: string;
  /** what it is, for a log line and for the handoff */
  what: string;
  /**
   * Roughly how long it runs before it finishes by itself, in ms.
   *
   * Advisory: the scene decides, and `sceneSignals.done` is the fact. It is here so the idle
   * layer can pick a short activity when it expects to be interrupted soon, and so a stuck
   * activity can be given up on at some multiple of its own length rather than at a constant.
   */
  runsMs: number;
  /** how strongly this one should come up when nothing argues either way */
  weight: number;
  /**
   * True for the ones that mean something at a particular time of day.
   *
   * `window` at dawn is a different scene from `window` at midnight and is worth more then;
   * the idle layer knows the hour and this flag says which activities care.
   */
  timely?: boolean;
}

/**
 * The four, in the order they were asked for.
 *
 * `window` is the fourth because "look out of the window" is the most plausible thing for a
 * device on a desk to do with a spare minute, and it is the only one whose content changes
 * with the actual day — which makes it the one that stays interesting after a week.
 */
const ACTIVITIES: readonly Activity[] = [
  { id: 'sketch', what: 'draws a picture, stroke by stroke', runsMs: 70_000, weight: 1 },
  { id: 'ponder', what: 'thinks something through', runsMs: 45_000, weight: 1 },
  { id: 'vinyl', what: 'listens to a record — animation only, nothing plays', runsMs: 104_000, weight: 0.8 },
  { id: 'window', what: 'looks out of the window at the real sky', runsMs: 90_000, weight: 0.9, timely: true },
];

export const ACTIVITY_IDS: readonly string[] = ACTIVITIES.map((a) => a.id);

const isActivity = (id: string): boolean => ACTIVITY_IDS.includes(id);

export const activity = (id: string): Activity | undefined =>
  ACTIVITIES.find((a) => a.id === id);

/**
 * Injected by `scenes/index.ts`, which owns `showScene`.
 *
 * The same hook pattern the rest of this folder uses, and for the same reason: `showScene`
 * lives in the module that registers every scene, so importing it here would put this file
 * inside the cycle that `registry.ts`'s header warns about.
 */
type Opener = (id: string, by: 'self') => boolean;
let open: Opener | null = null;
export function bindActivityOpener(fn: Opener): void {
  open = fn;
}

let goHome: (() => void) | null = null;
export function bindActivityHome(fn: () => void): void {
  goHome = fn;
}

/** The last few, so the same activity does not come round twice running. */
const recent: string[] = [];
const RECENT_KEEP = 2;

/**
 * Which one to do next.
 *
 * A weighted draw with the last two suppressed rather than forbidden — the same shape
 * `behaviour/expressions.ts` uses for faces, and for the same reason: a bot that visibly
 * never repeats itself is as mechanical as one that always does. `hour` biases the timely
 * ones toward the parts of the day when they are worth something.
 */
export function pickActivity(hour = new Date().getHours()): Activity {
  /*
   * When a window is worth looking out of.
   *
   * `sceneSignals.goldenHour` first, because it is the real answer: it comes off the sun
   * times computed for the actual place, so it is right in December in Vilnius and right in
   * June in Lisbon, where a fixed hour range is wrong in both. The clock is the fallback for
   * the case the whole sky block is null — no location, no reading — and there it is a guess
   * rather than a fact, so it is weighted more gently.
   */
  const edge = sceneSignals.goldenHour
    || (sceneSignals.sunMinutes === null && ((hour >= 5 && hour <= 9) || (hour >= 17 && hour <= 21)));
  let total = 0;
  const weights = ACTIVITIES.map((a) => {
    let w = a.weight;
    if (a.timely) w *= edge ? (sceneSignals.goldenHour ? 2.6 : 1.8) : 0.7;
    // and a sky doing something is worth a look whatever the hour
    if (a.timely && sceneSignals.weather !== null && sceneSignals.weatherChangedAt > 0) {
      const since = performance.now() - sceneSignals.weatherChangedAt;
      if (since < 20 * 60_000) w *= 1.7;
    }
    if (a.id === 'vinyl' && (hour >= 22 || hour <= 4)) w *= 1.6;
    if (recent.includes(a.id)) w *= 0.18;
    total += w;
    return w;
  });
  let r = Math.random() * total;
  for (let i = 0; i < ACTIVITIES.length; i++) {
    r -= weights[i];
    if (r <= 0) return ACTIVITIES[i];
  }
  return ACTIVITIES[0];
}

/**
 * Begin an activity.
 *
 * Returns false when the id is not one — the caller has asked for an instrument, and the
 * answer to that is no rather than a silent scene change — and when the scene layer refuses
 * the id at all. It does *not* check whether now is a good moment: that judgement is the
 * idle layer's whole job and duplicating it here would give the app two of them.
 */
export function startActivity(id: string): boolean {
  if (!isActivity(id) || !open) return false;
  if (!open(id, 'self')) return false;
  recent.push(id);
  if (recent.length > RECENT_KEEP) recent.shift();
  return true;
}

/** Put the face back. Safe to call when no activity is running. */
export function stopActivity(): void {
  if (sceneSignals.activity === null) return;
  goHome?.();
}
