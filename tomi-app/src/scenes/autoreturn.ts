import { app } from '@/app/state';
import { currentScene, type SceneKind } from './registry';
import { setSceneBusy, tickSceneSignals, type SceneOpener } from './signals';

/**
 * Giving the face its screen back.
 *
 * One scene opened and never closed used to switch off, for the rest of the session:
 * auto-sleep, the idle micro-expressions, proactive speech, the neutral drift and the
 * sleeping frame-rate cap — all five are gated on `app.scene === 'face'` in
 * `behaviour/index.ts`, and nothing in the app ever put it back. Ask the bot for the
 * fireplace once and it never sleeps again.
 *
 * Two projects proposed fixes for this and the audit's warning about them is the reason this
 * file exists: a 180-second timeout with an exception for games, *and* a `showScene('face')`
 * when tic-tac-toe auto-resets. Landing both would return a finished game twice and would
 * return a paused one in spite of the exception written to stop exactly that. So there is
 * one mechanism, here, and it is the only thing in the app that returns the content zone to
 * the face on its own.
 *
 * What it is not: a timeout on the scene. It is a timeout on *the person*. A scene you are
 * still touching never closes, and a scene that is mid-something says so through
 * `Scene.hold()` and is left alone for as long as that stays true — a five-minute countdown
 * has to survive four minutes of you not touching it, or it is not a countdown.
 */

/** how long after the last input an untouched scene hands the screen back */
const WINDOW_MS = {
  /** something you glance at — a clock, the weather */
  widget: 4 * 60_000,
  /** something you set going and watch */
  app: 5 * 60_000,
  game: 5 * 60_000,
  /**
   * A screensaver, and treated like one: long, because "leave the aquarium on" is a real
   * thing to want, but not forever, because the bot behind it is asleep-less until it ends.
   */
  screen: 15 * 60_000,
  /**
   * Opened by the model rather than by the person.
   *
   * The shortest window of the five: nobody asked for this screen, so nobody is waiting for
   * it. Reached only when `showScene` is told who opened it — see the note on that function.
   */
  model: 90_000,
  /**
   * Started by the bot itself while nobody was talking to it.
   *
   * Twenty seconds, and that is not a typo. A self-started activity holds its own screen
   * through `Scene.hold()` for as long as it is actually doing something, so this window
   * only ever begins to run once the drawing is finished and the scene has nothing left to
   * show. Twenty seconds of admiring a finished drawing and the face gets its screen back —
   * anything longer and Tomi is sitting in front of a finished picture instead of living.
   *
   * A tap resets it like any other input, so a person who wants to keep looking keeps it.
   */
  self: 20_000,
};

let lastInput = performance.now();
let openedBy: SceneOpener = 'user';
/**
 * The last moment the scene said it was mid-something.
 *
 * The window has to run from here as well as from the last input, and the harness is what
 * found out why: a self-started activity holds its screen for as long as it is working, so
 * by the time a forty-second thought finished, twenty seconds of "no input" had long since
 * elapsed and the very next tick sent it home — no pause to look at the result at all,
 * which is the whole point of the short window.
 *
 * The same reasoning applies to every kind, and the fix is one comparison: a scene gets its
 * full window measured from whichever came later, the person's last input or the scene's own
 * last claim on the screen. So a countdown that rings after ten minutes of silence still
 * gets its four minutes on screen instead of vanishing on the tick after the bell.
 */
let lastHeldAt = -Infinity;

/** Any sign of the person, anywhere — typing in the chat counts as being present. */
function noteInput(): void {
  lastInput = performance.now();
}

addEventListener('pointerdown', noteInput, { passive: true });
addEventListener('keydown', noteInput, { passive: true });

/** Injected by `scenes/index.ts`, which owns `showScene` — keeps this module a leaf. */
let goHome: (() => void) | null = null;
export function bindSceneHome(fn: () => void): void {
  goHome = fn;
}

export function noteSceneOpener(by: SceneOpener): void {
  openedBy = by;
  lastInput = performance.now();
  // a new scene inherits neither the previous one's opener nor its hold
  lastHeldAt = -Infinity;
}

/**
 * The window this screen gets, which is a fact about who opened it before it is a fact about
 * what it is.
 *
 * Written once instead of at the two call sites: they disagreed the moment a third opener
 * arrived, and one of them is the number the debug CLI prints — a readout that quietly lies
 * about the timeout is worse than no readout.
 */
const windowFor = (kind: SceneKind): number =>
  openedBy === 'user' ? WINDOW_MS[kind] : WINDOW_MS[openedBy];

/** When the clock started: the later of the person's last input and the scene's last hold. */
const idleSince = (): number => Math.max(lastInput, lastHeldAt);

// ---- the clock --------------------------------------------------------------------------

/**
 * One second, and only while a scene is up.
 *
 * `setInterval` rather than a hook in the render loop on purpose: the loop draws frames, and
 * the scene layer having its own second-resolution clock means the timings here do not
 * silently change with the FPS cap or stop existing in a hidden tab's throttled rAF.
 */
let clock: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  const now = performance.now();
  tickSceneSignals(now);

  const sc = currentScene();
  if (!sc) {
    stopSceneClock();
    return;
  }

  // publish what the scene says about itself, so the behaviour layer sees it even while the
  // scene is not being drawn (a hidden tab, a reply covering the content zone)
  const holding = sc.hold?.() ?? false;
  setSceneBusy(holding);

  if (holding) {
    lastHeldAt = now;
    return;
  }
  // a reply on screen has taken the content zone anyway; swapping the scene under it would
  // be invisible now and surprising the moment the text is dismissed
  if (app.chatActive || app.busy || app.onboarding) return;

  if (now - idleSince() > windowFor(sc.kind)) goHome?.();
}

export function startSceneClock(): void {
  if (clock !== null) return;
  clock = setInterval(tick, 1000);
}

export function stopSceneClock(): void {
  if (clock === null) return;
  clearInterval(clock);
  clock = null;
}
