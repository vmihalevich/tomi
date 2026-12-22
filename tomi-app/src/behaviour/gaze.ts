import { S } from '@/settings/store';
import { app } from '@/app/state';
import { GB, gz, getEmotion, isTransient, NEUTRALS } from '@/face/state';
import { drivesGaze } from '@/face/drive';
import { metaOf } from '@/face/emotion-families';
import { GAZE_OSC } from '@/core/loop-model';
import { signals, typingNow, publishPointerIdle } from './signals';
import { activeChoreo } from './choreo';
import { GAZE } from './model';
import {
  LOOK, createGaze, cueGaze, stepGaze, type GazeCtx, type GazeCue, type GazeMode as LookMode,
} from './gaze-model';

/**
 * Where the eyes are looking: the only writer of `gz` in the application.
 *
 * What to look at is decided in `gaze-model.ts`; this file reads the situation, adds the mouse
 * cursor, and leaves the eyes alone while asleep.
 *
 * It writes `gz` and never `GB`. `FaceView.lookUp` and `lookX` are derived from `GB` alone
 * (`face/overlay-state.ts`) and gate the thought bubble, the idea bulb and the `?` sweep, so a
 * wandering look written there would switch those on and off at random.
 *
 * A gaze is not a claim on the face: `gz` adds to whatever `GB` the emotion asked for.
 */

type GazeMode = LookMode | 'pointer' | 'still';

let px = 0;
let py = 0;
let pointerAt = -Infinity;
let mode: GazeMode = 'idle';
const eyes = createGaze();
const rng = Math.random;

/** the reply being said, and how long the person is still looked at once it ended */
let talking = false;
let afterUntil = 0;
let heardUntil = 0;
/** a sky worth watching */
const WET: ReadonlySet<string> = new Set(['drizzle', 'rain', 'showers', 'sleet', 'snow', 'thunder']);
/** a partial transcript arrives every few hundred ms while somebody speaks */
const HEARD_MS = 1600;

const clamp = (v: number, lim: number): number => (v < -lim ? -lim : v > lim ? lim : v);

/**
 * Touch is ignored: a finger that has left the glass is not looking anywhere, and honouring it
 * would leave the eyes nailed to wherever the drag ended.
 */
function notePointer(x: number, y: number, kind: string): void {
  if (kind === 'touch') return;
  px = x;
  py = y;
  pointerAt = performance.now();
}

function dropPointer(): void {
  pointerAt = -Infinity;
}

/** ms since the pointer last moved; `Infinity` before it ever has. */
export const pointerMs = (): number =>
  pointerAt === -Infinity ? Infinity : performance.now() - pointerAt;

/** Which mode is driving the eyes. For the debug CLI and the harness. */
export const gazeMode = (): GazeMode => mode;

/** Centre the eyes and forget the pointer, for the moment Tomi turns to something of its own. */
export function stillGaze(): void {
  dropPointer();
  gz.x.t = 0;
  gz.y.t = 0;
}

/** A line has begun to be said. */
export function gazeTalk(): void {
  talking = true;
}

/** The line is out; a question keeps the eyes on the person for longer. */
export function gazeTalked(asked: boolean): void {
  talking = false;
  afterUntil = performance.now() + (asked ? LOOK.afterAskMs : LOOK.afterMs);
}

/** The person is speaking aloud. */
export function gazeHeard(): void {
  heardUntil = performance.now() + HEARD_MS;
}

/** A turn in what is being said; ignored unless something is. */
export function gazeCue(cue: GazeCue): void {
  if (!talking || mode !== 'talk' || (signals.calm && cue !== 'person')) return;
  cueGaze(eyes, cue, performance.now(), rng);
}

/**
 * `quietMs` is deliberately not in here: a conversation that trailed off five minutes ago is
 * idleness, and the eyes are free. Typing is read live, so the first keystroke takes them back.
 */
