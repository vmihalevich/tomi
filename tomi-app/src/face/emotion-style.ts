import type { EmotionDef, EyeParams } from './types';
import { EYE_BASE, MOUTH_BASE } from './params';
import { MOUTH_STYLE } from './model';

/**
 * The house style, applied to every rendition when the catalogue is built.
 *
 * One rule set rather than ninety hand-tuned defs, because the defs come from three eras
 * (the generated prototype, the extras, the robo pass) and each spoke its own dialect: pink
 * cheeks as complexion, a brow on every face, mouths skewed by habit, eyes rounded into
 * discs. The look this enforces is the EMO / Cozmo one — rounded-square eyes that carry the
 * expression through lid cuts and tilts, a small symmetric mouth, and the rest only where it
 * means something.
 */

/**
 * Faces whose mouth is lopsided by nature: a smirk, a scheme, a doubt. A wink and a raspberry
 * carry their asymmetry in the eyes; a leaning mouth under them reads as a broken face.
 */
const LOPSIDED = new Set(['SMUG', 'DEVILISH', 'GLOATING', 'SKEPTICAL']);

/** Blush only where the flush *is* the feeling: embarrassment, love, and heat. SHY reads without. */
const BLUSH_FACES = new Set([
  'EMBARRASSED', 'GUILTY', 'MORTIFIED',
  'FOND', 'WINK', 'KISSING', 'LOVE',
  'HOT',
]);

/**
 * Brows where they carry the reading: anger, sadness, fear and surprise are made of them,
 * and a handful of thinking and dislike faces need the one raised or knitted brow.
 */
const BROW_FAMILIES = new Set(['anger', 'sadness', 'fear', 'surprise']);
const BROW_FACES = new Set([
  'HOPEFUL', 'SHY', 'GUILTY', 'DEVILISH',
  'CURIOUS', 'THINKING', 'FOCUSED', 'CONFUSED',
  'SKEPTICAL', 'NOPE', 'DISGUSTED',
  'PRESNEEZE',
]);

/** Corner radius as a share of the eye's short side; the renderer floors it at 0.3. */
const ROUND_MAX = 0.34;

const SHAPE_SWAPS = ['heart', 'cross', 'spiral', 'money', 'chev', 'squig', 'tri', 'ring'] as const;

type Pose = Partial<EmotionDef['base']>;
interface Tune {
  base?: Pose;
  L?: Partial<EyeParams>;
  R?: Partial<EyeParams>;
  fx?: EmotionDef['fx'];
}

/**
 * Per-face tuning of the canonical renditions, merged over the catalogue's own numbers.
 *
 * The eye vocabulary these speak (see face/eye-sdf.ts): `cres` up to 0.25 squints the eye from
 * below into a smiling eye, ≥ 0.5 is a closed happy ∩,
 * `arcB` ≥ 0.5 a closed resting ∪, and `lidT` on top of either only thins the arc — so
 * squeezed and sleeping eyes are thin arcs, never a lid band too narrow to read. Sad lids tip
 * down at the outer corner (L negative `lidA`), angry ones at the inner corner.
 */
