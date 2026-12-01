/**
 * The autonomic layer: everything the face does by itself, under whatever emotion it holds.
 *
 * A face with two hundred good poses is still a slide show if the thing between the poses is
 * a metronome. This module owns the three signals that make it read as alive, and it owns
 * them for *every* emotion rather than for a list of special cases:
 *
 *  - **Blinks** as composed events rather than one canned 240 ms triangle: closing is faster
 *    than opening, some are quick and partial, some are heavy and held, and they cluster into
 *    doubles and the occasional triple. The two eyes never land together.
 *  - **Micro-saccades** — the drift and the small jumps that mean the gaze is never still.
 *    Kept strictly separate from both the macro saccade and the deliberate `GB` bias: see the
 *    note on `microX` below, because the overlay layer gates on the deliberate part and
 *    blurring that distinction would break it.
 *  - **Breathing and posture** — an asymmetric respiration curve (inhale short, exhale long)
 *    whose rate drifts, plus a slow postural sway so the head is never exactly centred.
 *
 * Three deliberate properties:
 *
 *  1. **It writes no spring.** Everything here is read at draw time by face.ts and added to
 *    the values the springs produced, in the same spirit as `FaceBias`. The face keeps one
 *    owner (`src/behaviour`), and an autonomic signal cannot leak into a pose.
 *  2. **No allocation.** Blink clusters live in preallocated typed arrays, every output is a
 *    scalar getter, and there is no object to garbage-collect at 60 fps.
 *  3. **It does not import face/state.ts** — state.ts drives it, and importing back would
 *    close the cycle. Everything it needs to know about the current pose arrives as numbers.
 */

import { BLINK, BREATH, SWAY, MICRO } from './model';

/** Short aliases for the tables in face/model.ts, where every number this module uses lives. */
const B = BLINK;
const BR = BREATH;

/** uniform draw from a `[min, max]` pair — the one convention the model uses throughout */
const pick = (r: readonly [number, number]): number => r[0] + Math.random() * (r[1] - r[0]);

// ---- blink ---------------------------------------------------------------------------

type BlinkKind = keyof typeof BLINK.clusters;

/**
 * One blink cluster: up to three closures with independent shapes.
 *
 * Preallocated and reused. A cluster is composed once, on the trigger, and then merely
 * sampled — which is why the sampling can afford to be a max over three curves.
 */
const MAXB = 3;
const bAt = new Float64Array(MAXB);
const bClose = new Float64Array(MAXB);
const bHold = new Float64Array(MAXB);
const bOpen = new Float64Array(MAXB);
const bDepth = new Float64Array(MAXB);
let bCount = 0;
/** ms the right eye trails the left by; negative means the left one trails */
let bLag = 0;
/** end of the whole cluster, so `blink()` can bail out in one comparison most frames */
let bEnd = -1e9;

const smooth = (p: number): number => p * p * (3 - 2 * p);

/** One closure's coverage at `t` ms after it started. */
function curve(i: number, t: number): number {
  if (t < 0) return 0;
  const c = bClose[i];
  if (t < c) {
    // closing decelerates into the shut position: the lid is a mass being stopped, and a
    // linear ramp is the one shape that reads as a wipe rather than as an eyelid
    const p = t / c;
    return bDepth[i] * (1 - (1 - p) * (1 - p));
  }
  const h = c + bHold[i];
  if (t < h) return bDepth[i];
  const o = bOpen[i];
  const p = (t - h) / o;
  if (p >= 1) return 0;
  return bDepth[i] * (1 - smooth(p));
}

/** Coverage for one eye, 0..1, `off` being that eye's share of the inter-eye lag. */
function sample(now: number, off: number): number {
  if (now > bEnd + Math.abs(bLag)) return 0;
  let v = 0;
  for (let i = 0; i < bCount; i++) {
    const c = curve(i, now - bAt[i] - off);
    if (c > v) v = c;
  }
  return v;
}

