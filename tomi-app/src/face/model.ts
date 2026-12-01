/**
 * The face's numbers, as data: face/life.ts and face/face.ts read every constant below rather
 * than holding literals of their own.
 *
 * Everything here is JSON-serialisable: numbers, arrays of numbers, arrays of strings, and
 * plain objects. No functions, no `Math.random`, no imports. A `[min, max]` pair always means
 * "drawn uniformly inside this range"; anything named `*S` is seconds and `*Ms` milliseconds.
 *
 * `as const` throughout, so a wrong key is a type error at the point of use rather than an
 * `undefined` in a draw path.
 */

/**
 * Blinking.
 *
 * A blink is a **cluster** of one to three closures,
 * each with its own shape drawn from `shapes`, laid out end to end with a gap between them,
 * and sampled twice with one eye trailing the other. Which cluster you get is a weighted roll
 * biased by the pose — heavy lids blink slowly, often and deeply; a jittery face blinks fast
 * and repeatedly — which is how the whole catalogue gets emotion-appropriate blinking with no
 * emotion named anywhere in face/life.ts.
 */
export const BLINK = {
  /** one closure's shape. `depth` is peak lid coverage, 0..1 */
  shapes: {
    quick: { closeMs: [44, 66], holdMs: [0, 0], openMs: [74, 114], depth: [0.74, 0.94] },
    normal: { closeMs: [66, 96], holdMs: [12, 56], openMs: [120, 190], depth: [1, 1] },
    /** the second closure of a double: shorter, and not quite as deep */
    second: { closeMs: [54, 80], holdMs: [0, 0], openMs: [92, 140], depth: [0.86, 1] },
    heavy: { closeMs: [108, 162], holdMs: [70, 260], openMs: [190, 310], depth: [1, 1] },
  },
  /** which shape each closure of a cluster uses, in order */
  clusters: {
    quick: ['quick'],
    normal: ['normal'],
    double: ['normal', 'second'],
    triple: ['normal', 'quick', 'quick'],
    heavy: ['heavy'],
  },
  /**
   * Cluster choice: one uniform roll against these cumulative thresholds, in this order.
   * Anything above the last is `normal`.
   */
  pick: ['quick', 'double', 'triple', 'heavy'],
  pickAt: { quick: 0.14, double: 0.32, triple: 0.37, heavy: 0.45 },
  /** how the pose moves those thresholds; `drowsy` and `agitated` are each 0..1 */
  pickBias: {
    quick: { agitated: 0.16, drowsy: -0.1 },
    double: { agitated: 0.2, drowsy: -0.1 },
    triple: { agitated: 0.1, drowsy: 0 },
    heavy: { agitated: 0, drowsy: 0.34 },
  },
  /** a `normal` closure is partial this often, and this deep when it is */
  partial: { chance: 0.16, depth: [0.78, 0.9] },
  /** extra hold on a heavy closure at full drowsiness, ms */
  heavyDrowsyHoldMs: 260,
  /** gap after the previous closure has fully *reopened*, before the next one starts */
  gapMs: [24, 78],
  /** how far one eye trails the other; the sign is a coin flip per cluster */
  eyeLagMs: [6, 40],
  /** how long until the next cluster may be triggered, before the pose modifiers */
  intervalMs: [4300, 10700],
  /** the interval shrinks by this fraction at full drowsiness / full agitation */
  intervalDrowsy: 0.44,
  intervalAgitated: 0.3,
  /** …and never below this */
  intervalFloorMs: 900,
  /** how the pose is read: upper-lid coverage above `drowsyFrom`, jitter times `agitatedK` */
  drowsyFrom: 0.42,
  drowsySpan: 0.4,
  agitatedK: 3.2,
  /**
   * The two halves of a closure are different curves, and deliberately:
   * `1 − (1 − p)²` decelerates into the shut position, because a lid is a mass being
   * stopped and a linear ramp reads as a wipe; the reopening is a smoothstep.
   */
  curve: { closing: 'decelerate', opening: 'smoothstep' },
  /** the face does not blink while it is holding one of these */
  suppressedBy: ['SLEEPING', 'SNOOZY'],
} as const;

/**
 * Breathing.
 *
 * An asymmetric respiration curve — short in, long out, with a pause at each end — whose rate
 * wanders, deepens in sleep and goes fast and shallow when the face is agitated. It replaced
 * one sine at a fixed rate with a hard 2× for sleep.
 */