function following(): boolean {
  if (!S.pointerGaze || !S.idleEmotes) return false;
  if (app.chatActive || app.busy || app.speaking || app.voiceMode || app.onboarding) return false;
  if (app.scene !== 'face') return false;
  if (typingNow()) return false;
  // a scripted act aims the eyes itself, through GB
  if (activeChoreo()) return false;
  return pointerMs() < GAZE.pointerFreshMs;
}

/** An unfocused window means nobody is looking, reduced motion means moving less; neither stops. */
const amplitude = (): number => (signals.focused ? 1 : 0.5) * (signals.calm ? 0.5 : 1);

function lookMode(now: number, emo: string): LookMode {
  if (talking || app.speaking) return 'talk';
  if (now < heardUntil) return 'attend';
  if (app.busy) return 'wait';
  if (typingNow()) return 'listen';
  if (now < afterUntil) return 'after';
  const free = S.idleEmotes && !signals.calm && app.scene === 'face' && NEUTRALS.includes(emo) &&
    !drivesGaze(emo) && !activeChoreo();
  return free ? 'idle' : 'feel';
}

function context(m: LookMode, idleMs: number): GazeCtx {
  const emo = getEmotion();
  const family = metaOf(emo)?.family;
  const w = signals.weather;
  return {
    mode: m,
    bias: { x: GB.gbx.t, y: GB.gby.t },
    // a shy look, a book, eyes rolled on purpose: the aim is the point. Pondering is not
    averted: family === 'shy' || family === 'activity' || isTransient(emo) ||
      (family !== 'thought' && (drivesGaze(emo) || emo in GAZE_OSC)),
    // with a reply up on a wide screen the face stands aside and the input is off its axis
    inputX: app.chatActive && innerWidth > innerHeight ? 4 : 0,
    alone: idleMs > 4 * 60_000,
    weather: w !== null && WET.has(w),
  };
}

/** One look, from `tickBehaviour`; `idleMs` is the arbiter's own idle clock. */
export function tickGaze(now: number, idleMs: number): void {
  publishPointerIdle(pointerMs());

  const emo = getEmotion();
  // writes nothing at all: `face/state.ts` zeroes `gz` on these two itself
  if (emo === 'SLEEPING' || emo === 'SNOOZY') {
    mode = 'still';
    return;
  }

  const amp = amplitude();
  if (following()) {
    mode = 'pointer';
    // the eyes come back to the room afterwards rather than to where they were before it
    eyes.mode = '';
    const cx = (innerWidth || 2) / 2;
    const cy = (innerHeight || 2) / 2;
    gz.x.t = clamp(((px - cx) / cx) * GAZE.xMax, GAZE.xMax) * amp;
    gz.y.t = clamp(((py - cy) / cy) * GAZE.yMax, GAZE.yMax) * amp;
    return;
  }

  const m = lookMode(now, emo);
  mode = m;
  const at = stepGaze(eyes, context(m, idleMs), now, rng);
  const k = m === 'idle' || m === 'feel' || m === 'listen' ? amp : 1;
  gz.x.t = at.x * k;
  gz.y.t = at.y * k;
}

/**
 * The one pointer listener. It never resets the auto-sleep clock: a mouse on a desk twitches,
 * and a bot that counted a twitch as company would never fall asleep on a machine with one.
 */
export function initGaze(): void {
  addEventListener(
    'pointermove',
    (e) => notePointer(e.clientX, e.clientY, e.pointerType),
    { passive: true },
  );
  // dispatched on every ancestor the pointer has left, document included: the cursor is off
  // the window
  document.addEventListener('pointerleave', dropPointer, { passive: true });
  document.addEventListener('pointercancel', dropPointer, { passive: true });
  // alt-tabbing away stops delivering movement without a leave event
  addEventListener('blur', dropPointer);

  if (import.meta.env.DEV) {
    const w = window as unknown as { __gaze?: () => Record<string, number | string | boolean> };
    w.__gaze = () => ({
      mode, pointerMs: pointerMs(), px, py, amp: amplitude(),
      tx: gz.x.t, ty: gz.y.t, x: gz.x.x, y: gz.y.x,
      place: eyes.place, away: eyes.away, following: following(), emotion: getEmotion(),
    });
  }
}