let blinkLv = 0;
let blinkRv = 0;

/**
 * Compose the cluster that starts now, and answer with how long until the next one may be
 * triggered.
 *
 * `lid` and `shake` are the pose talking: heavy lids blink slowly, often and deeply, an
 * agitated face blinks fast and repeatedly. That is how the whole catalogue gets
 * emotion-appropriate blinking without a single emotion being named here.
 */
export function triggerBlink(now: number, lid: number, shake: number, force?: BlinkKind): number {
  const drowsy = lid > B.drowsyFrom ? Math.min(1, (lid - B.drowsyFrom) / B.drowsySpan) : 0;
  const agitated = Math.min(1, shake * B.agitatedK);

  // Cluster roll, biased by the pose: one uniform draw against the cumulative thresholds in
  // `BLINK.pickAt`, each shifted by `BLINK.pickBias`. Anything past the last is `normal`.
  const r = Math.random();
  let kind: BlinkKind = force ?? 'normal';
  if (!force) for (const k of B.pick) {
    const bias = B.pickBias[k];
    if (r < B.pickAt[k] + agitated * bias.agitated + drowsy * bias.drowsy) {
      kind = k;
      break;
    }
  }

  const plan = B.clusters[kind];
  const n = plan.length;
  bCount = n;

  for (let i = 0; i < n; i++) {
    const sh = B.shapes[plan[i]];
    let hold = pick(sh.holdMs);
    // a heavy closure is held longer the drowsier the pose is
    if (plan[i] === 'heavy') hold += drowsy * B.heavyDrowsyHoldMs;
    let depth = pick(sh.depth);
    // a partial blink now and then — the lid drops most of the way and comes straight back
    if (plan[i] === 'normal' && Math.random() < B.partial.chance) depth = pick(B.partial.depth);

    bClose[i] = pick(sh.closeMs);
    bHold[i] = hold;
    bOpen[i] = pick(sh.openMs);
    bDepth[i] = depth;
    if (i === 0) bAt[i] = now;
    else {
      // *After* the previous closure has fully opened, plus a short gap. Overlapping them
      // (which is what a negative offset here did) makes the pair merge into one long
      // closure that never reopens — the coverage curve simply never comes back down, and a
      // double blink that does not reopen is not a double blink.
      const prevEnd = bAt[i - 1] + bClose[i - 1] + bHold[i - 1] + bOpen[i - 1];
      bAt[i] = prevEnd + pick(B.gapMs);
    }
  }

  bEnd = bAt[n - 1] + bClose[n - 1] + bHold[n - 1] + bOpen[n - 1];
  bLag = (Math.random() < 0.5 ? -1 : 1) * pick(B.eyeLagMs);

  // Rarer than a human's on purpose — that was the port's own judgement and it is right for a
  // face that is on screen all day. Clustering is what changed: a drowsy or agitated face now
  // comes back sooner, and the interval is no longer a flat 6.5–13 s for every mood.
  const base = pick(B.intervalMs);
  const gap = base * (1 - drowsy * B.intervalDrowsy) * (1 - agitated * B.intervalAgitated);
  return bEnd - now + Math.max(B.intervalFloorMs, gap);
}

/** Upper-lid coverage this blink is contributing to the left eye, 0..1. */
export const blinkL = (): number => blinkLv;
export const blinkR = (): number => blinkRv;
/** Both eyes averaged — what a consumer that does not care about sides should read. */
export const blinkAvg = (): number => (blinkLv + blinkRv) / 2;

/**
 * Squash and stretch for a blink: how much wider an eye should draw while its lid is down,
 * as a multiplier on `eyeW`. Squared so a half-closed lid barely widens and a shut one does
 * fully: the eye reads as soft and squeezed rather than as a shutter.
 */
const BLINK_WIDEN = 0.07;
export const blinkStretch = (side: 'L' | 'R'): number => {
  const b = side === 'L' ? blinkLv : blinkRv;
  return 1 + BLINK_WIDEN * b * b;
};