const TUNE: Record<string, Tune> = {
  CALM: { base: { lidT: 0.26 } },
  // a "?" in every rendition: the rising dots are THINKING's and BUFFERING's
  CONFUSED: { fx: 'quest' },
  'CONFUSED-v1': { fx: 'quest' },
  // calm arches are low, wide and flat: a wide short eye gives the flatter arch (eye-sdf.ts)
  SERENE: { base: { arcB: 0.5, lidT: 0.55, eyeW: 90, eyeH: 66, mCurve: 8, mW: 22 } },
  COZY: { base: { cres: 0.5, lidT: 0.38, eyeW: 90, eyeH: 66, gby: 5, mCurve: 11, mW: 24 } },
  NODDING: { base: { cres: 0.14, lidB: 0 } },
  SMILE: { base: { cres: 0.2, lidB: 0 } },
  GIGGLING: { base: { lidT: 0.3, mOpen: 12, mW: 36, mCurve: 10 } },
  HAPPY: { base: { mCurve: 22, mW: 42 } },
  // tall, round and wide open: any squint on an eye this tall turns it into a loaf or a tooth
  EXCITED: {
    base: {
      eyeW: 82, eyeH: 96, eyeR: 30, cres: 0, lidT: 0, lidB: 0, gby: -6,
      mW: 50, mOpen: 18, mCurve: 10, mLip: 1, mCorner: 0.4,
    },
    L: { rot: 0 },
    R: { rot: 0 },
  },
  // laughter fills the arch out: a taller eye gives a rounder, thicker one
  LAUGHING: { base: { eyeH: 96, mW: 58, mOpen: 21, mLip: 1, mCorner: 0.4 } },
  ECSTATIC: { base: { eyeH: 106, mLip: 0.9, mCorner: 0.4 } },
  // love leans the arches toward each other
  FOND: { L: { rot: 12 }, R: { rot: -12 } },
  // a wink is one ordinary open eye and one shut into the house arch; a lid cut down to a sliver
  // is a dash that reads as a scratch
  WINK: { R: { cres: 0.85, lidT: 0, rot: 0 } },
  'WINK-v1': { L: { cres: 0.85, lidT: 0 } },
  'WINK-v2': { base: { cres: 0 }, R: { cres: 0.85, lidT: 0 } },
  'WINK-v3': { L: { cres: 0, rot: 0 }, R: { cres: 0.85, lidT: 0, rot: 0 } },
  'WINK-v4': { base: { mW: 40, mOpen: 10 }, L: { eyeW: 76, eyeH: 92, eyeR: 26 }, R: { chev: 0, cres: 0.85, lidT: 0 } },
  'TONGUE_OUT-v1': { L: { eyeW: 76, eyeH: 92, eyeR: 26 }, R: { chev: 0, cres: 0.85, lidT: 0 } },
  KISSING: {
    base: { chev: 0, cres: 0.5, lidT: 0.25, mW: 18, mOpen: 16, mRound: 0.85 },
    L: { rot: 12 },
    R: { rot: -12 },
  },
  // activity arches stand taller and tip outward, a springier pose than plain joy
  EATING: { base: { eyeH: 92 }, L: { rot: -6 }, R: { rot: 6 } },
  SINGING: { base: { eyeH: 94 }, L: { rot: -6 }, R: { rot: 6 } },
  PARTY: { base: { eyeH: 96 }, L: { rot: -8 }, R: { rot: 8 } },
  SMUG: { L: { lidT: 0.46, browA: -8 }, R: { lidT: 0.3, browY: -74 } },
  // devilish is the happy arch under angry brows: a grin with a plan, light rather than heavy
  DEVILISH: {
    base: { eyeW: 88, eyeH: 80, cres: 0.5, lidT: 0.3, lidB: 0, browOp: 0.9, browY: -58 },
    L: { lidA: 0, slant: 0, rot: 0, eyeR: 24, browA: 18 },
    R: { lidA: 0, slant: 0, rot: 0, eyeR: 24, browA: -18 },
  },
  PLEADING: { base: { eyeW: 94, eyeH: 100, mWob: 0.35, mW: 20 } },
  SHY: { base: { lidT: 0.08, browOp: 0.75, browY: -70, mW: 22 }, L: { browA: -8 }, R: { browA: 8 } },
  SIGHING: { L: { lidA: -6 }, R: { lidA: 6 } },
  MELANCHOLY: { L: { lidA: -8 }, R: { lidA: 8 } },
  SAD: { L: { lidA: -10 }, R: { lidA: 10 } },
  CRYING: { base: { mWob: 0.15 }, L: { lidA: -12 }, R: { lidA: 12 } },
  // a round wail, not a tent: the corners droop, the middle never peaks (a negative mCurve does)
  SOBBING: {
    base: { chev: 1, mWob: 0.25, mOpen: 20, mW: 34, mCurve: -4, mCorner: -0.25, browOp: 0 },
    L: { chevA: 90 },
    R: { chevA: -90 },
  },
  // the softer neutral: a smiling eye squinted from below, not a lid cut flat across the top
  'NEUTRAL-v1': { base: { lidT: 0, arcB: 0, cres: 0.12 } },
  WORRIED: { base: { mWob: 0.3 }, L: { lidA: -6 }, R: { lidA: 6 } },
  MORTIFIED: { base: { chev: 1 }, L: { chevA: 90 }, R: { chevA: -90 } },
  STRETCHING: { base: { cres: 0.5, lidT: 0.7, lidB: 0 } },
  YAWNING: { base: { cres: 0.5, lidT: 0.8, lidB: 0 } },
  SLEEPY: { L: { lidA: -4 }, R: { lidA: 4 } },
  EXHAUSTED: { base: { eyeH: 52, eyeR: 16, lidT: 0.5 }, L: { lidA: -10, rot: 0, eyeR: 16 }, R: { lidA: 10, rot: 0, eyeR: 16 } },
  DOZING: { base: { lidT: 0.74 } },
  SNOOZY: { L: { arcB: 0.5, lidT: 0.9 }, R: { lidT: 0.62 } },
  SLEEPING: { base: { arcB: 0.5, lidT: 0.9 } },
  SICK: { base: { mWob: 0.25 }, L: { lidA: -8 }, R: { lidA: 8 } },
  // queasy is uneven, drooping lids and a wobbling mouth: a wavy eye read as a pair of brows
  NAUSEOUS: {
    base: { cross: 0, squig: 0, eyeH: 74, lidT: 0.36, lidB: 0.08, mWob: 0.45, mW: 26, mCurve: -6 },
    L: { lidA: -8, lidT: 0.42 },
    R: { lidA: 6, lidT: 0.3 },
  },
  // angry stays cute: a pouting kitten, round eyes under a tipped lid, never a wedge. The
  // variants differ by mouth and by how much the cheeks push up, not by sharper eyes
  ANGRY: {
    base: { eyeW: 86, eyeH: 88, eyeR: 28, lidT: 0.24, lidB: 0.08, mW: 22, mCurve: -9, mOpen: 7, browY: -52 },
    L: { lidA: 13, rot: 0, browA: 16 },
    R: { lidA: -13, rot: 0, browA: -16 },
  },
  FURIOUS: {
    base: { eyeW: 88, eyeH: 80, eyeR: 26, lidT: 0.34, lidB: 0.06, browY: -44 },
    L: { lidA: 16, rot: 0, browA: 22 },
    R: { lidA: -16, rot: 0, browA: -22 },
  },
  // variants keyed `NAME-vN`, as the review sheets label them
  // a tilt past ~3 deg turns a rounded rect into a trapezoid at a glance
  'EXCITED-v1': { base: { eyeW: 80, eyeH: 96, eyeR: 28, lidT: 0, gby: -5 }, L: { rot: -3 }, R: { rot: 3 } },
  'SURPRISED-v2': { L: { rot: -3 }, R: { rot: 3 } },
  'CURIOUS-v2': { L: { slant: -0.05 }, R: { slant: -0.05 } },
  'EXCITED-v3': { base: { eyeW: 86, eyeH: 94, eyeR: 30, lidT: 0, gby: -5 } },
  // the browless glare: cheeks puffed up into the eyes from below. A squint (`cres`) under a
  // tipped lid is what makes a wedge, so the puff is the lower lid's bulge instead
  'ANGRY-v2': {
    base: { cres: 0, lidT: 0.24, lidB: 0.14, eyeW: 86, eyeH: 90, eyeR: 28, mCurve: -9, mW: 22, browOp: 0 },
    L: { lidA: 14, rot: 0 },
    R: { lidA: -14, rot: 0 },
  },
  // the "hmph": cheeks puffed into the eyes from below and a small pout instead of the slits
  'ANGRY-v1': {
    base: { eyeW: 86, eyeH: 84, eyeR: 26, lidT: 0.3, lidB: 0.14, mW: 30, mCurve: -9 },
    L: { lidA: 15, rot: 0 },
    R: { lidA: -15, rot: 0 },
  },
  // a "grr": a frown that trembles, not gritted teeth
  // the wheeze: one eye squeezed harder than the other, never a lid cut flat into a boat
  'LAUGHING-v2': { R: { cres: 0.9, lidT: 0.3, rot: -6 } },
  'ANGRY-v3': {
    base: { eyeW: 84, eyeH: 76, eyeR: 24, lidT: 0.32, mW: 32, mOpen: 10, mCurve: -6, mWob: 0.25, mTeeth: 0 },
    L: { lidA: 14, rot: 0 },
    R: { lidA: -14, rot: 0 },
  },
  // the snarl: bared teeth push the cheeks up, so the lower lids rise
  'FURIOUS-v1': {
    base: { tri: 0, chevA: 0, eyeW: 90, eyeH: 84, eyeR: 26, cres: 0, lidT: 0.3, lidB: 0.1, browOp: 1, browY: -44 },
    L: { lidA: 16, rot: 0, browA: 24 },
    R: { lidA: -16, rot: 0, browA: -24 },
  },
  'FURIOUS-v2': {
    base: {
      cres: 0, lidT: 0.34, lidB: 0, eyeW: 88, eyeH: 78, eyeR: 22, mCurve: -12, mW: 26, mOpen: 7, mCorner: 0,
      browOp: 1, browY: -46,
    },
    L: { lidA: 17, slant: 0, rot: 0, eyeR: 22, browA: 22 },
    R: { lidA: -17, slant: 0, rot: 0, eyeR: 22, browA: -22 },
  },
};

