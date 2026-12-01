import type { MouthAll } from './types';

/**
 * The speaking mouth, as data: a viseme vocabulary, five speeds and eight moods.
 *
 * Nothing here holds a clock or a state. `face/speech.ts` is the engine that walks these
 * tables; this file is what an author edits to change how the mouth *reads*, and it is
 * separate for the same reason `face/emotion-data.ts` is separate from `face/state.ts` —
 * a table you can read top to bottom is reviewable, and a table interleaved with a
 * scheduler is not.
 *
 * ## Everything is a bias, never a value
 *
 * Not one number here is an absolute mouth parameter. The emotion under the speech is the
 * *carrier*: its `mW` is the mouth's width, its `mCurve` its expression, its `mOpen` the
 * opening it rests at. Speech contributes *deviations* — a fraction of the available
 * opening, a fraction of the carrier's width, an added corner lift — so an angry mouth
 * laughing stays an angry mouth. Absolute values would erase the emotion, which is exactly
 * what "the face has one owner" forbids.
 *
 * ## Why the openness is a fraction and not pixels
 *
 * `mOpen` in the catalogue runs from 10 (a resting line) to **64** (YAWNING, the caricature
 * one, whose own note in `emotions-extra.ts` says one more pixel of it clips the frame). A
 * fixed pixel contribution would be invisible on the yawn and would push a resting face
 * past the ceiling a chatting mouth keeps to (`LIMITS`). So a viseme says "0.92 of the room
 * there is", and the engine works out where the room is — see the opening block in speech.ts.
 *
 * ## Speed is a character, not a rate
 *
 * The five rows differ in four things at once: syllable rate, **how many distinct mouth
 * shapes one syllable passes through**, the shape of the amplitude envelope, and the
 * overshoot. The middle one is the carrier of the whole effect: a slow-motion mouth is slow
 * *and* moves through forms a fast one skips, which is what reads as slow motion rather than
 * as slowed-down video. `vfast` gets one triangular clap and a word-rate wobble on top,
 * because without the wobble a fast mouth reads as a vibrating jaw instead of speech on
 * fast-forward.
 */

export type SpeechSpeed = 'vslow' | 'slow' | 'normal' | 'fast' | 'vfast';

/** The owner's eight moods, in the order they were asked for. */
export type SpeechMood =
  | 'angry'    // злое
  | 'crying'   // плачущее
  | 'sad'      // грустное
  | 'neutral'  // нейтральное
  | 'smirk'    // с небольшой ухмылкой
  | 'smiling'  // улыбчивое
  | 'happy'    // счастливое
  | 'laughing' // смеющееся
  ;

export const SPEECH_SPEEDS = ['vslow', 'slow', 'normal', 'fast', 'vfast'] as const;
export const SPEECH_MOODS = [
  'angry', 'crying', 'sad', 'neutral', 'smirk', 'smiling', 'happy', 'laughing',
] as const;

export const isSpeechSpeed = (s: string): s is SpeechSpeed =>
  (SPEECH_SPEEDS as readonly string[]).includes(s);
export const isSpeechMood = (s: string): s is SpeechMood =>
  (SPEECH_MOODS as readonly string[]).includes(s);

/**
 * Every tunable the engine has, as plain numbers. `face/speech.ts` reads these rather than
 * holding literals of its own, so there is exactly one definition of each.
 */
