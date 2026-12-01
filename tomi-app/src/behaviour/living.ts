import { S } from '@/settings/store';
import { sceneSignals } from '@/scenes/signals';
import {
  activity, pickActivity, startActivity, stopActivity, type Activity,
} from '@/scenes/activities';
import { stillGaze } from './gaze';

/**
 * Tomi finding something to do, and knowing when to stop.
 *
 * Both halves of this already existed and neither was joined to the other. `scenes/`
 * contains four activities that end by themselves and publish that they have
 * (`scenes/activities.ts`), and `behaviour/` contains an arbiter with cooldowns, a weighted
 * draw, fatigue and starvation weights, a global gap and a settings gate
 * (`behaviour/autonomous.ts`). What was missing was one small module saying *when* — and,
 * more importantly, when to give the screen back.
 *
 * So this is a scheduler and nothing else. It does not choose which activity (that is
 * `pickActivity`, where T5 put it, and where the hour and the sky are already read), it does
 * not time the ending (the scene ends itself and `scenes/autoreturn.ts` hands the screen
 * back twenty seconds later), and it is not a second behaviour layer — the decision to start
 * one arrives through `autonomous.ts`'s `fire()`, on the same rung, behind the same gate, and
 * *after* the `activeChoreo()` early return. That ordering is the guarantee against
 * re-creating the defect where one looping act froze the whole layer permanently.
 *
 * ## The two things it must add, and why they are not timers
 *
 * 1. **Giving up on a stuck activity.** `Scene.hold()` returning true forever is one bug
 *    away, and `autoreturn` honours `hold` unconditionally. A wedged activity would switch
 *    off auto-sleep, the idle expressions, proactive speech and the neutral drift in one go —
 *    all five are gated on `app.scene === 'face'`. The cut-off is a multiple of the scene's
 *    own advertised length rather than a constant, which is what `Activity.runsMs` is
 *    documented for.
 * 2. **Yielding to the sleep timer.** While an activity is on screen the bot *cannot* fall
 *    asleep, for the same `app.scene === 'face'` reason. Correct while it is working, wrong
 *    the moment it has finished: a bot that started drawing on minute five of a fifteen
 *    minute timer would come back from the drawing owing itself the sleep it skipped. So an
 *    activity that is no longer holding its screen hands it straight back when the clock is
 *    already due, and the twenty-second look-at-the-result window is kept for the case where
 *    it is not.
 */

/** how far past its own advertised length an activity may run before it is given up on */
const STUCK_MULTIPLE = 3;

let startedAt = 0;
let runsMs = 0;
/** how many activities this session has started by itself — for the debug readout */
let started = 0;
let lastGaveUp = '';

/** True while the activity on screen is one Tomi started for itself. */
const mine = (): boolean => sceneSignals.by === 'self' && sceneSignals.activity !== null;

/** the last one that actually ran, so it cannot be the next one too */
let lastRan = '';

/**
 * Which activity, drawn — and never the same one twice running.
 *
 * `pickActivity` suppresses its last two at ×0.18 rather than forbidding them, which is the
 * right shape for a *preference* and is T5's deliberate call: something that visibly never
 * repeats is as mechanical as something that always does. It cannot promise adjacency,
 * though, and one thing a person does notice is Tomi putting the same record on twice in a
 * row. So: up to three draws, discarding an immediate repeat.
 *
 * A re-draw rather than a fourth suppression table, and the difference matters — the
 * weighting for everything else is untouched, and a discarded draw has no side effect
 * (`pickActivity` records nothing; `startActivity` does).
 */
function draw(): Activity {
  let a = pickActivity();
  for (let i = 0; i < 2 && a.id === lastRan; i++) a = pickActivity();
  return a;
}

/**
 * Begin something.
 *
 * Called from `autonomous.ts`'s `fire()` and nowhere else, so a rule saying "this is a good
 * moment to be doing something" and the layer that knows *what* stay separate.
 *
 * Returns false without side effects when it declines, which is what lets the caller not
 * spend the rule's cooldown on a decision that did not happen.
 */
