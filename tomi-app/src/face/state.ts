import { Spring } from '@/core/spring';
import { app } from '@/app/state';
import { GBASE } from './emotion-data';
import { EYE_BASE, MOUTH_BASE } from './params';
import { TRANSIENT, NEUTRAL_POOL, emotionDef, snapFor, pinWaiting, lastVariant } from './emotions';
import { applyDynamics } from './dynamics';
import { stepLife, triggerBlink } from './life';
import { stepDrive, drivesMouth, drivesGaze } from './drive';
import { LIPSYNC, GAZE_OSC } from '@/core/loop-model';
import { canonical } from './emotion-families';
import type { FaceKey, MouthKey, FxType } from './types';

export const FACE_KEYS = Object.keys(EYE_BASE) as FaceKey[];
export const MOUTH_KEYS = Object.keys(MOUTH_BASE) as MouthKey[];

type SpringSet<K extends string> = Record<K, Spring>;

const SACCADE_RATE = 2;
const SACCADE_ZETA = 0.72;
/** a gaze jump this large (gz units, ±11 × ±6 range) may carry a blink, as real large saccades do */
const SACCADE_BLINK_JUMP = 8;
const SACCADE_BLINK_CHANCE = 0.3;

function mkSprings<K extends string>(base: Record<K, number>, keys: K[]): SpringSet<K> {
  const o = {} as SpringSet<K>;
  for (const k of keys) o[k] = new Spring(base[k]);
  return o;
}

export const sides = {
  L: mkSprings(EYE_BASE, FACE_KEYS),
  R: mkSprings(EYE_BASE, FACE_KEYS),
};
export const mouth = mkSprings(MOUTH_BASE, MOUTH_KEYS);
/** deliberate gaze bias, on top of random saccades */
export const GB = { gbx: new Spring(0), gby: new Spring(0) };
/** random saccade gaze */
export const gz = { x: new Spring(0), y: new Spring(0) };
// A saccade is quick and lands with a hint of overshoot; the default settle reads as drifting.
for (const s of [gz.x, gz.y]) {
  s.rate = SACCADE_RATE;
  s.zeta = SACCADE_ZETA;
}

export const NEUTRALS = NEUTRAL_POOL;

let curEmotion = 'NEUTRAL';
let curVariant = 0;
/** false until the first `setEmotion`, so the boot-time NEUTRAL is applied, not skipped */
let applied = false;
/** when the current emotion was entered — drives procedural head motion */
let emoStart = performance.now();
let fxType: FxType | '' = '';

export const getEmotion = (): string => curEmotion;
/** which rendition of the current emotion is on screen, 0 being the canonical one */
export const getVariant = (): number => curVariant;
export const getEmotionStart = (): number => emoStart;
export const getFx = (): FxType | '' => fxType;
// TRANSIENT is keyed by canonical names; a caller may still hold an alias
export const transientMs = (name: string): number | undefined =>
  Object.hasOwn(TRANSIENT, name) ? TRANSIENT[name] : TRANSIENT[canonical(name)];
export const isTransient = (name: string): boolean => transientMs(name) !== undefined;
export const randNeutral = (): string => NEUTRALS[(Math.random() * NEUTRALS.length) | 0];

/**
 * Blink + saccade timing lives here so the loop and the debug CLI share it.
 *
 * `core/loop.ts` trips `blinkStart` when `nextBlink` comes due; the shape of the blink that
 * follows, and the interval until the next one, belong to face/life.ts — `stepFace` runs
 * after the loop's block in the same frame and rewrites `nextBlink` with the schedule the
 * composed cluster actually needs (a double blink has to be one event, not two triggers).
 * So there is one blink schedule, and the loop is its clock rather than its author.
 */
export const timing = { blinkStart: -1e9, nextBlink: 2500, nextSac: 0 };

/** the mouth pose the current emotion asked for, before any drive moves it */
const restMouth: Record<string, number> = {};

/**
 * Set the face targets. Without `variant` a random rendition is picked, so the same
 * emotion doesn't always play the same face; pass an index for determinism (harness,
 * debug CLI).
 */
