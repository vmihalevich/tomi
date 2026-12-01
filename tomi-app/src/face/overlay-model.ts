import type {
  FaceBias, FaceView, OverlayDef, OverlayId, OverlayInst, OverlayQuery,
} from './overlay-types';

/**
 * The overlay layer's numbers and behaviour-as-data, stated once and read by everything.
 *
 * `overlays.ts` carries no gate and no bias closure. It states each element's
 * geometry, its painter and its hint; `GATE` and `BIAS` below state what it does to the face
 * and what the face does to its clock, and `compileGate`/`compileBias` turn those rows into the
 * functions the frame calls. The catalogue's `gate` and `bias` fields are *filled in from this
 * table at module load*. There is one description of a gate in this project and the app runs on
 * it.
 *
 * ## The grammar
 *
 * Every gate and every bias in the layer fits one shape — a handful of shared named gates, and
 * the rest are those forms with other coefficients:
 *
 *     Expr   = product of Sum
 *     Sum    = [when signal ≷ cut, else 0] · clamp(c + Σ Term)
 *     Term   = k · transform(source) / d
 *     source ∈ signal | live(overlayId) | sin/cos(phase|age) | ramp(phase) |
 *              curve(name) | named gate | a nested Expr
 *
 * A gate is one `Expr` and an empty one means "always 1". A bias is one `Expr` per `FaceBias`
 * field. That is enough for every row, including the four that look like exceptions:
 *
 *  - `sun`'s squint budget — a nested `Expr` for the room left on the lids, another for how
 *    much tinted glass is in the way, multiplied;
 *  - `wipe_screen`'s `eyeHide` — a nested `Expr` for where the cloth is, absolute-valued;
 *  - `shiver`'s tremble — an oscillator on the *ungated* clock times an affine on the jitter;
 *  - `melting`'s lids standing down under a `sun` — an affine on a sibling's intensity.
 *
 * ## Two things that are load-bearing and easy to get wrong
 *
 *  - **`lookUp`/`lookX`, never `gazeUp`/`gazeX`.** The first pair is the deliberate look; the
 *    second has the idle saccade folded in. The saccade swings ±6 px every couple of seconds,
 *    which is the same order as a glance, so a thought bubble gated on `gazeUp` stutters on a
 *    face that is doing nothing. See `FaceView.lookUp`.
 *  - **The phase is gated and accumulated** (`phase += dt · gate`), not computed from the
 *    clock. That is what makes a pause resumable: a dream freezes where it was and drifts on from there. `age`
 *    is the ungated clock, in **milliseconds**, for the things that must not pause.
 */

// ---- the constants the layer's other modules read -------------------------------------

/** seconds to fade in and out when an element's row does not say. `overlay-state.ts` */
export const FADE_DEFAULT = 0.3;
/** below this intensity a released element is skipped entirely */
export const LIVE_EPS = 0.002;
/** below this a released element is considered gone and its clocks reset */
export const RESET_EPS = 0.004;

/** how many elements may be live at once — a bound on draw cost and on visual noise */
export const MAX_ACTIVE = 4;

/**
 * The box a side element has to keep out of.
 *
 * The eyes sit at (240 ± 56, 105) and the widest emotion in the catalogue is 96 × 104, so the
 * right eye can reach x 344 and can span y 53..157. An element that means to cross it hides the
 * eyes honestly through `eyeHide`; painting over them is not an option, because the glow pass
 * blooms a teal outline through anything opaque laid on top.
 */
export const EYE_KEEPOUT = { x: 344, top: 53, bottom: 157 } as const;

/**
 * The grid's cell, and the smallest thing that exists on it.
 *
 * 480 logical pixels over 64 columns. Anything narrower than one cell is not small on screen,
 * it is *absent* — five separate defects in this layer were arithmetically correct and
 * invisible, and every one of them measured under 7.5 px in the direction that mattered.
 * `MIN_CELLS` is the floor a moving thing has to clear to read as moving rather than as
 * shimmering.
 *
 * `face/gesture.ts` declares the same two numbers privately for its head-gesture assert. That
 * is one copy too many and the fix is one import; it is not this module's file to change.
 */
export const CELL_PX = 480 / 64;
export const MIN_CELLS = 1.15;

/**
 * How `FaceBias` contributions combine, and the one budget that is not a sum.
 *
 * Everything is added, so two elements that both squint really do squint more — except
 * `eyeHide`, where the largest wins, because two things in front of the eyes do not hide them
 * twice.
 *
 * **`lidT + lidB` is capped, and that cap belongs here rather than in the elements.** The top
 * lid covers down to `eyeH(lidT − 0.5)` from the eye's centre and the bottom lid up to
 * `eyeH(0.5 − lidB)`, so the two meet at `lidT + lidB = 1` and there is no eye left. Three
 * separate defects were the same arithmetic: `sun` on SQUINTING took the pair to 1.02 and the
 * eye band's measured ink went to **0 of 255** with the ground at 10 — a face darker than the
 * air around it; `melting` + `sun` closed EXHAUSTED's eyes; a gust took RELIEVED's last
 * readable crescent.
 *
 * Each of those was fixed in the element, and that was the wrong level. An element computes its
 * room from the *emotion's* lids and cannot see the other elements, because the contributions
 * are summed afterwards — so `gloom` + `flash` + `lightning` + `wind` + `shiver`, which is a
 * legal set under the slot rules, asks for 1.00 of lid before the emotion has contributed
 * anything at all. `lightning` and `flash` are the worst of it: their squints come off a flash
 * curve, they are gone in a tenth of a second, and that is exactly why nobody caught them.
 *
 * So the sum is clamped at the point of summation, where the whole picture is known:
 *
 *     lidRoom(lidT, lidB) = max(0, LID_BUDGET − lidT − lidB)
 *
 * against the emotion's own lids, and the positive lid contributions are scaled to fit it.
 * 0.88 leaves an eighth of the eye's height — about 8 px on SQUINTING's 70 px eye, so a cell
 * and a bit, which is the least that reads as open. A face with open eyes has all the room in
 * the world and is untouched.
 */
