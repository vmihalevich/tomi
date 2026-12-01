import { S } from '@/settings/store';
import { app } from '@/app/state';
import { gz, getEmotion, timing, NEUTRALS } from '@/face/state';
import { signals, typingNow, publishPointerIdle } from './signals';
import { activeChoreo } from './choreo';
import { GAZE } from './model';

/**
 * Where the eyes are looking when nothing has claimed them — including at the mouse cursor.
 *
 * ## One writer, and which spring it writes
 *
 * There were three writers of `gz` and they fought: `core/loop.ts` threw a random saccade
 * every 1.5–3.7 s, `reactions.ts` followed the pointer at 20 Hz, and a third `setInterval`
 * in the same file glanced off to a side every six seconds. Nothing pushed the saccade's
 * schedule, so following the cursor lasted at most a second and a half before the eyes were
 * yanked to a random point and the next `pointermove` snapped them back. The feature the
 * owner asked for did not work, and no single one of the three was wrong.
 *
 * So: this module is the only writer of `gz` in the application, and `timing.nextSac` is
 * written here and nowhere else. That is what fixes the fight — not a second stopwatch.
 *
 * **It writes `gz` and never `GB`, and that is load-bearing.** `FaceView.lookUp` and
 * `lookX` are derived from `GB` alone (`face/overlay-state.ts`), and they are what gates the
 * thought bubble, the idea bulb, the `?` sweep and two draw modulators. A cursor crawling
 * across the screen written into `GB` would make those stop and resume at random — which is the exact bug the comment on `lookUp` warns about, resurrected by the
 * very mechanism it names. Nothing anywhere gates on `gazeUp`, which is what `gz` moves, so
 * the blast radius of writing here is zero gates.
 *
 * ## Not a rung on PRIORITY
 *
 * A gaze is not a claim on the face: `gz` is additive with whatever `GB` the emotion asked
 * for and can never cancel an emotion. `PRIORITY` arbitrates the emotion and the overlay
 * set; a third quantity is arbitrated inside its own owner, which is already how
 * `face/gesture.ts` works. The ladder here is four modes and it lives in this file.
 *
 * ## The four modes
 *
 *   pointer   a real `pointermove` in the last few seconds, and nobody is talking to Tomi
 *   wander    a self-directed glance off to a side — the face is idle and neutral
 *   saccade   the plain macro-saccade that keeps any awake face from looking switched off
 *   still     asleep. Writes nothing at all, rather than writing zeros
 *
 * `still` writing *nothing* is what lets `face/state.ts`'s hard stop (it zeroes `gz` on
 * SLEEPING/SNOOZY) stand without the two of them arguing every frame.
 *
 * ## Working with and without the loop's saccade block
 *
 * `core/loop.ts` still contains the saccade block this module replaces; it belongs to
 * another agent's file and is deleted as a separate step. That is safe in both directions
 * because `tickBehaviour` runs *before* the block in the same frame and every mode except
 * `still` leaves `timing.nextSac` in the future — so the loop's copy never fires, and
 * removing it changes nothing. `still` is the one mode that leaves the schedule alone, and
 * the loop's block is gated on the same two sleeping emotions, so it does not fire there
 * either.
 *
 * ## Cost
 *
 * The `pointermove` handler stores two numbers and a stamp and returns; nothing is computed
 * in it. `tickGaze` reads them once per behaviour tick, which is cheaper than the 50 ms
 * throttle it replaces and removes an arbitrary constant. In a hidden tab none of this runs
 * at all — `core/loop.ts` returns before `tickBehaviour` on `document.hidden` — which is
 * worth knowing before anybody goes looking for why the eyes stopped.
 */

type GazeMode = 'pointer' | 'wander' | 'saccade' | 'still';

// The pointer/saccade range, the pointer-freshness window and the saccade-defer gap all live
// in `behaviour/model.ts` now (`GAZE`), read here rather than held as literals — see that
// module's doc comment for why a scrape can never repair itself once these are runtime-scaled
// (`GAZE.xMax * amp`) instead of the bare constant an old scrape looked for.