// ---- micro-saccades ------------------------------------------------------------------

/**
 * Why this is not a spring and not part of `gz`.
 *
 * `GB` is the deliberate look an emotion asked for, `gz` is the macro saccade the loop fires
 * every couple of seconds, and the overlay layer's `FaceView.lookUp` reads `GB` alone
 * precisely so a thought bubble that churns while the eyes are up does not stop and start
 * with the saccade (see the comment on `lookUp` in face/overlay-types.ts).
 *
 * Fixational movement is a third thing again: a degree or less, continuous, and meaningless.
 * It belongs in neither of the other two, so it is added at draw time and stored nowhere. The
 * amplitude is capped below two logical pixels — a fifth of a cell at the default 64-column
 * grid — so it reads as an eye that will not sit still and never as a glance.
 */
let mgX = 0;
let mgY = 0;
let mjX = 0;
let mjY = 0;
let microT = 0;
let tremor = 0;
let microK = 1;

export const microX = (): number => mgX * microK;
export const microY = (): number => mgY * microK;

// ---- breathing and posture -----------------------------------------------------------

let bph = Math.random();
let bRate = (BR.rateHz[0] + BR.rateHz[1]) / 2;
let bRateT = bRate;
let bDrift = 0;
let swayT = 0;
let breathV = 0;
let breathAmp = BR.ampPx;

/** Respiration, 0 fully exhaled to 1 fully inhaled. Short in, long out, with a pause at each end. */
function resp(p: number): number {
  const ph = BR.phase;
  if (p < ph.inhaleTo) return smooth(p / ph.inhaleTo);
  if (p < ph.holdTo) return 1;
  if (p < ph.exhaleTo) return 1 - smooth((p - ph.holdTo) / (ph.exhaleTo - ph.holdTo));
  return 0;
}

/**
 * Head displacement from breathing, px; negative is up.
 * `BREATH.mean` is the mean of `resp` over a cycle, so the head oscillates about where it sits.
 */
export const breathY = (): number => -(breathV - BR.mean) * breathAmp;
/** The raw respiration value, so anything else that should ride the same breath can. */
export const breathK = (): number => breathV;
/**
 * Postural sway, px. Two slow incommensurate cycles rather than one, because a single sine
 * at eight seconds is a rock, not a person — and the beat between the two never repeats
 * inside a session.
 */
export const swayX = (): number =>
  Math.sin(swayT * SWAY.x[0][0]) * SWAY.x[0][1] + Math.sin(swayT * SWAY.x[1][0]) * SWAY.x[1][1];
export const swayY = (): number => Math.sin(swayT * SWAY.y[0][0] + SWAY.yPhase) * SWAY.y[0][1];

/**
 * The resting breath as a pure function of the clock, centred on zero (about −0.48..0.52).
 *
 * Separate from `breathK`, which is stepped state: this one is drawn on the head while the
 * head-bob setting is off, and a harness with a pinned clock must get the same breath for the
 * same `now`. The rate still wanders (two slow incommensurate terms in the phase, ±15 %), and
 * `sleepK` 0..1 crossfades to a slower, deeper sleeping breath.
 */
export function restBreath(nowMs: number, sleepK: number): number {
  const t = nowMs / 1000;
  const awake = t * REST.awakeHz + 0.4 * Math.sin(t * 0.05) + 0.25 * Math.sin(t * 0.031 + 1);
  const a = resp(awake - Math.floor(awake)) - BR.mean;
  if (sleepK <= 0) return a;
  const sleep = t * REST.sleepHz + 0.3 * Math.sin(t * 0.037);
  const s = resp(sleep - Math.floor(sleep)) - BR.mean;
  return a + (s - a) * sleepK;
}

/** the middle of `BREATH.rateHz`, and a sleeping breath slow enough to read as sleep but
 * not so slow (the stepped breath's 11 s) that a face with no head motion looks frozen */
