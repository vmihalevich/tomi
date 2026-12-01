import type { RGB } from '@/config/themes';

/**
 * The surface overlay layer: elements drawn *around* the face rather than as part of it.
 *
 * The face itself is one exclusive expression — `setEmotion` writes every eye, mouth and
 * gaze target at once, and `EmotionDef.fx` allows exactly one particle effect. That is
 * right for a feeling (you cannot be happy and furious) and wrong for everything a face
 * merely *has*: a tear, glasses, headphones, weather. Those are
 * accessories — several at a time, on top of any emotion — so they get their own layer with
 * its own arbitration, its own clocks and its own z-order.
 *
 * Two rules keep this from becoming the second face-owner the priority chain exists to
 * prevent:
 *
 *  1. An overlay never writes a spring. It reads the live face through `FaceView` and it
 *     may contribute a render-time `FaceBias` — an additive nudge applied while drawing,
 *     never stored. `getEmotion()` still answers with whatever `src/behaviour` claimed, and
 *     the moment an overlay fades its bias goes with it.
 *  2. Which overlays are active is decided in `behaviour/overlay-channel.ts`, by the same
 *     priority ranking that decides the emotion. Nothing calls the setters directly.
 */

export type OverlayId =
  // ---- a meal, two chores, and a wheel ----
  | 'spaghetti' | 'mop' | 'wipe_screen' | 'driving'
  // ---- in the mouth ----
  | 'thermometer' | 'party_horn'
  // ---- worn over the eyes ----
  | 'glasses' | 'sunglasses' | 'monocle' | 'goggles' | 'visor'
  // ---- worn over the ears ----
  | 'headphones' | 'earmuffs'
  // ---- worn on the head ----
  | 'sleeping' | 'party_hat' | 'crown' | 'beanie' | 'cap' | 'wizard_hat' | 'bow' | 'headband'
  | 'devil_horns'
  // ---- worn on the body ----
  | 'blanket'
  // ---- floating above the head ----
  | 'halo' | 'idea' | 'umbrella' | 'question' | 'mind_blast' | 'battery'
  // ---- on the face ----
  | 'tear' | 'sobbing' | 'blush' | 'sweatdrop' | 'bandage'
  // ---- on the ground at the foot of the frame ----
  | 'poop'
  /*
   * ---- one word across the whole frame ----
   *
   * Not a thing the face has: a caption over it. They share the `word` slot, because two
   * words at once is not a louder message, it is an unreadable one.
   */
  | 'word_ok' | 'word_hi' | 'word_no' | 'word_plus' | 'word_hundred'
  // ---- in the air ----
  | 'notes' | 'thoughts' | 'dream' | 'bubbles' | 'song' | 'flash' | 'fever'
  // ---- the weather, and the light ----
  | 'rain' | 'snow' | 'sun' | 'night' | 'spotlight' | 'lightning' | 'confetti' | 'leaves'
  | 'disco' | 'gloom' | 'wind'
  // ---- what the weather does to a body ----
  | 'shiver' | 'melting';

/**
 * Painting order. The face is drawn between `back` and `face`; particles between `face`
 * and `front`.
 *
 * `back` is for things behind the head — the headband of a pair of headphones, the sun.
 * `face` is for things worn on it — glasses sit over the eyes.
 * `front` is for things between the face and the viewer — a steering wheel, rain on the glass.
 */
type OverlayZ = 'back' | 'face' | 'front';