let px = 0;
let py = 0;
let pointerAt = -Infinity;
let mode: GazeMode = 'saccade';
let nextWander = 0;

const clamp = (v: number, lim: number): number => (v < -lim ? -lim : v > lim ? lim : v);

/**
 * A pointer moved. Exported so the listener is not the only way in — the harness drives it.
 *
 * `kind` is `PointerEvent.pointerType`. Touch is ignored for *hovering*: a finger that has
 * left the glass is not looking anywhere, and honouring it left the eyes nailed to wherever
 * the drag ended. A tap is already answered properly, through `noteActivity`.
 */
function notePointer(x: number, y: number, kind: string): void {
  if (kind === 'touch') return;
  px = x;
  py = y;
  pointerAt = performance.now();
}

/** The pointer is no longer over the window, so it is no longer worth watching. */
function dropPointer(): void {
  pointerAt = -Infinity;
}

/** ms since the pointer last moved; `Infinity` before it ever has. */
export const pointerMs = (): number =>
  pointerAt === -Infinity ? Infinity : performance.now() - pointerAt;

/** Which mode is driving the eyes. For the debug CLI and the harness. */
export const gazeMode = (): GazeMode => mode;

/**
 * Centre the eyes and forget the pointer.
 *
 * For the moment Tomi turns to something of its own: carrying the last cursor position into
 * a self-started activity would have it start its drawing while still glancing at the mouse.
 */
export function stillGaze(): void {
  dropPointer();
  gz.x.t = 0;
  gz.y.t = 0;
}

/**
 * Is the pointer allowed to lead right now?
 *
 * The condition is written in the vocabulary of `behaviour/signals.ts` on purpose, so it can
 * be argued with in one place. `typing` is the addition that answers "the gaze must switch
 * off the instant the conversation resumes": it is read live rather than off the 480 ms
 * signals refresh, so the first keystroke takes the eyes back rather than the third.
 *
 * `quietMs` is deliberately *not* in here. A conversation that trailed off five minutes ago
 * is idleness, and the eyes are free.
 */
function following(): boolean {
  if (!S.pointerGaze || !S.idleEmotes) return false;
  if (app.chatActive || app.busy || app.speaking || app.voiceMode || app.onboarding) return false;
  if (app.scene !== 'face') return false;
  if (typingNow()) return false;
  // a scripted act aims the eyes itself, through GB; adding the cursor on top of a
  // performance makes both of them look accidental
  if (activeChoreo()) return false;
  return pointerMs() < GAZE.pointerFreshMs;
}

/**
 * How much of the full range this glance gets.
 *
 * Half when the window has lost focus, and half again is not the point — the point is that a
 * cursor crossing an unfocused window is usually somebody on their way somewhere else, and
 * T4's own `unwatched` rule already treats visible-and-unfocused as "nobody is looking".
 * Watching at full strength would be pretending to meet the eye of someone who has
 * demonstrably looked away; freezing would be the mistake in the other direction, since we
 * are still on their screen.
 *
 * `prefers-reduced-motion` is honoured the same way it is honoured everywhere else in this
 * project — by moving less, not by stopping.
 */
function amplitude(): number {
  let a = 1;
  if (!signals.focused) a *= 0.5;
  if (signals.calm) a *= 0.5;
  return a;
}

/**
 * One look, from `tickBehaviour`.
 *
 * `idleMs` is passed rather than read so this shares the arbiter's clock instead of keeping
 * a second one — it is only used to let a long-untouched face wander a little more freely.
 */