export const BIAS_SUM = {
  fields: ['lidT', 'lidB', 'blush', 'browY', 'headX', 'headY', 'headRot', 'eyeHide'],
  sum: ['lidT', 'lidB', 'blush', 'browY', 'headX', 'headY', 'headRot'],
  max: ['eyeHide'],
  budget: { fields: ['lidT', 'lidB'], cap: 0.88 },
} as const;

/** the cap in `BIAS_SUM.budget`, for the two places that do the arithmetic */
const LID_BUDGET = BIAS_SUM.budget.cap;

/** How much room the lids have left before the eye is shut, given the emotion's own lids. */
export const lidRoom = (lidT: number, lidB: number): number =>
  Math.max(0, LID_BUDGET - lidT - lidB);

/**
 * How `FaceView` is derived from the springs the renderer reads.
 *
 * Off the springs' current positions, never their targets: an overlay gated on the target
 * reacts the instant an emotion is requested and runs a quarter-second ahead of the face
 * anybody can see. The blink is folded into the lids for the same reason the renderer folds it
 * in — to an overlay, a blinking eye is a shut one — and it comes from `life.ts` rather than
 * being recomputed, so the two eyes' lead and trail are the ones actually on screen.
 */
export const FACE_VIEW = {
  /** the blink's share of the lower lid — the bottom lid rides a blink less than the top */
  blinkLidB: 0.7,
  /** px of gaze per unit of normalised pitch, and the sideways divisor */
  gazePitchPx: 8,
  gazeSidePx: 10,
  /** the saccade limits are ±11 / ±6; a deliberate bias may push a little past them */
  clamp: 1.4,
  /** `closed` = min(1, lidT + lidB·w + crescent·w) */
  closedLidB: 0.6,
  closedCres: 0.55,
} as const;

/**
 * Particle pool sizes: 14 pools, every one allocated at module load and recycled by index.
 * Nothing in the overlay layer allocates on a frame.
 */
export const POOLS = {
  rain: 46,
  snow: 26,
  confetti: 30,
  leaves: 14,
  stars: 30,
  notes: 7,
  bubbles: 12,
  song: 9,
  gloomSteps: 7,
  roadPosts: 8,
  meltDrips: 5,
  gusts: 14,
  glassSpecks: 15,
} as const;

/**
 * The three named curves, as parameters. The bodies stay in code — they are three short
 * functions, and a step table is data while `x*x*(3-2x)` is not.
 *
 * `flash` and `bolt` are step ladders over a period: the first entry whose bound the cycle is
 * under wins, and anything past the last bound is dark. They are separate because the events
 * are: lightning is a storm that keeps happening, a flash is one bang — shorter, harder, with
 * a longer wait after it.
 *
 * `gust` is `sin` to the fourth, so a gust is mostly lull with a shove in it. A plain sine is
 * mostly shove, and a wind that never lets up is a wind nobody can see arriving.
 */
export const CURVES = {
  flash: { period: 3.6, steps: [[0.05, 1], [0.1, 0.35], [0.17, 0.8], [0.28, 0.15]] },
  bolt: { period: 4.2, steps: [[0.07, 1], [0.13, 0.25], [0.22, 0.75], [0.34, 0.18]] },
  gust: { f: 0.62, base: 0.14, amp: 0.86, power: 4 },
} as const;

type CurveName = keyof typeof CURVES;

/**
 * The one element in the layer with an **end state**, and the numbers that decide when.
 *
 * `wipe_screen` takes fifteen specks off the glass and they stay off, which is what makes
 * `clean_screen` an act rather than a loop and why that act runs `laps: 1`. Speck `i` is gone
 * once the cloth has passed its share of the turns, so the last one goes at `turns` exactly:
 *
 *     clean at  turns · 2π / rate  seconds of the element's clock
 *              = 3 · 2π / 1.5 = 12.566 s
 *
 * Published because the *act's length* has to clear that number and nothing was checking. The
 * act's own doc-comment said "three turns is 12.6 s and this act runs 12.4: it ends on the
 * frame the glass comes clean" — arithmetic in prose, and wrong by 166 ms, which left one speck
 * at 0.89 px of radius on the last frame. The painter and the assertion now read the same three
 * numbers, so the claim is checkable instead of asserted.
 */
export const GLASS = { specks: POOLS.glassSpecks, turns: 3, rate: 1.5 } as const;

/** How gone speck `i` is, 0..1, after `wiped` turns of the cloth. */
export const speckGone = (wiped: number, i: number): number =>
  Math.min(1, Math.max(0, (wiped * GLASS.specks) / GLASS.turns - i));

/**
 * Seconds of the element's clock before the glass is clean.
 * @public the glass-cleaning act's beats must sum above this (face/choreography.ts)
 */
export const GLASS_CLEAN_S = (GLASS.turns * Math.PI * 2) / GLASS.rate;

/** Step-ladder curve from `CURVES`, 0..1, off a phase in seconds. */
export function stepCurve(name: 'flash' | 'bolt', phase: number): number {
  const { period, steps } = CURVES[name];
  const cyc = phase % period;
  for (const [bound, v] of steps) if (cyc < bound) return v;
  return 0;
}