export const SPEECH_ENGINE = {
  /** the owner's duration range, literally: 10 ms is one blip, 999999 ms is 16 min 40 s */
  msMin: 10,
  msMax: 999999,

  /** release ramp = min(rampMaxMs, rampShare x duration). The share is what makes 10 ms work */
  rampMaxMs: 180,
  rampShare: 0.3,
  /** attack = min(attackMaxMs, attackShare x duration) */
  attackMaxMs: 60,
  attackShare: 0.15,
  /** a stop with no argument ramps over this long; sleep uses 0, a hard cut */
  stopFadeMs: 90,
  /** a replacement glides down from the outgoing amplitude over this long */
  handoffMs: 70,

  /** how far below the carrier a syllable closes: min(carrier x dipShare, dipMaxPx) */
  dipShare: 0.35,
  dipMaxPx: 10,
  /** the mood colouring keeps this share of itself through a trough or a word pause */
  moodFloor: 0.45,

  /** share of a syllable the `asym` envelope spends opening */
  asymUp: 0.35,
  /** half-width of the overshoot bump, as a share of a syllable */
  bumpHalf: 0.14,
  /** the bump sits this far past the end of a plateau's rise, share of a syllable */
  bumpAfterRise: 0.06,

  /** how much a syllable's length may wander, +-share */
  jitter: 0.18,
  /** syllables between word pauses, inclusive */
  gapEvery: [3, 6],
  /** a word pause, in syllable lengths */
  gapLen: [0.6, 1.4],

  /**
   * The window in which teeth and a tongue may appear at all, as `mOpen`.
   *
   * Two constraints pull opposite ways and both are measured. Above: the band is 0.69 of a grid
   * cell at `mOpen` 20 and 1.04 at 30, so it wants the opening to be large. Below: `mTeeth` or
   * `mTongue` over 0.15 forces `face/mouth.ts` down its *open* branch, so a mood holding either
   * through the trough of a syllable would render a nearly shut mouth as a hole — which wants
   * the gate shut early.
   *
   * A first attempt ramped 24 → 30 and was too strict to be any use: the composed opening at a
   * typical syllable peak is 25–31, so the gate was still half closed exactly where the cue was
   * needed, and the A/B measured `laughing`'s tongue at **0.02 cells** — the accent-coloured
   * tongue, the single most legible thing on a 64-cell display, reduced to a three-pixel sliver.
   * 20 → 25 keeps the whole guard (the renderer's own line/opening threshold is 18, and this is
   * zero below 20) and gives the cue the full width of the syllable's peak.
   */
  teethFloor: 20,
  teethFull: 25,

  /**
   * Fallback reading pace, ms per character, for the callers that cannot be timed.
   *
   * The browser synthesiser reports no duration at any point in an utterance's life — there is
   * no `duration` on `SpeechSynthesisUtterance`, and `boundary` events are absent or unreliable
   * across engines — and a streamed audio reply may arrive without one either. ~16 characters
   * a second is a reading pace for short companion lines. Both voices share it so that when
   * neither can be timed they at least move the mouth at the same rate.
   */
  msPerChar: 62,
  /** floor for that estimate: a two-word reply still deserves a mouth */
  msPerCharFloor: 400,
} as const;

/** The fallback mouth length for a line nothing can time. See `SPEECH_ENGINE.msPerChar`. */
export const estimateSpeechMs = (text: string): number =>
  Math.max(SPEECH_ENGINE.msPerCharFloor, text.length * SPEECH_ENGINE.msPerChar);

/** The owner's own range, literally. 10 ms is one blip; 999999 ms is 16 min 40 s. */
const SPEECH_MS_MIN = SPEECH_ENGINE.msMin;
const SPEECH_MS_MAX = SPEECH_ENGINE.msMax;

export const clampSpeechMs = (ms: number): number =>
  !Number.isFinite(ms) ? SPEECH_MS_MIN
    : ms < SPEECH_MS_MIN ? SPEECH_MS_MIN
      : ms > SPEECH_MS_MAX ? SPEECH_MS_MAX : Math.round(ms);

// ---- the viseme vocabulary -----------------------------------------------------------

export type VisemeId = 'closed' | 'open_mid' | 'open_wide' | 'round' | 'wide_flat';

/**
 * One mouth shape, as deviations.
 *
 * `open` is the only one measured in "share of the available room"; the rest are the
 * vocabulary's own units (`w` is a fraction of the carrier's width, everything else is
 * added to the carrier and clamped afterwards).
 */
