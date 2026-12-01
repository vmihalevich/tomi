import type { Spring } from '@/core/spring';
import { SPRING } from '@/core/spring-model';
import { metaOf } from './emotion-families';

/**
 * Transition character: how each part of the face travels when the emotion changes.
 *
 * Runs once, inside `setEmotion`. Four things shape a transition, all of them data:
 *
 *  1. `EmotionDef.snap`: the destination's own speed. A startle lands at 2, a mood at 0.6.
 *  2. Energy: the same snap also sets the damping. Energetic faces arrive with a small
 *     follow-through bounce on the eye and mouth silhouettes; calm and sad ones ease in with
 *     none. Lids, opacities and shape swaps never overshoot: a lid that passes its mark and
 *     comes back reads as a twitch.
 *  3. Stagger: the eyes lead, the mouth starts a beat later, the brows start between the two
 *     and settle last. Real stagger (a delayed start), not only different speeds.
 *  4. Anticipation: a large eye-shape change first gives a little the other way.
 *
 * The `abrupt` family (face/emotion-families.ts) skips stagger and anticipation and lands hard:
 * a startle that winds up first is not a startle.
 */

type Group = 'shape' | 'lid' | 'brow' | 'fade' | 'jitter';

/** which kind of motion each eye param is; unlisted keys are `fade` */
const EYE_GROUP: Record<string, Group> = {
  eyeW: 'shape', eyeH: 'shape', eyeR: 'shape', rot: 'shape', slant: 'shape',
  lidT: 'lid', lidB: 'lid', lidA: 'lid', cres: 'lid', arcB: 'lid',
  browY: 'brow', browA: 'brow',
  shake: 'jitter',
};

/** mouth params whose silhouette may follow through; the rest are 0..1 amounts */
const MOUTH_SHAPE = new Set(['mW', 'mCurve', 'mOpen', 'mY']);

/**
 * Speed ratios relative to the emotion's own rate. Lids trail the eye body a touch, shape
 * swaps and blush cross-fade slowly so a heart does not pop in like a sprite change, and
 * jitter has no ramp in nature.
 */
const GROUP_RATE: Record<Group, number> = {
  shape: 1,
  lid: 0.9,
  brow: 0.7,
  fade: 0.72,
  jitter: 1.8,
};
/** blush is circulation, not muscle: it blooms after the expression that caused it */
const BLUSH_RATE = 0.45;
const MOUTH_RATE = 0.95;
const GAZE_RATE = 1.1;
const DRIVEN_RATE = 1.5;
const DRIVEN_ZETA = 0.7;

/** Every rate is scaled by this. Below 1 trades snappiness for an organic ease-in. */
const SOFT = 0.78;

/** bounds on `EmotionDef.snap` */
const SNAP_CLAMP: readonly [number, number] = [0.35, 2.6];

/** Energy 0..1 from snap: 0.75 and below is a mood, 2 and above a shock. */
const energyOf = (snap: number): number => Math.min(1, Math.max(0, (snap - 0.75) / 1.25));

/**
 * Damping ratios. `shape` goes from near-critical for a mood to 0.55 for a shock (about 12 %
 * overshoot, the pop of squash and stretch); brows sit a little looser so they settle last.
 * `flat` is a hair under critical: no visible overshoot, but it does not crawl the last 10 %.
 */
const zetaShape = (e: number): number => 0.9 - 0.35 * e;
const zetaBrow = (e: number): number => Math.max(0.5, zetaShape(e) - 0.08);
const ZETA_FLAT = 0.9;
const ZETA_GAZE = 0.85;

/** stagger, s, at snap 1; slower faces stagger more (÷√snap) */
const MOUTH_DELAY_S = 0.06;
const BROW_DELAY_S = 0.03;

/** anticipation: initial velocity against the move, as a share of ω·travel (~5 % dip) */
const ANTICIPATE = 0.45;
/** eye-shape travel, px, below which a change is too small to wind up for */
const ANTICIPATE_MIN_PX = 10;
/**
 * Most expressions change the lids rather than the eye's size, so they get their anticipation
 * as a squash instead: the eye compresses ~4 % and springs into the new look. Only for a
 * change worth it (travel in FULL units) and not when a blink is already taking the change.
 */
const SQUASH_TAKE = 0.085;
const SQUASH_TAKE_TRAVEL = 0.18;

/**
 * Every third large eye-body change carries a blink, which is how a living face takes a new
 * look. Counted rather than rolled so the headless probes stay deterministic; the changes that
 * qualify are irregular enough that the pattern never shows.
 */
const TAKE_BLINK_EVERY = 3;
const TAKE_BLINK_TRAVEL = 0.4;
let takeCount = 0;

const clampSnap = (n: number | undefined): number => {
  if (n === undefined || !Number.isFinite(n)) return 1;
  const [lo, hi] = SNAP_CLAMP;
  return n < lo ? lo : n > hi ? hi : n;
};

/** ±`d` around 1 */
const jitter = (d: number): number => 1 + (Math.random() * 2 - 1) * d;

/**
 * Rough visual span of each param, so travel across params is one comparable number.
 * Anything unlisted already spans about 1.
 */
const SPAN: Record<string, number> = {
  eyeW: 30, eyeH: 30, eyeR: 20, rot: 10, lidA: 20, browY: 24, browA: 12, chevA: 60,
  mW: 20, mCurve: 12, mOpen: 14, mY: 6,
};

/** the travel a "whole new face" is worth, in SPAN units */
export const FULL = 1.05;