/** How hard the wind is blowing this instant, 0..1. Read by both the draw and the bias. */
export function gustOf(phase: number): number {
  const { f, base, amp } = CURVES.gust;
  const s = Math.sin(phase * f);
  const s2 = s * s;
  return base + amp * s2 * s2;
}

// ---- the grammar ----------------------------------------------------------------------

/**
 * Everything a gate or a bias may read off the face.
 *
 * `heat` is derived rather than stored: `min(1, max(blush, shake · 2.2))` — a flush *or* a
 * tremble, whichever is stronger, and the reason one drawing can be a temperature over SICK
 * and steam over FURIOUS. The angry half of the catalogue does not blush at all (ANNOYED,
 * GRUMPY, INDIGNANT, ANGRY, SEETHING and FURIOUS all measure 0.00) and the furious end of it
 * trembles at 0.22, so the tremble is the only signal there is. `fever` was on the blush alone
 * and the headless gate table reported `boil_over` as a prop that never changed state through
 * all six beats — a claim about the layer that only a measurement could falsify.
 */
type Signal =
  | 'gazeX' | 'gazeY' | 'gazeUp' | 'lookUp' | 'lookX' | 'lidT' | 'lidB' | 'closed'
  | 'blush' | 'mouthOpen' | 'mouthCurve' | 'shake' | 'emotionMs' | 'heat';

type BiasField = 'lidT' | 'lidB' | 'blush' | 'browY' | 'headX' | 'headY' | 'headRot' | 'eyeHide';

type Src =
  /** a constant */
  | { readonly c: number }
  /** a quantity read off the live face */
  | { readonly s: Signal }
  /** another element's intensity, 0..1 — never a boolean, so an interaction fades in */
  | { readonly live: OverlayId }
  /**
   * an oscillator. `of: 'phase'` is the gated clock in seconds (the default), `of: 'age'` the
   * ungated one in **milliseconds**; `tau` multiplies the frequency by 2π so a row can say
   * cycles per second instead of radians
   */
  | { readonly osc: 'sin' | 'cos'; readonly f: number; readonly of?: 'phase' | 'age'; readonly tau?: true }
  /** `min(1, clock / k)` — a saturating run-up, the shape frost and mercury and dread share */
  | { readonly ramp: number; readonly of?: 'phase' | 'age' }
  /** one of the named curves */
  | { readonly curve: CurveName }
  /** one of the named gates */
  | { readonly gate: GateName }
  /** a nested product-of-sums */
  | { readonly expr: Expr };

/**
 * One addend. The transforms are applied in a fixed order, so a row reads left to right:
 *
 *     v = src ; if at: max(0, v − at) ; if abs: |v| ; if inv: 1 − v ; if k: v·k ; if d: v/d
 */
interface Term {
  readonly src: Src;
  readonly k?: number;
  readonly d?: number;
  /** `max(0, v − at)` — measure from a floor, not from zero */
  readonly at?: number;
  readonly abs?: true;
  readonly inv?: true;
}

export interface Sum {
  /** the constant part */
  readonly c?: number;
  readonly t?: readonly Term[];
  /** `Math.max(lo, ·)` */
  readonly lo?: number;
  /** `Math.min(hi, ·)` */
  readonly hi?: number;
  /** a threshold on a face signal: fails and the whole sum is 0, which stops a clock dead */
  readonly when?: { readonly s: Signal; readonly op: '>' | '>=' | '<' | '<='; readonly v: number };
}

/** A product of sums. Empty means 1 — for a gate, "always on". */
export type Expr = readonly Sum[];

type BiasSpec = { readonly [F in BiasField]?: Expr };

// ---- the interpreter ------------------------------------------------------------------

/** `heat`: a flush *or* a tremble, whichever is stronger. Read by two gates and two draws. */
export const heatOf = (v: FaceView): number =>
  Math.min(1, Math.max(v.blush, v.shake * 2.2));

function signal(v: FaceView, s: Signal): number {
  return s === 'heat' ? heatOf(v) : v[s];
}

interface Ctx {
  v: FaceView;
  i: OverlayInst;
  q: OverlayQuery;
}

function srcOf(src: Src, x: Ctx): number {
  if ('c' in src) return src.c;
  if ('s' in src) return signal(x.v, src.s);
  if ('live' in src) return x.q.live(src.live);
  if ('curve' in src) {
    return src.curve === 'gust' ? gustOf(x.i.phase) : stepCurve(src.curve, x.i.phase);
  }
  if ('gate' in src) return evalExpr(GATES[src.gate], x);
  if ('expr' in src) return evalExpr(src.expr, x);
  if ('ramp' in src) {
    const clock = src.of === 'age' ? x.i.age : x.i.phase;
    return Math.min(1, clock / src.ramp);
  }
  // an oscillator
  const clock = src.of === 'age' ? x.i.age : x.i.phase;
  const arg = clock * src.f * (src.tau ? Math.PI * 2 : 1);
  return src.osc === 'cos' ? Math.cos(arg) : Math.sin(arg);
}

function termOf(t: Term, x: Ctx): number {
  let v = srcOf(t.src, x);
  if (t.at !== undefined) v = Math.max(0, v - t.at);
  if (t.abs) v = Math.abs(v);
  if (t.inv) v = 1 - v;
  if (t.k !== undefined) v *= t.k;
  if (t.d !== undefined) v /= t.d;
  return v;
}

function evalExpr(e: Expr, x: Ctx): number {
  let out = 1;
  for (const sum of e) {
    if (sum.when) {
      const sv = signal(x.v, sum.when.s);
      const ok = sum.when.op === '>' ? sv > sum.when.v
        : sum.when.op === '>=' ? sv >= sum.when.v
          : sum.when.op === '<' ? sv < sum.when.v
            : sv <= sum.when.v;
      if (!ok) return 0;
    }
    let v = sum.c ?? 0;
    if (sum.t) for (const t of sum.t) v += termOf(t, x);
    if (sum.lo !== undefined) v = Math.max(sum.lo, v);
    if (sum.hi !== undefined) v = Math.min(sum.hi, v);
    out *= v;
  }
  return out;
}