interface Viseme {
  /** share of the room between the carrier's opening and the geometry's ceiling, 0..1 */
  open: number;
  /**
   * width deviation, as a share of the room between the carrier's width and the geometry's
   * limit — positive uses the room above it, negative the room below. Same headroom logic as
   * `open`, and for the same reason: `mW` in the catalogue runs 10…244.
   */
  w: number;
  /** added to `mRound` */
  round: number;
  /** added to `mTaper` */
  taper: number;
  /** added to `mLip` — the jaw hanging behind the opening */
  lip: number;
  /** added to `mTeeth` */
  teeth: number;
  /** added to `mCorner` */
  corner: number;
}

/**
 * Five shapes, which is the smallest set that can tell the five speeds apart.
 *
 * They are not phonemes and do not pretend to be: there is no viseme stream on the reply
 * path and no FFT on the audio, so a mouth claiming to say "о" would be lying five times a
 * second. What these are is five *distinguishable* mouth states, which is what makes
 * "four states per syllable" different from "one state per syllable" — and that difference
 * is the whole of the speed axis.
 */
export const VISEMES: Readonly<Record<VisemeId, Readonly<Viseme>>> = {
  closed: { open: 0.05, w: -0.30, round: 0, taper: 0.10, lip: 0, teeth: 0, corner: 0 },
  open_mid: { open: 0.85, w: 0.35, round: 0.10, taper: 0.20, lip: 0.30, teeth: 0.20, corner: 0 },
  open_wide: { open: 0.98, w: 0.70, round: 0.05, taper: 0.30, lip: 0.60, teeth: 0.65, corner: 0 },
  round: { open: 0.86, w: -0.45, round: 0.80, taper: 0.02, lip: 0.20, teeth: 0, corner: 0 },
  wide_flat: { open: 0.78, w: 0.95, round: 0, taper: 0.60, lip: 0.10, teeth: 0.75, corner: 0.06 },
};

/*
 * Visemes are shares of the room, not sizes, and they reach for the top of it: the grid cell is
 * about 7.5 px, so a shape two moods differ by must be a whole cell apart or it averages away.
 * `LIMITS` sets the room — a chatting mouth, not a shout — and `drawMouth` turns these into a
 * soft opening without teeth, so `teeth` only matters for the speech probes' measurements.
 */

// ---- envelopes -----------------------------------------------------------------------

type EnvShape = 'plateau' | 'smooth' | 'cosine' | 'asym' | 'triangle';

/** how much of a syllable the `asym` envelope spends opening */
const ASYM_UP = SPEECH_ENGINE.asymUp;

const smoothstep = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

/**
 * One syllable's amplitude at progress `p` ∈ [0,1).
 *
 * Zero at both ends by construction — a syllable that does not start and finish shut leaves
 * a step at the boundary, and a run of steps is a buzz rather than speech.
 */
export function envAt(shape: EnvShape, p: number, hold: number): number {
  if (p <= 0 || p >= 1) return 0;
  if (shape === 'plateau') {
    const r = (1 - hold) * 0.5;
    if (p < r) return Math.sin((Math.PI / 2) * (p / r));
    if (p < r + hold) return 1;
    return Math.sin((Math.PI / 2) * (1 - (p - r - hold) / r));
  }
  if (shape === 'smooth') return p < 0.5 ? smoothstep(p * 2) : 1 - smoothstep((p - 0.5) * 2);
  if (shape === 'cosine') return 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
  if (shape === 'asym') {
    return p < ASYM_UP
      ? smoothstep(p / ASYM_UP)
      : 1 - smoothstep((p - ASYM_UP) / (1 - ASYM_UP));
  }
  return p < 0.5 ? p * 2 : 2 - p * 2;
}

/**
 * Where the shape sequence has got to at progress `p`, 0..1.
 *
 * For every envelope but `plateau` this is `p` itself: the mouth walks its path at a
 * constant pace. `plateau` **freezes the traversal** at the middle of the path for the
 * length of its hold, and that freeze is the point — with the amplitude also flat there, the
 * composed mouth is bit-for-bit still for a third of a second, which is what a caricature
 * slow-motion mouth does and what no amount of rate-scaling can imitate.
 */