export const BREATH = {
  /** resting rate in cycles per second, redrawn every `driftS` seconds */
  rateHz: [0.13, 0.2],
  driftS: [5, 16],
  /** the curve's phase boundaries: inhale to, hold to, exhale to. The rest is a pause */
  phase: { inhaleTo: 0.34, holdTo: 0.42, exhaleTo: 0.9 },
  /** the curve's mean over one cycle, so the head oscillates about where it sits */
  mean: 0.48,
  /** head displacement, px, awake and asleep */
  ampPx: 3,
  ampSleepPx: 6.4,
  /** modifiers, each applied to the 0..1 pose signals */
  drowsyAmp: 0.55,
  agitatedAmp: -0.35,
  agitatedRate: 0.7,
  drowsyRate: -0.3,
  sleepRate: 0.55,
  /** the mouth rides the same breath, at this many px per unit of the curve */
  mouthPx: 2.4,
  /** time constants for the rate and amplitude follows, s */
  smoothS: { rate: 1.4, amp: 1.2 },
  /** upper-lid coverage above which the pose reads as low arousal */
  drowsyFrom: 0.4,
  drowsySpan: 0.4,
  agitatedK: 3,
} as const;

/**
 * Postural sway: two slow incommensurate cycles rather than one, because a single sine at
 * eight seconds is a rock rather than a person — and the beat between two never repeats
 * inside a session. Each entry is `[rad/s, px]`.
 */
export const SWAY = {
  x: [[0.48, 1.5], [0.19, 0.9]],
  y: [[0.31, 0.7]],
  yPhase: 1.9,
  /** zero: a sleeping head holds where it was and only breathes */
  sleepRate: 0,
} as const;

/**
 * Micro-saccades: the fixational drift and the small jumps that mean the gaze is never still.
 *
 * Strictly separate from the macro saccade in `core/loop.ts` and from the deliberate `GB`
 * bias — see the long note on `microX` in face/life.ts for why the overlay layer depends on
 * that distinction. The amplitude is capped below two logical px, a fifth of a cell at the
 * default 64 columns, so it reads as an eye that will not sit still and never as a glance.
 */
export const MICRO = {
  /** a new fixation target every this many seconds */
  intervalS: [0.24, 0.9],
  /** peak amplitude of one jump, px, x and y */
  ampPx: [1.7, 1.1],
  /** approach time constant, s: fast enough to be a jump, slow enough not to alias */
  approachS: 0.03,
  /** ocular tremor, `[rad/s, px]` each — well under a pixel, so a coarse grid loses it */
  tremor: [[41, 0.05], [67, 0.03]],
  /** how long the whole term takes to fade out when the face falls asleep, s */
  fadeS: 0.4,
} as const;

/**
 * Where the parts of the face are, in the logical 480×270 frame.
 *
 * Horizontal eye separation is `EYE_DX` in the generated face/emotion-data.ts and stays
 * there, because it came from the prototype and the two must not disagree.
 */
export const ANCHORS = {
  frame: [480, 270],
  /** the point the head rotates about */
  headCx: 240,
  headCy: 135,
  /** eye centres sit at `240 ± EYE_DX` at this height */
  eyeCy: 105,
  /** how much of the gaze the eye body follows */
  gazeEye: 0.3,
  /** mouth centre, and how much of the gaze it follows */
  mouthCx: 240,
  mouthCy: 182,
  mouthGaze: 0.15,
} as const;

/**
 * The whole mouth, stroke included, scaled by how large the face is on screen (`faceV.k`, CSS px
 * per logical px): at 1 a resting smile is a tick on a phone, while a desktop face is already
 * big enough that an open mouth at the phone's scale crowds the eyes. 360–430 px phones sit at
 * k 0.69–0.83, a 900 px tall desktop at 1.73.
 */
const MOUTH_SCALE = { phone: 1.25, desk: 1.1, kPhone: 0.85, kDesk: 1.7 } as const;

/** a fixed k for review sheets, which must not depend on the window they were opened in; 0 = live */
export const MOUTH_PIN = { k: 0 };

export function mouthScaleAt(k: number): number {
  const t = Math.min(1, Math.max(0, (k - MOUTH_SCALE.kPhone) / (MOUTH_SCALE.kDesk - MOUTH_SCALE.kPhone)));
  return MOUTH_SCALE.phone + (MOUTH_SCALE.desk - MOUTH_SCALE.phone) * t;
}