/** Build the runtime gate for one row. `undefined` for an empty spec — the contract's "always 1". */
export function compileGate(e: Expr): OverlayDef['gate'] {
  if (!e.length) return undefined;
  const x: Ctx = { v: null as unknown as FaceView, i: null as unknown as OverlayInst, q: null as unknown as OverlayQuery };
  return (v, q) => {
    x.v = v;
    x.q = q;
    // `stepOverlays` hands the gate the instance it is stepping; a gate that reads a clock is
    // reading its own, and the only caller sets both a frame before this runs
    x.i = gateInst;
    return evalExpr(e, x);
  };
}

/**
 * The instance a gate is being evaluated for.
 *
 * `OverlayDef.gate` takes `(view, query)` and no instance, because when the contract was
 * written no gate read a clock — and none does today either. It is threaded here rather than
 * changed in the contract so that a future gate reading its own phase cannot silently read
 * somebody else's; `stepOverlays` sets it immediately before the call.
 */
let gateInst: OverlayInst = {
  id: 'tear', intensity: 0, target: 0, phase: 0, age: 0, gate: 1, s0: 0, s1: 0,
};

export const setGateInst = (i: OverlayInst): void => {
  gateInst = i;
};

/**
 * Build the runtime bias for one row.
 *
 * The returned object is reused between frames on purpose. `stepOverlays` reads the fields and
 * adds them straight into the accumulator without keeping the object, and this file's whole
 * cost discipline is that a live overlay costs no allocation — the closures it replaces were
 * each building a fresh literal every frame per active element.
 */
export function compileBias(spec: BiasSpec): OverlayDef['bias'] {
  const fields = Object.keys(spec) as BiasField[];
  if (!fields.length) return undefined;
  const out: FaceBias = {};
  const x: Ctx = { v: null as unknown as FaceView, i: null as unknown as OverlayInst, q: null as unknown as OverlayQuery };
  return (v, i, q) => {
    x.v = v;
    x.i = i;
    x.q = q;
    for (const f of fields) out[f] = evalExpr(spec[f] as Expr, x);
    return out;
  };
}

// ---- the named gates -------------------------------------------------------------------

type GateName = 'gazeUp' | 'lidsLow' | 'eyesShut' | 'mouth' | 'effort' | 'sweep';

/**
 * The shared gates.
 *
 * `mouth` floors at zero, which is what separates it from the gates that merely speed up:
 * `notes` never stops, because music is in the room whether or not you sing along, but `song`
 * is *made* by the mouth and a shut mouth makes none.
 */
export const GATES: Record<GateName, Expr> = {
  gazeUp: [{ when: { s: 'lookUp', op: '>', v: 0.16 }, c: 0.35, t: [{ src: { s: 'lookUp' } }] }],
  // a tear only rolls out of a lowered lid; wide-open eyes hold it at the rim
  lidsLow: [{ when: { s: 'closed', op: '>', v: 0.28 }, c: 0.5, t: [{ src: { s: 'closed' } }] }],
  /*
   * A dream only advances behind shut eyes.
   *
   * A blink reaches `closed` 1 for a tenth of a second and does nudge this open, which is left
   * in on purpose: the drift it adds is a few pixels, and a face that blinks its way into a
   * daydream is closer to right than one that needs a formal declaration of sleep.
   */
  eyesShut: [{ when: { s: 'closed', op: '>', v: 0.55 }, c: 0.3, t: [{ src: { s: 'closed' }, k: 0.9 }] }],
  // measured from 4 px rather than 0 because the resting mouth already sits at about 7
  mouth: [{ t: [{ src: { s: 'mouthOpen' }, at: 4, d: 13 }] }],
  /*
   * Effort: the eyes screw up under a load.
   *
   * The lids again, but read the opposite way from the tear's gate — a tear needs a *lowered*
   * lid and lets a wide eye hold it; this wants the hard squint of a face pushing against
   * something. STRAINING, WINCING and SQUINTING open it; ALERT and STUNNED shut it.
   */
  effort: [{ c: 0.35, t: [{ src: { s: 'closed' }, k: 1.5 }] }],
  /*
   * Searching: the eyes sweeping sideways.
   *
   * The only gate in the layer on the *horizontal* gaze, and a different mechanism from the
   * rest — `lookX` is the one axis an emotion moves deliberately and the idle saccade cannot
   * fake, because the saccade is folded out of it. A `?` bobbing at random over a face staring
   * straight ahead is exactly the "stops and starts for no reason" defect the gaze note in
   * overlay-types.ts was written about.
   */
  sweep: [{ c: 0.2, t: [{ src: { s: 'lookX' }, abs: true, k: 2.2 }] }],
};

/**
 * Evaluate one named gate directly, for a draw that needs the same number a gate does.
 *
 * `song` has no gate at all — the mouth decides everything about it, and a gate would scale a
 * clock the element does not have — so its emission rate reads `mouth` here rather than a
 * second copy of the expression.
 */
export function namedGate(name: GateName, v: FaceView, q: OverlayQuery): number {
  scratch.v = v;
  scratch.q = q;
  scratch.i = gateInst;
  return evalExpr(GATES[name], scratch);
}

const scratch: Ctx = {
  v: null as unknown as FaceView,
  i: null as unknown as OverlayInst,
  q: null as unknown as OverlayQuery,
};