export function warpAt(shape: EnvShape, p: number, hold: number): number {
  if (shape !== 'plateau') return p;
  const r = (1 - hold) * 0.5;
  if (p < r) return 0.5 * (p / r);
  if (p < r + hold) return 0.5;
  return 0.5 + 0.5 * ((p - r - hold) / r);
}

/**
 * Where the overshoot bump sits, as a share of the syllable.
 *
 * On the plateau envelope it is placed just **after** the rise rather than at the middle:
 * an overshoot is what a movement does as it arrives and settles, and putting it at the peak
 * would chew the hold in half — which would cost the caricature mouth the one property that
 * makes it a caricature. Only used when `overshoot > 1`; a row with `overshoot < 1` is saying
 * "this mouth never gets all the way there", which is a flat scale and not a notch at the tip.
 */
export function bumpCentre(shape: EnvShape, hold: number): number {
  if (shape === 'plateau') return (1 - hold) * 0.5 + SPEECH_ENGINE.bumpAfterRise;
  if (shape === 'asym') return ASYM_UP;
  return 0.5;
}

/** half-width of the overshoot bump, share of a syllable */
export const BUMP_HALF = SPEECH_ENGINE.bumpHalf;

// ---- the speed table -----------------------------------------------------------------

export interface SpeedDef {
  /** syllables per second */
  sps: number;
  /** the amplitude envelope of one syllable */
  env: EnvShape;
  /** share of the syllable the `plateau` envelope holds; ignored by the others */
  hold: number;
  /** peak scale: >1 overshoots on arrival, <1 never quite gets there */
  overshoot: number;
  /** flat amplitude scale — a hurried mouth does not open all the way */
  amp: number;
  /**
   * How far the mouth stays open between two syllables of one word, as a share of a full
   * syllable. 0 shuts it every time, which is right only for the two caricatures.
   */
  link: number;
  /**
   * The shape sequences one syllable may walk, all of the same length.
   *
   * The length **is** "states per syllable", the carrier column of the whole table. The pool
   * exists so consecutive syllables are not the same shape twice: one path per speed reads
   * as a machine, and a pool costs one PRNG draw per syllable.
   */
  paths: readonly (readonly VisemeId[])[];
  /** added to `mTaper` at full amplitude, on top of the viseme's own */
  taper: number;
  /** added to `mRound` at full amplitude — negative flattens the O */
  round: number;
  /** ms the lower lip lags behind the opening */
  lipLagMs: number;
  /** amplitude wobble across words, Hz; 0 = none */
  shakeHz: number;
  /** how deep that wobble cuts, 0..1 */
  shakeAmt: number;
  /** width breathing across the phrase (not the syllable), Hz */
  breathHz: number;
  /** how much of the carrier's width that breathing moves */
  breathAmt: number;
}

/**
 * Five speeds. Read the `paths` column first — it is the one that matters.
 *
 * `vslow`: four states, a plateau, and the lower lip 90 ms behind the opening. The lag is
 * what makes it read as slow *motion* rather than as a slow mouth: in real slow motion the
 * jaw arrives after the lips, and at 1.2 syllables a second that is visible.
 *
 * `vfast`: one state, a sharp triangle, no roundness, and a 1.6 Hz wobble on the amplitude
 * so the clatter groups into words. Both caricatures are only ever chosen explicitly —
 * `moodFromAffect` will not pick them, because a caricature that happens by itself is a bug.
 */