let prevSnap = 1;

/**
 * Per-pair character. Rising is an interruption and arrives a little faster; falling is a
 * release and takes longer than what it releases. A short hop finishes sooner than a whole
 * new face, because a spring settles in constant time regardless of distance.
 */
function pairFactor(snap: number, travel: number): number {
  const rising = snap >= prevSnap;
  const gap = Math.min(1, Math.abs(snap - prevSnap));
  const dir = rising ? 1 + 0.15 * gap : 1 - 0.24 * gap;
  const near = 1 - Math.min(1, travel / FULL);
  return dir * (1 + 0.3 * near * near);
}

/** RMS travel of the given keys (all when omitted), in SPAN units. Targets are already set. */
function travelOf(set: Record<string, Spring>, only?: (k: string) => boolean): number {
  let s = 0;
  let n = 0;
  for (const k in set) {
    if (only && !only(k)) continue;
    const d = (set[k].t - set[k].x) / (SPAN[k] ?? 1);
    s += d * d;
    n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}

interface TransitionPlan {
  /** the mouth's targets land this many seconds after the eyes' */
  mouthDelayS: number;
  /** likewise for the brows */
  browDelayS: number;
  /** a blink should ride this transition */
  blink: boolean;
}

/**
 * Point every spring at the speed and damping this emotion should arrive with, and say how
 * the rest of the transition is staged. Targets must already hold the new emotion's values.
 *
 * The spring sets are passed in so face/state.ts stays the only module that owns them.
 */
export function applyDynamics(
  name: string,
  sides: { L: Record<string, Spring>; R: Record<string, Spring> },
  mouth: Record<string, Spring>,
  gaze: { gbx: Spring; gby: Spring },
  snap: number | undefined,
  /** what has its targets rewritten every frame by a drive or a loop oscillator */
  driven: { mouth: boolean; gaze: boolean } = { mouth: false, gaze: false },
): TransitionPlan {
  const target = clampSnap(snap);
  const abrupt = metaOf(name)?.abrupt === true;
  // both eyes are within a few percent of each other by construction, so one is measured
  const travel = (travelOf(sides.L) * 2 + travelOf(mouth)) / 3;
  const s = target * pairFactor(target, travel) * SOFT * (abrupt ? 1.25 : 1);
  const e = abrupt ? 1 : energyOf(target);
  prevSnap = target;

  // One eye's lids trail the other's by a little, different on every transition: both eyes
  // get one nerve impulse and still never land together.
  const lag = 1 / Math.sqrt(target);
  const eyeTravel = travelOf(sides.L, (k) => EYE_GROUP[k] === 'shape');
  const blink = !abrupt && eyeTravel > TAKE_BLINK_TRAVEL && ++takeCount % TAKE_BLINK_EVERY === 0;
  const squash = !abrupt && !blink && travel > SQUASH_TAKE_TRAVEL;

  const lagL = Math.random() < 0.5;
  const lidLag = 0.86 + Math.random() * 0.08;

  for (const side of ['L', 'R'] as const) {
    const set = sides[side];
    const trailing = side === 'L' ? lagL : !lagL;
    for (const k in set) {
      const g = EYE_GROUP[k] ?? 'fade';
      const sp = set[k];
      // a blush blooms slowly but drains fast, or it lingers as a pink smudge under the next face
      const br = sp.t < sp.x ? GROUP_RATE.fade * 1.6 : BLUSH_RATE;
      let r = (k === 'blush' ? br : GROUP_RATE[g]) * s * jitter(0.05);
      if (trailing && g === 'lid') r *= lidLag;
      sp.rate = r;
      // tilt and shear never overshoot: a few degrees past the pose turns a box into a trapezoid
      const flat = k === 'rot' || k === 'slant';
      sp.zeta = flat ? ZETA_FLAT : g === 'shape' ? zetaShape(e) : g === 'brow' ? zetaBrow(e) : ZETA_FLAT;

      if (!abrupt && (k === 'eyeH' || k === 'eyeW')) {
        const d = sp.t - sp.x;
        const w = SPRING.omega * r;
        if (Math.abs(d) > ANTICIPATE_MIN_PX) sp.v -= ANTICIPATE * d * w;
        else if (squash) sp.v += (k === 'eyeH' ? -SQUASH_TAKE : SQUASH_TAKE * 0.5) * sp.t * w;
      }
    }
  }

  const z = zetaShape(e);
  // A driven target is followed rather than arrived at: a slow, damped spring would shrink the
  // chewing, the song or the darting gaze it is tracking, so it gets a quicker, livelier one.
  const mr = driven.mouth ? Math.max(MOUTH_RATE * s, DRIVEN_RATE) : MOUTH_RATE * s;
  for (const k in mouth) {
    mouth[k].rate = mr * jitter(0.04);
    mouth[k].zeta = !MOUTH_SHAPE.has(k) ? ZETA_FLAT : driven.mouth ? Math.min(z, DRIVEN_ZETA) : z;
  }
  const gr = driven.gaze ? Math.max(GAZE_RATE * s, DRIVEN_RATE) : GAZE_RATE * s;
  const gzeta = driven.gaze ? DRIVEN_ZETA : ZETA_GAZE;
  for (const g of [gaze.gbx, gaze.gby]) {
    g.rate = gr;
    g.zeta = gzeta;
  }

  return {
    mouthDelayS: abrupt ? 0 : MOUTH_DELAY_S * lag,
    browDelayS: abrupt ? 0 : BROW_DELAY_S * lag,
    blink,
  };
}