// ---- shared sub-expressions ------------------------------------------------------------

/** How much tinted glass is between the eyes and the sun this frame, 0..1. */
const SHADED: Expr = [{
  t: [
    { src: { live: 'sunglasses' } },
    { src: { live: 'visor' } },
    { src: { live: 'goggles' }, k: 0.4 },
  ],
  hi: 1,
}];

/** The sun's squint, cancelled by tinted glass: `1 − 0.85 · shaded`. */
const SUN_SHADE: Sum = { c: 1, t: [{ src: { expr: SHADED }, k: -0.85 }] };

/**
 * The room left on the lids, from the emotion's own.
 *
 * `sun` keeps its own copy of the budget as well as the global clamp in `BIAS_SUM`, and that
 * is deliberate rather than redundant: the clamp guarantees the eye survives, and this decides
 * the *shape* — four fifths of whatever room there is to the top lid and one fifth to the
 * bottom, which is what a squint looks like. Scaling a violated sum afterwards preserves that
 * ratio; it cannot invent it.
 */
const SUN_ROOM: Expr = [{
  c: LID_BUDGET,
  t: [{ src: { s: 'lidT' }, k: -1 }, { src: { s: 'lidB' }, k: -1 }],
  lo: 0,
}];

/** Rain that would land inside a canopy is not rain on your head: `1 − 0.8 · umbrella`. */
const RAIN_DRY: Sum = { c: 1, t: [{ src: { live: 'umbrella' }, k: -0.8 }] };

/** `melting`'s lids stand down under a sun, which is already spending the budget. */
const MELT_ROOM: Sum = { c: 1, t: [{ src: { live: 'sun' }, k: -0.85 }] };

/** where the wiping cloth's centre is this frame, relative to the eyes at y 105 */
const CLOTH_OFF_EYES: Expr = [{ c: 27, t: [{ src: { osc: 'cos', f: 1.5 }, k: -62 }] }];

// ---- the gate table: one row per element ----------------------------------------------

/**
 * Every element's gate. Absent means "always 1".
 *
 * The combination table in `overlays.ts` says what these produce together; this says what they
 * are. Both are worth having: a behaviour that emerges from two independent things is exactly
 * the behaviour nobody can find by reading either of them.
 */
export const GATE: Partial<Record<OverlayId, Expr>> = {
  // the twirl happens whatever the mouth is doing, a little faster on an open one
  spaghetti: [{ c: 0.7, t: [{ src: { s: 'mouthOpen' }, d: 24 }] }],
  mop: [{ t: [{ src: { gate: 'effort' } }] }],
  // ---- worn, and in the mouth ----
  // it reads higher under the covers, and climbs almost three times as fast. Neither element
  // knows what the other is for
  thermometer: [{
    c: 0.4,
    t: [{ src: { s: 'blush' }, k: 1.4 }, { src: { live: 'blanket' }, k: 0.9 }],
  }],
  // the Zs drift faster the more shut the eyes are: light doze, slow breath
  sleeping: [{ c: 0.35, t: [{ src: { s: 'closed' }, k: 0.85 }] }],
  // it shifts on a straining head and sits still on a calm one
  headband: [{ c: 0.5, t: [{ src: { s: 'shake' }, k: 2.4 }] }],
  // the fabric settles as the eyes close: a blanket on an awake face keeps shifting and one on
  // a sleeping face very nearly stops
  blanket: [{ c: 0.25, t: [{ src: { s: 'closed' }, inv: true, k: 0.9 }] }],
  // ---- above and on the face ----
  // an idea arrives while looking up, and dims the moment the gaze comes back down
  idea: [{ t: [{ src: { gate: 'gazeUp' } }] }],
  question: [{ t: [{ src: { gate: 'sweep' } }] }],
  tear: [{ t: [{ src: { gate: 'lidsLow' } }] }],
  sobbing: [{ t: [{ src: { gate: 'lidsLow' } }] }],
  // a shaking face sheds it faster — the classic anime bead
  sweatdrop: [{ c: 0.55, t: [{ src: { s: 'shake' }, k: 2.2 }] }],
  // ---- in the air ----
  // more notes while the mouth is moving: singing along produces a thicker stream
  notes: [{ c: 0.55, t: [{ src: { s: 'mouthOpen' }, d: 22 }] }],
  // churns only while the gaze is up
  thoughts: [{ t: [{ src: { gate: 'gazeUp' } }] }],
  dream: [{ t: [{ src: { gate: 'eyesShut' } }] }],
  // a bang in the dark is brighter and comes round twice as often; and more often in the rain
  flash: [{
    c: 0.5,
    t: [{ src: { live: 'gloom' }, k: 0.9 }, { src: { live: 'rain' }, k: 0.5 }],
  }],
  fever: [{
    c: 0.4,
    t: [{ src: { s: 'heat' }, k: 1.3 }, { src: { live: 'blanket' }, k: 0.6 }],
  }],
  // ---- weather and light ----
  // falls faster the wider the grin: the celebration and the celebrating agree without either
  // of them being told about the other
  confetti: [{
    c: 0.7,
    t: [{ src: { s: 'mouthCurve' }, at: 7, d: 16 }, { src: { s: 'mouthOpen' }, d: 40 }],
  }],
  // strikes about twice as often while it is actually raining
  lightning: [{ c: 0.55, t: [{ src: { live: 'rain' }, k: 0.75 }] }],
  // the lights speed up on a face that is already moving
  disco: [{
    c: 0.6,
    t: [{ src: { s: 'mouthOpen' }, d: 24 }, { src: { s: 'shake' }, k: 1.2 }],
  }],
  // it runs faster on a face that is already trembling — COLD's own jitter is 0.28, the second
  // highest in the catalogue, so the element and the emotion agree about being cold without
  // either knowing the other exists
  shiver: [{ c: 0.6, t: [{ src: { s: 'shake' }, k: 2.2 }] }],
  melting: [{ c: 0.55, t: [{ src: { s: 'heat' }, k: 1.2 }] }],
  // ---- the robo pack ----
  // the blower uncurls when it is actually blown into, and hangs limp on a shut mouth
  party_horn: [{ c: 0.35, t: [{ src: { s: 'mouthOpen' }, d: 12 }] }],
  // a bigger bang on a face that is already shaking — FURIOUS and STUNNED get the loud one
  mind_blast: [{ c: 0.8, t: [{ src: { s: 'shake' }, k: 1.8 }] }],
  // the gauge blinks while there is charge left and very nearly stops once the eyes are shut —
  // the same number its `level` is read off, running the other way
  battery: [{ c: 0.35, t: [{ src: { s: 'closed' }, inv: true, k: 0.9 }] }],
  // they flicker on a widening smirk: a menace enjoying itself, off the mouth alone
  devil_horns: [{ c: 0.6, t: [{ src: { s: 'mouthCurve' }, at: 0, d: 22 }] }],
};