export const SPEEDS: Readonly<Record<SpeechSpeed, Readonly<SpeedDef>>> = {
  vslow: {
    sps: 1.2,
    env: 'plateau',
    hold: 0.62,
    overshoot: 1.18,
    amp: 1,
    link: 0,
    paths: [
      ['round', 'open_wide', 'wide_flat', 'open_mid'],
      ['open_mid', 'wide_flat', 'open_wide', 'round'],
    ],
    taper: 0.25,
    round: 0,
    lipLagMs: 90,
    shakeHz: 0,
    shakeAmt: 0,
    breathHz: 0,
    breathAmt: 0,
  },
  slow: {
    sps: 2.0,
    env: 'smooth',
    hold: 0,
    overshoot: 1.05,
    amp: 1,
    link: 0.1,
    paths: [
      ['open_mid', 'open_wide', 'round'],
      ['round', 'open_mid', 'wide_flat'],
      ['wide_flat', 'open_wide', 'open_mid'],
    ],
    taper: 0,
    round: 0,
    lipLagMs: 0,
    shakeHz: 0,
    shakeAmt: 0,
    breathHz: 0,
    breathAmt: 0,
  },
  normal: {
    sps: 3.4,
    env: 'cosine',
    hold: 0,
    overshoot: 1,
    amp: 1,
    link: 0.26,
    paths: [
      ['open_mid', 'open_wide'],
      ['open_wide', 'open_mid'],
      ['round', 'open_mid'],
      ['wide_flat', 'open_mid'],
    ],
    taper: 0,
    round: 0,
    lipLagMs: 0,
    shakeHz: 0,
    shakeAmt: 0,
    breathHz: 0.35,
    // a whole cell, or it is not there: 0.05 of the width headroom is 1.5 px and averages away
    breathAmt: 0.22,
  },
  fast: {
    sps: 5.2,
    env: 'asym',
    hold: 0,
    overshoot: 0.95,
    amp: 0.85,
    link: 0.3,
    paths: [
      ['open_mid', 'wide_flat'],
      ['wide_flat', 'open_mid'],
      ['open_mid', 'open_wide'],
    ],
    taper: 0.08,
    round: 0,
    lipLagMs: 0,
    shakeHz: 0,
    shakeAmt: 0,
    breathHz: 0,
    breathAmt: 0,
  },
  vfast: {
    sps: 8.0,
    env: 'triangle',
    hold: 0,
    overshoot: 0.8,
    amp: 1,
    link: 0,
    // one state, and it has to be one of the *open* ones: with `overshoot` 0.8 and the word
    // wobble on top, a `wide_flat` clap peaked at 16.6 px and never crossed the renderer's
    // 18 px line/opening threshold at all
    paths: [['open_mid'], ['open_wide']],
    taper: 0.35,
    round: -0.25,
    lipLagMs: 0,
    shakeHz: 1.6,
    shakeAmt: 0.35,
    breathHz: 0,
    breathAmt: 0,
  },
};

// ---- the mood table ------------------------------------------------------------------

export interface MoodDef {
  /** added to `mCorner` — lifts (positive) or drops the corners without moving the middle */
  corner: number;
  /**
   * added to `mCornerA` — raises one corner and drops the other, leaving the middle alone.
   * Positive raises the right one. The only asymmetric quantity in the vocabulary, and the
   * only reason `smirk` is a smirk rather than a small smile.
   */
  cornerA: number;
  /**
   * width deviation, as a share of the room between the carrier's width and the geometry's
   * limit — the same headroom logic as the visemes' own `w`
   */
  w: number;
  /** added to `mLip` — the jaw hanging behind the opening */
  lip: number;
  /** added to `mTeeth`, before the aperture gate */
  teeth: number;
  /** added to `mTongue`, before the aperture gate */
  tongue: number;
  /** added to `mRound` */
  round: number;
  /** added to `mTaper` */
  taper: number;
  /** multiplier on the *speech* share of the opening; never on the carrier's own */
  openMul: number;
  /** a tremble on the opening, px, on top of the syllables */
  quiverPx: number;
  quiverHz: number;
}