/** arch thickness by temperament: calm arches are thin and quiet, laughter's full */
const ARC_T: Record<string, number> = { calm: -0.35 };
const LAUGH = new Set(['GIGGLING', 'LAUGHING', 'ECSTATIC', 'PARTY']);
/** families and faces whose open mouth is a grin; the LAUGHING drive opens it further on the beat */
const GRIN = new Set(['joy', 'PARTY']);
const GRIN_OPEN = 22;

/** `tune` names the TUNE row to merge: the face's own name for a canonical, `NAME-vN` for a variant */
export function styleDef(name: string, family: string, d: EmotionDef, tune?: string): EmotionDef {
  const t = tune ? TUNE[tune] : undefined;
  const base = { ...d.base, ...t?.base };
  const L = d.L || t?.L ? { ...d.L, ...t?.L } : undefined;
  const R = d.R || t?.R ? { ...d.R, ...t?.R } : undefined;
  const eyes = [base, L, R].filter(Boolean) as Partial<EyeParams>[];

  for (const e of eyes) {
    delete e.star;
    delete e.sparkle;
  }

  base.arcT ??= LAUGH.has(name) ? 0.4 : ARC_T[family] ?? 0;

  if (!LOPSIDED.has(name)) {
    delete base.mSkew;
    delete base.mCornerA;
  }

  if (!BLUSH_FACES.has(name)) for (const e of eyes) delete e.blush;

  if (!BROW_FAMILIES.has(family) && !BROW_FACES.has(name)) {
    for (const e of eyes) delete e.browOp;
    base.browOp = 0;
  }

  // a brow is on or off at rest; face.ts hides the low alphas, so a half brow would vanish
  for (const e of eyes) if (e.browOp !== undefined && e.browOp > 0.02 && e.browOp < 0.8) e.browOp = 0.85;

  // a swap is all or nothing: half of one is a ghost of the eye with a symbol over it
  for (const e of eyes) {
    for (const k of SHAPE_SWAPS) {
      const v = e[k];
      if (v !== undefined && v > 0.02 && v < 1) e[k] = v > 0.3 ? 1 : 0;
    }
  }

  const swapped = SHAPE_SWAPS.some((k) => eyes.some((e) => (e[k] ?? 0) > 0.3));
  if (!swapped) {
    for (const side of [L, R]) {
      const w = side?.eyeW ?? base.eyeW ?? EYE_BASE.eyeW;
      const h = side?.eyeH ?? base.eyeH ?? EYE_BASE.eyeH;
      const r = side?.eyeR ?? base.eyeR ?? EYE_BASE.eyeR;
      const cap = Math.round(ROUND_MAX * Math.min(w, h));
      if (r > cap) (side ?? base).eyeR = cap;
    }
  }

  // teeth are a band cut from the opening, and the hairline of lip left above it reads as a
  // bucket's rim; an open laugh says "wide" with a tongue instead
  if ((base.mTeeth ?? 0) > 0) {
    if (family !== 'anger') base.mTongue = Math.max(base.mTongue ?? 0, 0.45);
    base.mTeeth = 0;
  }

  // a taper pinches the opening into a point: a pear on a round jaw, a lens with two sharp
  // tips on a yawn
  base.mTaper = 0;

  // a mouth the renderer strokes as a line (face/mouth.ts `opens`) gets the house weight and width
  const open = base.mOpen ?? MOUTH_BASE.mOpen;
  const w0 = base.mW ?? MOUTH_BASE.mW;
  const shaped = (base.mRound ?? 0) > 0.15 || (base.mTeeth ?? 0) > 0.15 || (base.mTongue ?? 0) > 0.15;
  if (!shaped && open < 18 && !(w0 < 26 && open >= 12)) {
    if (open < MOUTH_STYLE.line) base.mOpen = MOUTH_STYLE.line;
    const curve = base.mCurve ?? MOUTH_BASE.mCurve;
    const k = Math.min(1, Math.abs(curve) / MOUTH_STYLE.smileFull);
    const wf = w0 < MOUTH_STYLE.dotW ? w0 : Math.max(MOUTH_STYLE.minW, w0);
    const w = Math.round(wf * (1 + (curve > 0 ? MOUTH_STYLE.smileWiden : MOUTH_STYLE.frownWiden) * k));
    base.mW = w;
    const cap = w * (curve > 0 ? MOUTH_STYLE.curveMax : MOUTH_STYLE.frownMax);
    if (Math.abs(curve) > cap) base.mCurve = Math.sign(curve) * cap;
  } else if ((family === 'anger' || family === 'sadness') && (base.mRound ?? 0) <= 0.15) {
    // an open angry or wailing mouth is a shout with its corners down (an upturned D), never a
    // pear: narrower than about two and a half heights, the arch closes into a bell
    base.mCorner = Math.min(base.mCorner ?? 0, -0.6);
    if (open >= 18) base.mW = Math.max(w0, Math.round(open * 2.6));
  } else if (GRIN.has(family) || GRIN.has(name)) {
    // an open mouth on a happy face is a wide D grin, never an "o": corners up, a flat top
    if ((base.mRound ?? 0) <= 0.15) {
      const toothy = (base.mTeeth ?? 0) > 0.15 || (base.mTongue ?? 0) > 0.15;
      if (!toothy && open > GRIN_OPEN) base.mOpen = GRIN_OPEN;
      const o = base.mOpen ?? open;
      // about twice as wide as deep: a deeper jaw on a plain grin reads as a tongue, not a laugh
      base.mW = Math.max(w0, Math.round(o * (toothy ? 3.3 : 3.6)));
      base.mLip = toothy ? Math.max(base.mLip ?? 0, 0.9) : 0.45;
      base.mCorner = Math.max(base.mCorner ?? 0, 0.35);
    }
  }

  const out: EmotionDef = { ...d, base };
  if (L) out.L = L;
  if (R) out.R = R;
  if (t?.fx) out.fx = t.fx;
  if (out.fx === 'sparkle') delete out.fx;
  return out;
}