// ---- the bias table: one row per element ----------------------------------------------

/**
 * What each element does to the face while it is on. Absent means nothing.
 *
 * Additive, applied inside `drawFace` after the springs have been read and never written back,
 * so `getEmotion()` still answers with whatever `src/behaviour` claimed and the moment an
 * element fades its contribution goes with it. Scaled by the element's own intensity by the
 * caller, so it arrives and leaves with the fade rather than snapping.
 */
export const BIAS: Partial<Record<OverlayId, BiasSpec>> = {
  /*
   * The head bobs on the beat — and these two are the biases in the catalogue that are
   * deliberately immune to their own gate, because a beat that stopped whenever the face did
   * something else would not be a beat. `headphones` beats at 1.75 Hz, `earmuffs` at 0.7, and
   * the roll is half the frequency of the nod in both.
   */
  headphones: {
    headY: [{ t: [{ src: { osc: 'sin', f: 1.75, tau: true }, k: 3.6 }] }],
    headRot: [{ t: [{ src: { osc: 'sin', f: 0.875, tau: true }, k: 0.022 }] }],
  },
  earmuffs: {
    headY: [{ t: [{ src: { osc: 'sin', f: 0.7, tau: true }, k: 3.6 }] }],
    headRot: [{ t: [{ src: { osc: 'sin', f: 0.35, tau: true }, k: 0.022 }] }],
  },
  // eyes relax behind tinted glass: the tiny opposite of the squint the sun causes
  sunglasses: { lidT: [{ c: -0.05 }] },
  monocle: { browY: [{ c: -4 }] },
  visor: { lidT: [{ c: -0.04 }] },
  sleeping: { lidT: [{ c: 0.12 }] },
  blanket: { lidT: [{ c: 0.06 }], blush: [{ c: 0.2 }] },
  thermometer: { blush: [{ c: 0.3 }], lidT: [{ c: 0.08 }] },
  bandage: { browY: [{ c: 3 }] },
  idea: { browY: [{ c: -7 }] },
  question: { browY: [{ c: -4 }] },
  sobbing: { lidB: [{ c: 0.12 }], blush: [{ c: 0.2 }] },
  /*
   * `blush` swells with the emotion's own instead of replacing it.
   *
   * SHY already blushes; asking for the overlay on top of SHY should read as *more* embarrassed
   * rather than as the same amount painted twice, so it is a floor plus a share of whatever the
   * face was already doing.
   */
  blush: { blush: [{ c: 0.5, t: [{ src: { s: 'blush' }, k: 0.5 }] }] },
  // the eyes are behind the cloth for the part of each turn it crosses them, and the amount is
  // computed from the same angle the draw uses rather than guessed at
  wipe_screen: {
    eyeHide: [{
      t: [{
        src: {
          expr: [{
            c: 1,
            t: [{ src: { expr: CLOTH_OFF_EYES }, abs: true, k: -1, d: 66 }],
            lo: 0,
          }],
        },
        k: 0.7,
      }],
    }],
  },
  // the shove of a car that is actually going somewhere: small, slow, and never still
  driving: {
    headX: [{ t: [{ src: { osc: 'sin', f: 0.29, tau: true }, k: 2.6 }] }],
    headRot: [{ t: [{ src: { osc: 'sin', f: 0.21, tau: true }, k: 0.013 }] }],
  },
  // ---- in the air ----
  // each flash squints the eyes for as long as it lasts, off the same curve the draw uses
  flash: {
    lidT: [{ t: [{ src: { curve: 'flash' }, k: 0.42 }] }],
    browY: [{ t: [{ src: { curve: 'flash' }, k: -8 }] }],
  },
  fever: { blush: [{ c: 0.25 }], lidT: [{ c: 0.08 }] },
  // ---- weather and light ----
  // a slightly downcast face while it rains — unless it is under an umbrella, in which case
  // being rained on stops being the point. The mood itself is damped by the autonomous layer,
  // which is where mood belongs
  rain: { browY: [{ c: 5 }, RAIN_DRY], lidT: [{ c: 0.07 }, RAIN_DRY] },
  snow: { lidT: [{ c: 0.05 }], blush: [{ c: 0.22 }] },
  leaves: { lidT: [{ c: 0.06 }] },
  /*
   * The sun squints the eyes — and stops squinting them the moment something tinted goes on in
   * front of them.
   *
   * The clearest case for a render-time bias: the squint has to be *caused* by the overlay and
   * has to vanish with it, and no emotion should have to be written twice, once normally and
   * once "in sunlight". Nothing is stored, so whatever the priority chain is holding survives
   * the weather unchanged. The `sun_glare` act is built on it: the relief when the sunglasses
   * land is a bias going away, not a new picture.
   */
  sun: {
    lidT: [{ t: [{ src: { expr: SUN_ROOM }, k: 0.8 }], hi: 0.34 }, SUN_SHADE],
    lidB: [{ t: [{ src: { expr: SUN_ROOM }, k: 0.2 }], hi: 0.08 }, SUN_SHADE],
    browY: [{ c: 9 }, SUN_SHADE],
  },
  night: { lidT: [{ c: 0.07 }] },
  spotlight: { lidT: [{ c: 0.1 }], browY: [{ c: -3 }] },
  lightning: {
    lidT: [{ t: [{ src: { curve: 'bolt' }, k: 0.3 }] }],
    browY: [{ t: [{ src: { curve: 'bolt' }, k: -6 }] }],
  },
  disco: {
    headY: [{ t: [{ src: { osc: 'sin', f: 1.1, tau: true }, k: 3.2 }] }],
    headRot: [{ t: [{ src: { osc: 'sin', f: 0.55, tau: true }, k: 0.02 }] }],
  },
  /*
   * `gloom` tightens on its phase and saturates: dread is not a face and it is not an event, it
   * is the room getting smaller while the face waits for something. Nine seconds from open to
   * as tight as it goes, and then it stays there for as long as the act holds it.
   */
  gloom: {
    lidT: [{ c: 0.06, t: [{ src: { ramp: 9 }, k: 0.1 }] }],
    browY: [{ c: 3, t: [{ src: { ramp: 9 }, k: 4 }] }],
  },
  /*
   * The shiver, on the **ungated** clock, at 12 Hz and ±1.8..3.4 px.
   *
   * A cell is 7.5 px, so it is a third of a cell — the amount that reads as shaking rather than
   * as travelling. `age` is in milliseconds, so 0.075 rad/ms is 11.9 Hz; a tremble on the gated
   * phase would slow down exactly when the face stopped trembling, which is backwards.
   */
  shiver: {
    headX: [
      { t: [{ src: { osc: 'sin', f: 0.075, of: 'age' } }] },
      { c: 1.8, t: [{ src: { s: 'shake' }, k: 1.6 }] },
    ],
    blush: [{ c: 0.28 }],
    lidT: [{ c: 0.07 }],
  },
  /*
   * Melting: the sag, and the lids standing down under a sun.
   *
   * The face cannot actually spread — nothing in `FaceBias` scales it, and adding a scale would
   * be a change to the two invariants at the top of overlay-types.ts. What it can do is sag,
   * out of `headY` and `browY`, which is where a melting face droops anyway.
   *
   * `sun` computes its lid cap from the emotion's own lids and cannot see what another
   * element's bias is adding on top, so melting under a sun used to pay no attention to the
   * budget and spend it: `heatwave`'s three EXHAUSTED beats came back with the eyes closed.
   * The global clamp in `BIAS_SUM` is the guarantee now; this term is still here because
   * standing down *before* the clamp is what keeps the sag rather than losing it to the scale.
   */
  melting: {
    headY: [{ c: 4, t: [{ src: { ramp: 6 }, k: 10 }] }],
    lidT: [{ c: 0.05, t: [{ src: { ramp: 6 }, k: 0.11 }] }, MELT_ROOM],
    browY: [{ c: 4, t: [{ src: { ramp: 6 }, k: 6 }] }],
    blush: [{ t: [{ src: { ramp: 6 }, k: 0.15 }] }],
  },
  /*
   * The gust is one number and both halves read it: the streaks lengthen and speed up with it
   * and the head is pushed over by it, so the shove lands on the beat the air arrives rather
   * than on a beat of its own.
   *
   * `lidT` 0.05 and not 0.1: RELIEVED already sits at 0.51 closed, and a gust on top of it took
   * the last readable sliver of a crescent eye. The lean is this element's cue.
   */
  wind: {
    headX: [{ t: [{ src: { curve: 'gust' }, k: -13 }] }],
    headRot: [{ t: [{ src: { curve: 'gust' }, k: -0.055 }] }],
    lidT: [{ t: [{ src: { curve: 'gust' }, k: 0.05 }] }],
    browY: [{ t: [{ src: { curve: 'gust' }, k: 4 }] }],
  },
  // ---- the robo pack ----
  /*
   * The blast owns the top of the frame and the face concedes it.
   *
   * The only bias in the layer that is a *concession* rather than an effect: the head ducks
   * 10 px, the brows are thrown up 9, and the lids come **up** by 0.08 — a negative lid
   * contribution, which the budget clamp leaves alone on purpose because it opens the eye
   * rather than closing it. That is also what buys the geometry: the blast spans y −54..90 and
   * the head has stepped down under it, so on a normal face it clears the eye entirely. There
   * is no `eyeHide`, and there must not be: the joke is a pair of eyes wide open under it.
   */
  mind_blast: { headY: [{ c: 10 }], browY: [{ c: -9 }], lidT: [{ c: -0.08 }] },
  party_horn: { browY: [{ c: -4 }], blush: [{ c: 0.15 }] },
  // the brows come down with them: a menace whose eyebrows stayed neutral is a costume
  devil_horns: { browY: [{ c: 4 }] },
};