export function tickGaze(now: number, idleMs: number): void {
  publishPointerIdle(pointerMs());

  const emo = getEmotion();
  if (emo === 'SLEEPING' || emo === 'SNOOZY') {
    mode = 'still';
    return;
  }

  const amp = amplitude();

  if (following()) {
    mode = 'pointer';
    const cx = (innerWidth || 2) / 2;
    const cy = (innerHeight || 2) / 2;
    gz.x.t = clamp(((px - cx) / cx) * GAZE.xMax, GAZE.xMax) * amp;
    gz.y.t = clamp(((py - cy) / cy) * GAZE.yMax, GAZE.yMax) * amp;
    // the eyes are busy: hold the saccade off, and give the pointer's departure a beat
    // before the face starts looking around on its own
    timing.nextSac = now + GAZE.sacDeferMs;
    nextWander = now + GAZE.sacDeferMs;
    return;
  }

  // A glance of its own, on a neutral face only: an emotion aims the eyes through `GB`, and
  // a self-directed offset added to that reads as a squint rather than as a look. Switched
  // off entirely under reduced motion — this is the one part of the module that is movement
  // for its own sake.
  const mayWander =
    S.idleEmotes && !signals.calm && app.scene === 'face' && NEUTRALS.includes(emo);
  if (mayWander && now > nextWander) {
    mode = 'wander';
    if (Math.random() < 0.35) {
      gz.x.t = 0;
      gz.y.t = 0;
    } else {
      // a face left alone for a long stretch looks further afield than one that was being
      // spoken to a moment ago
      const reach = idleMs > 4 * 60_000 ? 1 : 0.8;
      gz.x.t = (Math.random() * 2 - 1) * 9 * amp * reach;
      gz.y.t = (Math.random() * 2 - 1) * 5 * amp * reach;
    }
    nextWander = now + (4000 + Math.random() * 9000) * (signals.focused ? 1 : 2);
    timing.nextSac = now + GAZE.sacDeferMs;
    return;
  }

  // The plain macro-saccade, moved here verbatim from `core/loop.ts`. Not gated on
  // `S.idleEmotes`: it is not part of the living-mode feature, it is the pre-existing sign
  // that the eyes are attached to something alive, and switching it off would leave a stare.
  mode = 'saccade';
  if (now > timing.nextSac) {
    gz.x.t = (Math.random() * 2 - 1) * GAZE.xMax * amp;
    gz.y.t = (Math.random() * 2 - 1) * GAZE.yMax * amp;
    timing.nextSac = now + GAZE.sacMinMs + Math.random() * GAZE.sacJitterMs;
  }
}

/**
 * The one pointer listener, registered here rather than in the input layer.
 *
 * The cursor is not *input* here — it is something Tomi noticed, and it never reaches the
 * chat, a command or a setting. Same argument that has `behaviour/signals.ts` subscribe to
 * `pointerdown` for its own tap ring instead of asking `app/input.ts` to report.
 *
 * Deliberately absent: anything that resets the auto-sleep clock. A mouse on a desk twitches,
 * and a bot that counted a twitch as company would never fall asleep on any machine with one
 * plugged in. The eyes notice you; the clock does not.
 */
export function initGaze(): void {
  addEventListener(
    'pointermove',
    (e) => notePointer(e.clientX, e.clientY, e.pointerType),
    { passive: true },
  );
  // leave events do not bubble, but they are dispatched on every ancestor the pointer has
  // left — document included — which is exactly "the cursor is off the window" and is the
  // case that used to leave the eyes parked at the edge until the next saccade
  document.addEventListener('pointerleave', dropPointer, { passive: true });
  document.addEventListener('pointercancel', dropPointer, { passive: true });
  // alt-tabbing away stops delivering movement without a leave event; a cursor later moved
  // across the unfocused window revives `pointer` mode by itself, at half amplitude
  addEventListener('blur', dropPointer);

  if (import.meta.env.DEV) {
    // Reading the mode off a HUD is not evidence. The same reason `__ovl` exists: the
    // acceptance criterion is a number over thirty seconds, not a screenshot.
    const w = window as unknown as { __gaze?: () => Record<string, number | string | boolean> };
    w.__gaze = () => ({
      mode,
      pointerMs: pointerMs(),
      px,
      py,
      amp: amplitude(),
      tx: gz.x.t,
      ty: gz.y.t,
      x: gz.x.x,
      y: gz.y.x,
      sacIn: timing.nextSac - performance.now(),
      following: following(),
      emotion: getEmotion(),
    });
  }
}