/**
 * Eight moods, as offsets and multipliers over the mouth vocabulary.
 *
 * **A mood is not an emotion and must never become one.** `speakMouth` claims no face: the
 * emotion under the mouth belongs to `src/behaviour` and its ladder, and speech only
 * modulates the mouth that emotion produced. That is what makes ANGRY + `laughing` come out
 * as an angry face laughing through gritted teeth — the composition is the feature, not a
 * limitation of it. Absolute values here would erase the emotion and the whole arrangement
 * with it.
 *
 * ## Why there is no `mCurve` and no `mSkew` column
 *
 * The obvious way to write a smile is `mCurve`, and it is the wrong way here, for two
 * measured reasons rather than a convention:
 *
 *  - **`mCurve` is nearly inert on a mouth that is open.** `face/mouth.ts` takes a third of
 *    it and then caps the result at 30 % of the half-height (`bow = clamp(±upH·0.3,
 *    mCurve·0.35)`), because at full strength the bow turns an opening into a tent. A talking
 *    mouth is open most of the time, so a mood written on `mCurve` would be a mood you cannot
 *    see. `mCorner` is the half of a smile that *does* survive an opening — the corners
 *    sitting higher than the middle of the lower lip — and it is measured at ±16 px on a wide
 *    open mouth, two grid cells.
 *  - **`mSkew` is the emotion's own lean.** It shifts the corners *and* the midpoint, so
 *    adding to it tilts whatever face is underneath. At an amplitude small enough to compose
 *    safely it is also under one grid cell (~7.5 px) and therefore invisible.
 *
 * `mY` and `mWob` are left alone for the same reason: the mouth already rides the head's
 * breath through `face/face.ts`, and `mWob` is a tremble the *renderer* animates off the wall
 * clock — a second, non-deterministic tremble on the same mouth would also make a stepped
 * measurement unrepeatable. `crying` shakes through `quiverPx`, which is this module's own and
 * is deterministic.
 *
 * The cost of that split is `smirk`: with `mSkew` off the table there is no asymmetric
 * parameter left in the vocabulary, so a smirk here is a small corner lift on a narrow,
 * strongly tapered, half-open mouth. It is measurably distinct from `smiling` and it is
 * symmetric, which a real smirk is not. Fixing that properly needs a per-side corner term in
 * `ExtraMouth`, which belongs to whoever owns the renderer.
 *
 * `openMul` scales only the speech contribution, never the carrier: a `sad` mouth articulates
 * less, it does not become a *narrower* mouth than the emotion asked for.
 *
 * ## `quiverPx` is 5–7 px because 2 px is invisible
 *
 * The first version gave `crying` 2.4 px and `sad` 0.5. Measured as an A/B against the same
 * frame with the quiver forced to zero, differenced on the **post-grid** layer, that came to
 * 31 and 55 changed pixels — against a control (a mood with no quiver at all, so the A/B is a
 * no-op) that measured **363**. The tremble was an order of magnitude below the noise floor of
 * its own measurement: arithmetically present, visually absent. Two of the three were raised
 * past one cell and `sad`'s was deleted, because a mood is better off saying one true thing
 * than two things one of which nobody can see.
 *
 * Both survivors sit at 7 px, which is a shade under one whole cell of travel. Re-measured
 * properly — as the change in lit area between the same frame with and without it — that comes
 * to 3.5 cells against a control of 0.1. 5 px measured 0.24, i.e. nothing, which is why
 * `laughing` was raised to match `crying` rather than left in between.
 */