// ---- families and painters -------------------------------------------------------------

/**
 * Which skeleton built each row: one of the factories in `overlays.ts`, or an object literal
 * with a `draw` of its own (`inline`).
 */
export type Family = 'eyewear' | 'earwear' | 'hat' | 'word' | 'inline';

/**
 * The painter each element is drawn by, as a string key.
 *
 * For the factory families the key is the shared skeleton plus the row's own art where it has
 * one (`hat:drawHat:crown`); for the written-out rows it is the painters the `draw` calls,
 * in order. `overlays.ts` asserts at load that every id
 * in the catalogue has a row here and that no row names an id the catalogue does not have — so
 * the list cannot quietly fall behind the way a prose count always does.
 */
export const ART: Record<OverlayId, { family: Family; painter: readonly string[] }> = {
  spaghetti: { family: 'inline', painter: ['drawSpaghetti'] },
  mop: { family: 'inline', painter: ['drawCloth'] },
  wipe_screen: { family: 'inline', painter: ['drawGlass', 'drawCloth'] },
  driving: { family: 'inline', painter: ['drawRoad', 'drawWheel', 'drawSpeedo'] },
  thermometer: { family: 'inline', painter: ['drawThermo'] },
  glasses: { family: 'eyewear', painter: ['drawEyewear:glasses'] },
  sunglasses: { family: 'eyewear', painter: ['drawEyewear:sunglasses'] },
  monocle: { family: 'eyewear', painter: ['drawEyewear:monocle'] },
  goggles: { family: 'eyewear', painter: ['drawEyewear:goggles'] },
  visor: { family: 'eyewear', painter: ['drawEyewear:visor'] },
  headphones: { family: 'earwear', painter: ['drawEarband:headphones', 'drawEarCups:headphones'] },
  earmuffs: { family: 'earwear', painter: ['drawEarband:earmuffs', 'drawEarCups:earmuffs'] },
  sleeping: { family: 'hat', painter: ['drawHat:nightcap', 'drawSnooze'] },
  party_hat: { family: 'hat', painter: ['drawHat:party_hat'] },
  crown: { family: 'hat', painter: ['drawHat:crown'] },
  beanie: { family: 'hat', painter: ['drawHat:beanie'] },
  cap: { family: 'hat', painter: ['drawHat:cap'] },
  wizard_hat: { family: 'hat', painter: ['drawHat:wizard_hat'] },
  bow: { family: 'hat', painter: ['drawHat:bow'] },
  headband: { family: 'hat', painter: ['drawHat:headband'] },
  blanket: { family: 'inline', painter: ['drawBlanket'] },
  halo: { family: 'inline', painter: ['drawHalo'] },
  idea: { family: 'inline', painter: ['drawBulb'] },
  umbrella: { family: 'inline', painter: ['drawUmbrella'] },
  question: { family: 'inline', painter: ['drawQuestion'] },
  tear: { family: 'inline', painter: ['drawDrop'] },
  sobbing: { family: 'inline', painter: ['dropPath'] },
  blush: { family: 'inline', painter: ['ellipse'] },
  sweatdrop: { family: 'inline', painter: ['drawDrop'] },
  bandage: { family: 'inline', painter: ['drawPlaster'] },
  notes: { family: 'inline', painter: ['drawNotes'] },
  thoughts: { family: 'inline', painter: ['drawThoughts'] },
  dream: { family: 'inline', painter: ['drawDream'] },
  bubbles: { family: 'inline', painter: ['drawBubbles'] },
  song: { family: 'inline', painter: ['drawSong'] },
  flash: { family: 'inline', painter: ['drawFlash'] },
  fever: { family: 'inline', painter: ['drawFever'] },
  rain: { family: 'inline', painter: ['drawRain'] },
  snow: { family: 'inline', painter: ['drawSnow'] },
  sun: { family: 'inline', painter: ['drawSun'] },
  night: { family: 'inline', painter: ['drawNight'] },
  spotlight: { family: 'inline', painter: ['drawSpotlight'] },
  lightning: { family: 'inline', painter: ['drawLightning'] },
  confetti: { family: 'inline', painter: ['drawConfetti'] },
  leaves: { family: 'inline', painter: ['drawLeaves'] },
  disco: { family: 'inline', painter: ['drawDisco'] },
  gloom: { family: 'inline', painter: ['drawGloom'] },
  wind: { family: 'inline', painter: ['drawWind'] },
  shiver: { family: 'inline', painter: ['drawFrost'] },
  melting: { family: 'inline', painter: ['drawMelt'] },
  // ---- the robo pack: ten rows over six painters in face/overlay-robo.ts ----
  mind_blast: { family: 'inline', painter: ['drawBlast'] },
  devil_horns: { family: 'inline', painter: ['drawHorns'] },
  poop: { family: 'inline', painter: ['drawPoop'] },
  battery: { family: 'inline', painter: ['drawBattery'] },
  party_horn: { family: 'inline', painter: ['drawPartyHorn'] },
  word_ok: { family: 'word', painter: ['drawWord:OK'] },
  word_hi: { family: 'word', painter: ['drawWord:HI'] },
  word_no: { family: 'word', painter: ['drawWord:NO'] },
  word_plus: { family: 'word', painter: ['drawWord:+1'] },
  word_hundred: { family: 'word', painter: ['drawWord:100'] },
};

/*
 * What is deliberately **not** here, and where it lives instead.
 *
 * - **The painters** — code, in the overlay modules; `ART` names them so nothing is missed.
 * - **`resolveOverlays`** in `overlays.ts`: the *order* in it is the meaning (walk from the end
 *   so a later entry wins a contested slot, apply the cap last so it keeps the tail).
 * - **The row geometry and the animation one-liners** in the factory calls (`wob`, `bob`,
 *   `sway`, `t`, `u`, functional `dx`), stated beside the measurements that chose them.
 * - **The derived act index** (`behaviour/acts.ts`), computed from the acts and emotions.
 */