export function setEmotion(name: string, variant?: number): void {
  // Asking again for the face already held keeps it running: a fresh rendition and a reset
  // `emoStart` would restart every loop, beat and ramp, which reads as the emotion stopping
  // and starting over. An explicit or pinned variant (harness, debug CLI, a variant alias)
  // still re-applies.
  if (applied && name === curEmotion && variant === undefined && !pinWaiting(name)) return;
  const d = emotionDef(name, variant);
  if (!d) return;
  applied = true;
  curEmotion = name;
  curVariant = lastVariant();
  emoStart = performance.now();

  // Stage the transition: write every target so the dynamics can measure the whole change,
  // then pull the mouth and brow targets back and release them a beat later (`pending`).
  pending.length = 0;
  const prevMouth = MOUTH_KEYS.map((k) => mouth[k].t);
  const prevBrow = { L: BROW_KEYS.map((k) => sides.L[k].t), R: BROW_KEYS.map((k) => sides.R[k].t) };
  for (const s of ['L', 'R'] as const) {
    const target = { ...EYE_BASE, ...d.base, ...d[s] };
    for (const k of FACE_KEYS) sides[s][k].t = target[k];
  }
  const m = { ...MOUTH_BASE, ...d.base };
  for (const k of MOUTH_KEYS) mouth[k].t = restMouth[k] = m[k];
  const g = { ...GBASE, ...d.base };
  GB.gbx.t = g.gbx;
  GB.gby.t = g.gby;

  if (name === 'SLEEPING' || name === 'SNOOZY') {
    gz.x.t = 0;
    gz.y.t = 0; // no wandering gaze while asleep
  }
  fxType = d.fx ?? '';

  const c = canonical(name);
  const plan = applyDynamics(name, sides, mouth, GB, snapFor(name, d), {
    mouth: drivesMouth(c) || Object.hasOwn(LIPSYNC, c),
    gaze: drivesGaze(c) || Object.hasOwn(GAZE_OSC, c),
  });
  if (plan.mouthDelayS > 0) {
    MOUTH_KEYS.forEach((k, i) => {
      pending.push({ sp: mouth[k], t: mouth[k].t, wait: plan.mouthDelayS });
      mouth[k].t = prevMouth[i];
    });
  }
  if (plan.browDelayS > 0) {
    for (const s of ['L', 'R'] as const) {
      BROW_KEYS.forEach((k, i) => {
        const sp = sides[s][k];
        pending.push({ sp, t: sp.t, wait: plan.browDelayS });
        sp.t = prevBrow[s][i];
      });
    }
  }
  if (plan.blink && !isStill(name)) takeBlink = true;
}

const BROW_KEYS = ['browY', 'browA'] as const satisfies readonly FaceKey[];
const isStill = (n: string): boolean => n === 'SLEEPING' || n === 'SNOOZY';

/** staged targets waiting for their beat; cleared by every `setEmotion` */
const pending: { sp: Spring; t: number; wait: number }[] = [];
/** a blink should start on the next step — the transition asked for one */
let takeBlink = false;
let lastGzX = 0;
let lastGzY = 0;

/** the blink cluster face/life.ts has already composed, so a trigger is handled exactly once */
let seenBlink = -1e9;
/** a transition or saccade blink waits until the previous blink is this far behind, ms */
const TAKE_BLINK_GAP_MS = 1200;

/**
 * Advance the face one frame: the autonomic layer, the current emotion's procedural drive,
 * then every spring.
 *
 * `now` defaults to the wall clock so the loop's `stepFace(dt)` keeps working unchanged. It
 * is the same timebase as the `requestAnimationFrame` stamp the loop and the renderer use.
 */
export function stepFace(dt: number, now: number = performance.now()): void {
  const still = isStill(curEmotion);

  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i];
    p.wait -= dt;
    if (p.wait <= 0) {
      p.sp.t = p.t;
      pending.splice(i, 1);
    }
  }

  // A big gaze jump sometimes carries a blink. Read off the target rather than told by
  // behaviour/gaze.ts, which stays the only writer of `gz`.
  const jump = Math.hypot(gz.x.t - lastGzX, gz.y.t - lastGzY);
  lastGzX = gz.x.t;
  lastGzY = gz.y.t;
  if (jump > SACCADE_BLINK_JUMP && Math.random() < SACCADE_BLINK_CHANCE) takeBlink = true;

  // The pose talks to the autonomic layer, so blinking and breathing suit the emotion
  // without life.ts knowing a single emotion name: heavy lids blink slowly and often, a
  // jittery face blinks fast and breathes shallow.
  const lid = (sides.L.lidT.x + sides.R.lidT.x) / 2;
  const shake = sides.L.shake.x;

  if (takeBlink) {
    takeBlink = false;
    // not on top of a blink already playing, and never in sleep or with blinking switched off
    if (!still && app.idleBlink && now - timing.blinkStart > TAKE_BLINK_GAP_MS) {
      timing.blinkStart = now;
      seenBlink = now;
      timing.nextBlink = now + triggerBlink(now, lid, shake, 'normal');
    }
  }
  if (timing.blinkStart !== seenBlink) {
    seenBlink = timing.blinkStart;
    timing.nextBlink = timing.blinkStart + triggerBlink(timing.blinkStart, lid, shake);
  }
  stepLife(dt, now, lid, shake, still);

  // clamped: the drives divide and wind envelopes off it, and a clock a frame behind the
  // emotion's start is not a small error
  stepDrive(curEmotion, Math.max(0, now - emoStart), now, GB, mouth, restMouth);

  for (const s of ['L', 'R'] as const) {
    for (const k of FACE_KEYS) sides[s][k].step(dt);
  }
  for (const k of MOUTH_KEYS) mouth[k].step(dt);
  gz.x.step(dt);
  gz.y.step(dt);
  GB.gbx.step(dt);
  GB.gby.step(dt);
}