export const MOODS: Readonly<Record<SpeechMood, Readonly<MoodDef>>> = {
  /*
   * `mCorner` carries the sign of every mood, spanning −0.45…+0.62: a chatting mouth's corners
   * move 5–9 px per unit (face/mouth.ts), and more than this cups a smile into a V. Adjacent
   * moods are a few px apart on that axis alone, so each also moves the width and the jaw.
   * Teeth only render on an open carrier's mouth at rest, never on a chatting one.
   */

  // A one-sided snarl: corners hard down, the right one less so, and the only mood besides
  // `smirk` with any asymmetry. Teeth at full, because at `mOpen` 30 a full band is about one
  // cell and anything less than full is not a band, it is a shade.
  angry: {
    corner: -0.35, cornerA: 0.20, w: 0.10, lip: 0, teeth: 1.0, tongue: 0,
    round: 0, taper: 0.24, openMul: 0.96, quiverPx: 0, quiverHz: 0,
  },
  // Talking while it goes: corners at the bottom of the range, the jaw loose, and a tremble
  // deliberately large enough to survive the grid — see the note on `quiverPx`.
  crying: {
    corner: -0.45, cornerA: 0, w: -0.25, lip: 1.05, teeth: 0, tongue: 0,
    round: 0, taper: 0, openMul: 1.02, quiverPx: 7.0, quiverHz: 6.5,
  },
  // Barely articulates. Distinguished by how little it opens (0.70) and how narrow it stays,
  // not by a tremble: its 0.5 px quiver measured 55 changed pixels against a control that
  // measured 363, i.e. below the noise floor, so it was removed rather than left as a lie.
  sad: {
    corner: -0.30, cornerA: 0, w: -0.35, lip: 0.30, teeth: 0, tongue: 0,
    round: 0, taper: 0, openMul: 0.70, quiverPx: 0, quiverHz: 0,
  },
  // The reference row: every number zero, so `neutral` provably changes nothing but the
  // openness the speed asked for.
  neutral: {
    corner: 0, cornerA: 0, w: 0, lip: 0, teeth: 0, tongue: 0,
    round: 0, taper: 0, openMul: 1, quiverPx: 0, quiverHz: 0,
  },
  // The lopsided one. `cornerA` 0.65 puts about 21 px — nearly three cells — between the two
  // corners on an open mouth, against a mean lift of only 0.34, so it reads as *one* corner
  // going up. That asymmetry is the whole mood: with a symmetric corner lift this row was a
  // small smile, and «с небольшой ухмылкой» is not a small smile. 0.45 measured 0.67 of a cell
  // against a control of 0.10, which is present but not emphatic for the one mood whose entire
  // identity is being crooked.
  smirk: {
    corner: 0.24, cornerA: 0.65, w: -0.18, lip: 0, teeth: 0, tongue: 0,
    round: 0, taper: 0.40, openMul: 0.86, quiverPx: 0, quiverHz: 0,
  },
  // no teeth: at this mouth's opening a `mTeeth` of 0.25 is a two-pixel shade, and a mood is
  // better off saying one true thing. What separates it from `happy` is width and corner lift.
  smiling: {
    corner: 0.40, cornerA: 0, w: 0.22, lip: 0, teeth: 0, tongue: 0,
    round: 0, taper: 0.10, openMul: 0.95, quiverPx: 0, quiverHz: 0,
  },
  // no tongue either, and that is a resolution decision rather than an anatomical one: the
  // tongue is drawn in the *accent* colour, which makes it the single strongest cue on a 64-cell
  // display, and a cue shared by two moods is a cue spent twice. It belongs to `laughing`.
  happy: {
    corner: 0.52, cornerA: 0, w: 0.38, lip: 0.15, teeth: 0.80, tongue: 0,
    round: 0, taper: 0.14, openMul: 1.08, quiverPx: 0, quiverHz: 0,
  },
  // Wide, toothy, tongue showing, and it bounces. `lip` is high on purpose: the tongue is sized
  // off `mLip`, so a tongue with no jaw drop behind it renders as a sliver.
  laughing: {
    corner: 0.62, cornerA: 0.12, w: 0.50, lip: 0.55, teeth: 0.95, tongue: 0.55,
    round: 0, taper: 0.05, openMul: 1.20, quiverPx: 7.0, quiverHz: 5.2,
  },
};

// ---- safe ranges ---------------------------------------------------------------------

/**
 * The documented range of each parameter the speaking mouth drives.
 *
 * These are the numbers `face/types.ts` and `face/mouth.ts` promise the renderer, and the
 * clamp against them is this module's contract with `drawMouth`: the renderer must never be
 * handed a number the vocabulary did not promise.
 *
 * **They are applied relative to the carrier, not absolutely** — see `clampToward`. Three
 * faces in the catalogue already sit outside them on purpose (YAWNING is `mW` 244 / `mOpen`
 * 64, and its own note says one more pixel clips the frame), so an absolute clamp would
 * crush a caricature yawn to a third of its width the moment the mouth started talking.
 * That would be a regression caused by a safety net, which is the worst kind.
 */