/**
 * Mutually exclusive positions. Two overlays claiming one slot cannot both be on: the
 * newer one evicts the older, which is what stops sunglasses and reading glasses from
 * stacking into an unreadable smear.
 *
 * The slots are anatomical, not thematic, and they are deliberately narrow. `sleeping`
 * (a nightcap) and `idea` (a bulb in the air above it) used to share one `head` slot, so
 * a bright idea could not happen in bed — a rule that was easy to write and wrong to look
 * at. A thing resting on the scalp (`hat`), a thing floating over it (`above`) and a thing
 * stuck to the forehead (`brow`) occupy three different places and now say so.
 *
 * `sky` and `precip` split the weather the same way: one source of light, one kind of
 * falling thing. Sun with rain is a sunshower and allowed; sun at night, or rain and snow
 * at once, are not.
 *
 * `null` means the element stacks freely — music notes and lightning have no conflict with
 * anything.
 *
 * `mouth` and `body` are single-occupant: they say a *second* thing in the mouth, or a second
 * whole-body situation (a blanket, a meal, a chore, the wheel), would conflict
 * with this one.
 *
 * `word` is the one slot that is not anatomical, and it is here rather than folded into
 * `above` for the reason the others are separate: a word is a caption across the whole frame,
 * it conflicts with nothing the face is wearing, and it conflicts absolutely with a second
 * word. Folding it into `above` would have bought one fewer slot name in the prompt at the
 * price of a face that cannot have an idea while it says HI.
 */
export type OverlaySlot =
  | 'eyewear' | 'ears' | 'hat' | 'above' | 'brow' | 'cheeks' | 'eyes' | 'mouth'
  | 'body' | 'sky' | 'precip' | 'word';

/**
 * A read-only look at the live face, for overlays that gate on what it is doing.
 *
 * This is the whole gating mechanism: an overlay is handed the face's current state once
 * per frame and answers with how fast its own clock should run. A thought bubble that churns
 * only while the eyes are up is `gate: (v) => (v.lookUp > 0.2 ? 1 : 0)` — nothing more.
 *
 * Every field is derived from the springs the renderer itself reads, so it describes what
 * is on screen this frame, not what was asked for.
 */
export interface FaceView {
  /** gaze in renderer units: saccade + deliberate bias, x ±11, y ±6 */
  gazeX: number;
  gazeY: number;
  /** gaze pitch normalised, saccades included: −1 looking down, 0 level, +1 looking up */
  gazeUp: number;
  /**
   * Deliberate look direction only — the `GazeBias` the emotion asked for, with the random
   * saccade left out. −1 down, +1 up.
   *
   * This is what a gate should read, and the distinction matters: the idle saccade swings
   * ±6 every couple of seconds, which is the same order as a deliberate glance, so a prop
   * gated on `gazeUp` would stop and start at random while the face was doing nothing but
   * looking alive. `lookUp` only moves when something meant it to.
   */
  lookUp: number;
  lookX: number;
  /** upper / lower lid coverage, averaged over both eyes, blink folded in, 0..1 */
  lidT: number;
  lidB: number;
  /** how shut the eyes are: 0 wide open, 1 closed. Lids and the happy crescent together */
  closed: number;
  /** the current emotion's own blush amount, 0..1 */
  blush: number;
  /** mouth opening in px, as drawn */
  mouthOpen: number;
  /** mouth curve as drawn: positive is a smile */
  mouthCurve: number;
  /** the jitter amount the current emotion asks for, 0..1 */
  shake: number;
  /** what `src/behaviour` is holding, and for how long */
  emotion: string;
  emotionMs: number;
}

/**
 * A look at the *other* overlays, for the handful of elements that interact.
 *
 * Rain thinning under an umbrella, sunglasses cancelling the sun's squint, notes coming out
 * of headphones instead of out of thin air: each of those is a fact about a pair, and
 * neither half is the natural owner of it. Handing every gate and bias a way to ask "is the
 * other one on?" keeps the pair's behaviour written down once, in whichever element the
 * effect is visible in.
 *
 * `live` answers with intensity, not with a boolean, so an interaction fades in with the
 * element that causes it instead of snapping on at the first frame of its fade.
 *
 * The value can be one frame stale: the step loop walks the pool in catalogue order, so an
 * element asking about one listed after it sees last frame's intensity. That is 16 ms on a
 * quantity that takes a third of a second to travel, and paying for a second pass to fix it
 * would buy nothing anybody can see.
 */
