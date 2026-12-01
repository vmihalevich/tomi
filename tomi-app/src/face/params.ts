import { BASE, MBASE } from './emotion-data';
import type { EyeParams, ExtraParams, ExtraMouth, MouthAll } from './types';

/**
 * Rest values for the eye params added after the port.
 *
 * BASE lives in emotion-data.ts, which is generated from face-grid-prototype.html and has to
 * stay identical to it, so a new spring cannot be declared there. It is declared here and
 * merged on top instead — the same arrangement emotions.ts uses for emotions added later.
 * Everything downstream (springs, FACE_KEYS, the renderer) reads EYE_BASE, not BASE.
 */
const EXTRA_BASE: ExtraParams = {
  spiral: 0,
  sparkle: 0,
  money: 0,
  chev: 0,
  chevA: 0,
  slant: 0,
  ring: 0,
  squig: 0,
  tri: 0,
  arcB: 0,
  arcT: 0,
};

export const EYE_BASE: EyeParams = { ...BASE, ...EXTRA_BASE };

/**
 * Rest values for the mouth params added after the port.
 *
 * Every one is zero, and that is the point rather than a coincidence: with all eight at rest
 * face/mouth.ts reproduces the prototype's own mouth exactly — the closed mouth is the same
 * quadratic sampled, the open one the same ellipse — so the sixty-six ported faces are
 * unaffected by the new vocabulary existing. See the geometry note in face/mouth.ts.
 */
const EXTRA_MOUTH: ExtraMouth = {
  mCorner: 0,
  mLip: 0,
  mTeeth: 0,
  mTongue: 0,
  mWob: 0,
  mRound: 0,
  mTaper: 0,
  // the eighth, added with the speaking mouth: zero here for the same reason as the other
  // seven, and additionally because the shut mouth's exact quadratic path is only taken while
  // it is zero
  mCornerA: 0,
};

export const MOUTH_BASE: MouthAll = { ...MBASE, ...EXTRA_MOUTH };