const REST = {
  awakeHz: (BR.rateHz[0] + BR.rateHz[1]) / 2,
  sleepHz: 0.12,
} as const;

// ---- the step ------------------------------------------------------------------------

/**
 * Advance the autonomic layer one frame.
 *
 * `lid` and `shake` describe the pose being held (averaged over both eyes), `still` is true
 * while the face is asleep. Breathing, sway and micro-saccades run off `dt` rather than the
 * wall clock so they honour pause and slow-motion; blinks run off `now` because their
 * schedule is shared with the loop through `timing`.
 */
export function stepLife(dt: number, now: number, lid: number, shake: number, still: boolean): void {
  // ---- blink ----
  // One curve sampled twice, the trailing eye a few tens of milliseconds behind. Sampling
  // rather than storing two clusters is what keeps the two lids provably the same blink.
  const lead = sample(now, 0);
  const trail = sample(now, Math.abs(bLag));
  if (bLag < 0) {
    blinkLv = trail;
    blinkRv = lead;
  } else {
    blinkLv = lead;
    blinkRv = trail;
  }

  // ---- micro-saccades ----
  // A sleeping eye does not fixate, so the whole term fades out rather than being switched
  // off — a hard cut would twitch the pupil on the frame the face fell asleep.
  const wantK = still ? 0 : 1;
  microK += (wantK - microK) * (1 - Math.exp(-dt / MICRO.fadeS));

  microT -= dt;
  if (microT <= 0) {
    microT = pick(MICRO.intervalS);
    mjX = (Math.random() * 2 - 1) * MICRO.ampPx[0];
    mjY = (Math.random() * 2 - 1) * MICRO.ampPx[1];
  }
  // 30 ms approach: fast enough that a micro-jump is a jump, slow enough not to alias
  const k = 1 - Math.exp(-dt / MICRO.approachS);
  mgX += (mjX - mgX) * k;
  mgY += (mjY - mgY) * k;
  // ocular tremor: well under a pixel, so at low grid resolutions it quantises away instead
  // of turning the eye edge into noise
  tremor += dt;
  mgX += Math.sin(tremor * MICRO.tremor[0][0]) * MICRO.tremor[0][1]
    + Math.sin(tremor * MICRO.tremor[1][0]) * MICRO.tremor[1][1];

  // ---- breathing ----
  const agitated = Math.min(1, shake * BR.agitatedK);
  // heavy lids read as low arousal whatever the emotion is called, so they slow and deepen
  // the breath the same way sleep does — which is how TIRED, EXHAUSTED, SLEEPY, DOZING and
  // LOWPOWER all get the right respiration without being named anywhere in this module
  const drowsy = lid > BR.drowsyFrom ? Math.min(1, (lid - BR.drowsyFrom) / BR.drowsySpan) : 0;
  bDrift -= dt;
  if (bDrift <= 0) {
    bDrift = pick(BR.driftS);
    // resting respiration wanders; a fixed rate is the single most obvious tell that a
    // breathing animation is an animation
    bRateT = pick(BR.rateHz);
  }
  const wantRate = still
    ? bRateT * BR.sleepRate
    : bRateT * (1 + agitated * BR.agitatedRate) * (1 + drowsy * BR.drowsyRate);
  bRate += (wantRate - bRate) * (1 - Math.exp(-dt / BR.smoothS.rate));
  bph = (bph + bRate * dt) % 1;
  breathV = resp(bph);
  // asleep: deeper. agitated: shallower — a startled face breathes fast and high in the chest
  const wantAmp = (still ? BR.ampSleepPx : BR.ampPx * (1 + drowsy * BR.drowsyAmp))
    * (1 + agitated * BR.agitatedAmp);
  breathAmp += (wantAmp - breathAmp) * (1 - Math.exp(-dt / BR.smoothS.amp));

  swayT += dt * (still ? SWAY.sleepRate : 1);
}