/*
 * House style for the eyes — the rules every pose is drawn and tuned to:
 *
 *  - one smooth outline per eye, never a hard corner or a cusp: lids meet the body in fillets,
 *    the happy ∩ and the resting ∪ are thick arcs with round caps;
 *  - eyes big, wide-set and low, the mouth small, soft and close under them (baby schema);
 *  - nothing drawn inside an eye — no pupil, no glint; the shape alone carries the feeling;
 *  - expression comes from lids, arches and tilt first, brows only where they carry the reading;
 *  - poses morph continuously: every parameter is a weight on a field, not a switch;
 *  - a blink squashes the eye into a slit and back, it does not wipe it away;
 *  - cheeks are a soft flush and rare.
 */
export const EYE_STYLE = {
  /** `cres` at which the ∩ arch is complete; the first half of it squints the eye from below */
  cresFull: 0.5,
  /** `arcB` at which the ∪ arch is complete; the first half of it sags the upper lid */
  arcFull: 0.5,
  /** height of a fully blinked eye, px — a slit, not nothing */
  slitPx: 8,
  /**
   * ∩/∪ arch half-thickness as a share of the eye's short side, and its floor in px: an 84 px
   * eye draws a ~17 px stroke. Much heavier, a third of the eye's width at 0.15, and the band
   * dwarfs any mouth under it.
   */
  arcK: 0.1,
  arcMin: 5,
} as const;

/** the thinnest stroke an eye paints, px: an arch at its floor, and every symbol that stands in for an eye */
export const EYE_LINE = 2 * EYE_STYLE.arcMin;

/**
 * The brow, as the geometry a renderer needs rather than as a pose out of the catalogue.
 *
 * `browY` is a spring param and lives in the emotion data; these five numbers are what the
 * *drawing* in `face/face.ts` does with it.
 *
 * The affine is `browY · k + lift`, then a clamp. A plain scale was tried first and is wrong:
 * the factor that brings a resting brow close to the eye also collapses the top of the range,
 * and a raised brow that lands one cell from the neutral one has stopped being raised. `k`
 * spends 16 % of the spread and `lift` takes the rest as a constant, so the *differences*
 * between faces survive nearly intact while every brow moves down.
 */
export const BROW = {
  /** multiplier on the catalogue's `browY` */
  k: 0.84,
  /** px added after the scale; negative is upward */
  lift: -2.5,
  /** half-span as a fraction of `eyeW`: the brow is 0.6·eyeW long, where it used to be 0.8 */
  half: 0.3,
  /** stroke width, px: the eye's own floor, or a brow reads paler than the eye under it */
  w: EYE_LINE,
  /** how far the middle of the brow arches above its ends, px */
  bow: 2.5,
  /**
   * The floor, in px, between the bottom of the brow and the top of the **painted** eye.
   *
   * One grid cell: the 480 px frame is drawn in 64 columns, so a gap under 7.5 px is not a
   * thin gap, it is none — the two average into one cell and brows stop existing as a feature.
   * Measured against the painted eye rather than the geometric one because `lidT` cuts the eye
   * from above and that headroom is real: the catalogue already spends it, and ANGRY and
   * FURIOUS sit 11–17 px inside the eye's box and read exactly as they should.
   */
  minGap: 480 / 64,
} as const;

/**
 * The cheeks, in the eye's own frame: a soft oval under the outer half of the eye.
 */
export const BLUSH = {
  /** outward shift from the eye's centre, px */
  dx: 14,
  /** below the eye's bottom edge, px */
  gap: 13,
  /** radii at full intensity, px */
  rx: 17,
  ry: 9,
  /** peak opacity of the innermost layer */
  alpha: 0.95,
} as const;

/**
 * House rule for the mouth, so eyes and mouth read as drawn by one hand.
 *
 * A shut mouth is stroked at `line` px before `mouthScaleAt` (1.1–1.25), which lands it at
 * 0.65–0.75 of an 84 px eye's arch stroke. Smiles widen with their curve: `mW` gains up to
 * `smileWiden` of itself at `smileFull` of `mCurve`, so a broad grin spans about one eye
 * (HAPPY ≈ 0.9 eyeW painted) while a resting smile stays near half of one. Frowns widen less,
 * and no line bends deeper than `curveMax`·mW (`mCurve` units) — a frown `frownMax`·mW, or a
 * short thick frown reads as a ^ rather than a pout. A line shorter than `minW` is a pill
 * under two solid boxes; below `dotW` the face asked for a dot and keeps it.
 */
export const MOUTH_STYLE = {
  line: 10,
  smileWiden: 0.45,
  frownWiden: 0.35,
  smileFull: 22,
  curveMax: 0.4,
  frownMax: 0.26,
  minW: 28,
  dotW: 14,
} as const;