export function startSelfActivity(sleepIsDue: boolean): boolean {
  if (!S.selfActivity) return false;
  /*
   * Not when it is already bedtime.
   *
   * The arbiter runs before the sleep rung in the same tick, so without this a rule firing on
   * the very tick the clock came due would open a screen, and the sleep branch — gated on
   * `app.scene === 'face'` — would then find the screen taken. `tickLiving` below would hand
   * it straight back on the next pass, which is correct and looks like a flicker. Declining is
   * the same decision made half a second earlier.
   */
  if (sleepIsDue) return false;
  /*
   * Never on a screen the person opened.
   *
   * `sceneSignals.id !== 'face'` covers every case at once — their countdown, a game they
   * are in the middle of, a widget they left up, and an activity of ours that is already
   * running. "Picking up the person's tools" is the phrase in `scenes/activities.ts`'s own
   * header and it is the right instinct: a screen somebody asked for is theirs.
   */
  if (sceneSignals.id !== 'face') return false;

  const a = draw();
  if (!startActivity(a.id)) return false;

  startedAt = performance.now();
  runsMs = a.runsMs;
  lastRan = a.id;
  started++;
  // turn to it, rather than carrying the last cursor position into the drawing
  stillGaze();
  return true;
}

/**
 * Supervise whatever is running.
 *
 * Runs before the rule layer's own gate rather than after it, and on purpose: the two things
 * it does are both about *ending* something, and an activity left running when the user
 * switches idle behaviour off has to be released rather than stranded.
 *
 * `sleepIsDue` is passed in rather than recomputed, because the auto-sleep draw belongs to
 * `behaviour/index.ts` and a second copy of that clock is exactly the class of bug this
 * whole wave is about.
 */
export function tickLiving(now: number, sleepIsDue: boolean): void {
  if (!mine()) {
    startedAt = 0;
    return;
  }
  // reached only after a hot reload, or if somebody starts one from the console: adopt the
  // scene's own advertised length rather than inventing a deadline
  if (!startedAt) {
    startedAt = now;
    runsMs = activity(sceneSignals.activity ?? '')?.runsMs ?? 60_000;
  }

  /*
   * The sleep clock has come due, so end this as soon as it is decently possible.
   *
   * `busy` is the whole test, and it is the right one: it is `Scene.hold()` — "mid-something
   * the person would not want interrupted" — published by the scene layer's own clock even
   * while nothing is being drawn. A drawing still being drawn holds, and gets to finish;
   * cutting it off half-drawn to go to sleep would be worse than sleeping a minute late. A
   * finished one does not hold, and neither does the window, which is ambient and never
   * reports `done` at all — so both end here rather than waiting out a look-at-the-result
   * window that has nothing left to wait for.
   *
   * Deliberately *not* `progress`: −1 means "this scene has no arc", but it is also the value
   * for the first frames of every scene and after any pause in drawing, which would make a
   * fresh drawing look arc-less. Stale progress means unknown, not stalled.
   */
  if (sleepIsDue && !sceneSignals.busy) {
    stopActivity();
    return;
  }

  if (!sceneSignals.done && now - startedAt > STUCK_MULTIPLE * runsMs) {
    lastGaveUp = sceneSignals.activity ?? '';
    stopActivity();
  }
}

/** What the scheduler is doing. For the debug CLI and the harness. */
export function livingState(): {
  activity: string | null;
  forMs: number;
  runsMs: number;
  done: boolean;
  busy: boolean;
  started: number;
  lastGaveUp: string;
} {
  return {
    activity: mine() ? sceneSignals.activity : null,
    forMs: startedAt ? performance.now() - startedAt : 0,
    runsMs,
    done: sceneSignals.done,
    busy: sceneSignals.busy,
    started,
    lastGaveUp,
  };
}