export const LIMITS: Readonly<Record<string, readonly [number, number]>> = {
  // a chatting mouth, not a shout: over a shut carrier `mOpen` is the painted height (see
  // `drawMouth`'s `talk`), so 26 is about a third of an eye
  mOpen: [2, 26],
  // about half an eye's width more than a resting mouth at most
  mW: [16, 46],
  mCorner: [-1, 1],
  mCornerA: [-1, 1],
  mLip: [0, 1.2],
  mTeeth: [0, 1],
  mTongue: [0, 1],
  mRound: [0, 1],
  mTaper: [0, 1],
};

/**
 * Below this opening a teeth band cannot survive the grid, and a tongue has nowhere to be.
 *
 * `face/mouth.ts` sizes the band as `min(upH·0.78, max(4, upH·0.36)·mTeeth)` with
 * `upH = mOpen·0.72`. Against a grid cell of 7.5 px that is 0.69 of a cell at `mOpen` 20, 0.83
 * at 24 and 1.04 at 30 — so a band that reads as *teeth* rather than as a shade wants an opening
 * near 30, and T2's stated threshold of 24 is where a band first exists rather than where it
 * survives. Pulling the other way: `mTeeth` or `mTongue` over 0.15 forces the renderer down its
 * *open* branch, so a mood holding either through the trough of a syllable would make a nearly
 * shut mouth render as a hole. Both are therefore gated on the opening this module actually
 * composed — see `apertureGate` and the note on `SPEECH_ENGINE.teethFloor` for where the window
 * ended up and why the first attempt at it was too narrow to be useful.
 */
const TEETH_FLOOR = SPEECH_ENGINE.teethFloor;
const TEETH_FULL = SPEECH_ENGINE.teethFull;


/**
 * Clamp `v` into the documented range, widened to whatever the carrier already is.
 *
 * So speech can never push a parameter further out than the geometry survives, and can
 * never pull the carrier in either: at zero speech amplitude the result is exactly the
 * carrier, which is the property the release ramp depends on.
 */
export function clampToward(v: number, carrier: number, lo: number, hi: number): number {
  const l = carrier < lo ? carrier : lo;
  const h = carrier > hi ? carrier : hi;
  return v < l ? l : v > h ? h : v;
}

/**
 * The nine parameters speech writes.
 *
 * `mCurve`, `mSkew`, `mY` and `mWob` are the emotion's and are never touched — see the note
 * on `MOODS` for the measurements behind that split. `mCornerA` was added *with* the speaking
 * mouth (rest value 0, so no ported face moves) because nothing already in the vocabulary can
 * say lopsided; see `ExtraMouth.mCornerA` in face/types.ts for why neither `mCorner` nor
 * `mSkew` could do it.
 */
export const SPEECH_KEYS = [
  'mOpen', 'mW', 'mCorner', 'mCornerA', 'mLip', 'mTeeth', 'mTongue', 'mRound', 'mTaper',
] as const satisfies readonly (keyof MouthAll)[];

/** How much of a teeth band or a tongue survives at this opening, 0..1. */
export const apertureGate = (mOpen: number): number => {
  const p = (mOpen - TEETH_FLOOR) / (TEETH_FULL - TEETH_FLOOR);
  return p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p);
};

// ---- prosody -------------------------------------------------------------------------

/** how much a syllable's length may wander, ±share */
export const JITTER = SPEECH_ENGINE.jitter;
/** syllables between word pauses, inclusive range */
export const GAP_EVERY: readonly [number, number] = SPEECH_ENGINE.gapEvery;
/** a word pause, in syllable lengths */
export const GAP_LEN: readonly [number, number] = SPEECH_ENGINE.gapLen;

/**
 * mulberry32 — 32 bits of state, one multiply and three shifts a draw.
 *
 * Deterministic and seeded from the moment speech started, so the harness replays a call
 * frame for frame. `Math.random()` would make every measurement a different mouth, and a
 * measurement you cannot repeat is not a measurement.
 */
export function prng(seed: number): () => number {
  let a = (seed | 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