export interface OverlayQuery {
  live: (id: OverlayId) => number;
}

/**
 * An overlay's render-time contribution to the face.
 *
 * Additive, applied inside `drawFace` after the springs have been read and never written
 * back — see rule 1 at the top of this file. Scaled by the overlay's own intensity, so it
 * arrives and leaves with the fade rather than snapping.
 */
export interface FaceBias {
  /** extra upper-lid coverage — the sun makes the eyes squint */
  lidT?: number;
  lidB?: number;
  /** extra blush on top of the emotion's own */
  blush?: number;
  /** brow offset in px, negative is up */
  browY?: number;
  /** head displacement in px and rotation in radians — the beat of a bobbing head */
  headX?: number;
  headY?: number;
  headRot?: number;
  /** 0..1 — how much of the eyes is hidden behind something (a cloth, a mask). Fades the eyes out */
  eyeHide?: number;
}

/** Live instance of one active overlay. Pooled: one per catalogue entry, reused forever. */
export interface OverlayInst {
  id: OverlayId;
  /** 0 fading out and idle, 1 fully present. Never a hard switch */
  intensity: number;
  /** where intensity is heading: 1 while claimed, 0 once released */
  target: number;
  /**
   * The overlay's own clock, in seconds, advanced by `dt * gate(view)`.
   *
   * Advanced rather than derived from `now`, which is the point: a gate returning 0 simply
   * stops adding to it, so the animation holds mid-stroke and carries on from the same
   * place when the gate reopens. A phase computed from wall-clock time cannot do that.
   */
  phase: number;
  /** unmodified wall clock since the overlay came on — for things that must not pause */
  age: number;
  /** last gate value, kept so the draw can react to being paused */
  gate: number;
  /** per-overlay scratch, so a draw needs no allocation of its own */
  s0: number;
  s1: number;
}

/** Everything the draw pass is handed. One object, reused every frame. */
export interface OverlayDrawCtx {
  c: CanvasRenderingContext2D;
  /** wall clock, ms — for anything whose motion must not be gated */
  now: number;
  dt: number;
  /** this instance's gated phase, seconds */
  phase: number;
  /** 0..1 fade */
  a: number;
  /** the live face, for draws that need to aim at the eyes or the mouth */
  view: FaceView;
  /** the other overlays, for draws whose picture depends on what else is on */
  q: OverlayQuery;
  /** theme colours, resolved once per frame */
  main: RGB;
  acc: RGB;
  inst: OverlayInst;
}

export interface OverlayDef {
  id: OverlayId;
  z: OverlayZ;
  slot: OverlaySlot | null;
  /** ids this one cannot coexist with beyond the slot rule */
  excludes?: readonly OverlayId[];
  /** seconds to fade in and out. Short for a caption, long for weather */
  fade?: number;
  /**
   * How fast this overlay's clock runs this frame, 0..n. 0 freezes the phase where it is.
   * Absent means "always 1".
   */
  gate?: (v: FaceView, q: OverlayQuery) => number;
  /** What this overlay does to the face while it is on. Scaled by intensity by the caller */
  bias?: (v: FaceView, inst: OverlayInst, q: OverlayQuery) => FaceBias | null;
  draw: (d: OverlayDrawCtx) => void;
  /**
   * The part of this element that belongs behind the head, drawn in the `back` band while
   * `draw` runs in the element's own band. Headphones are the reason it exists: the band
   * goes over the top of the head and the cups sit in front of it, and splitting that into
   * two catalogue entries would let one be worn without the other.
   */
  drawBack?: (d: OverlayDrawCtx) => void;
  /**
   * One short line for the model's catalogue.
   *
   * Only the ids are listed in the system prompt today (`prompt.ts` quotes a handful of
   * hints by hand), so a hint costs nothing per call — but the id list itself does, on every
   * single call. That is the budget to watch when adding an element, not this string.
   */
  hint: string;
}
