/**
 * Per-eye spring targets that came from the prototype.
 *
 * emotion-data.ts is generated and types its BASE with this interface, so it cannot grow —
 * anything added after the port goes into ExtraParams and is merged in face/params.ts.
 */
export interface FaceParams {
  eyeW: number;
  eyeH: number;
  eyeR: number;
  rot: number;
  /** upper lid coverage, 0..1 */
  lidT: number;
  /** lower lid coverage, 0..1 */
  lidB: number;
  /** lid angle, degrees */
  lidA: number;
  /**
   * Happy arch, 0..1. Below `EYE_STYLE.cresFull` it pushes the eye's bottom up in the middle;
   * at it the eye is a closed ∩ — a thick round-capped arc — and the lids only thin that arc.
   * See face/eye-sdf.ts.
   */
  cres: number;
  browY: number;
  browA: number;
  browOp: number;
  /** shape swaps, 0..1 */
  heart: number;
  /** inert: nothing draws it. Kept only because the generated `BASE` declares it */
  star: number;
  cross: number;
  blush: number;
  shake: number;
}

/**
 * Eye params added after the port, for shapes the reference sheets use and the prototype
 * had no vocabulary for. Rest values live in face/params.ts.
 *
 * Two kinds live here and they behave differently in the renderer:
 *
 *  - **swaps** (`spiral`, `money`, `chev`, `squig`, `tri`) replace the eye body.
 *    They fade the body out as they come in — see the `swap` max in face.ts.
 *  - **shape weights** (`ring`, `arcB`) reshape the eye body's own outline, as the lids and
 *    `cres` do (face/eye-sdf.ts), so they compose with lids and morph continuously.
 */
export interface ExtraParams {
  /** spiral swap, 0..1 */
  spiral: number;
  /**
   * Inert: nothing draws it and no emotion sets it. Still declared because
   * behaviour/expressions.ts reads it when deriving valence.
   */
  sparkle: number;
  /** currency-sign swap, 0..1 */
  money: number;
  /** chevron swap, 0..1 */
  chev: number;
  /** chevron direction, degrees; 0 points up, ±90 turns it into > or < */
  chevA: number;
  /** horizontal shear of the eye body, about -1..1 — leans it like a parallelogram */
  slant: number;
  /** hollow eye, 0..1 — opens a rounded hole in the middle and leaves a ring */
  ring: number;
  /**
   * Wavy-line swap, 0..1. A horizontal sine across the eye's width: the "unwell" eye no
   * combination of lids and crescents can make, because every one of those leaves a
   * convex silhouette and this one has to wobble.
   */
  squig: number;
  /** solid-triangle swap, 0..1; oriented by `chevA` like the chevron is */
  tri: number;
  /**
   * Resting arch, 0..1 — the mirror of `cres`: a closed ∪, the content, sleeping,
   * looking-down-and-pleased eye. Complete at `EYE_STYLE.arcFull`; lids thin it.
   */
  arcB: number;
  /** arch thickness, about -1..1; 0 is the house thickness. Thin for calm, full for laughter */
  arcT: number;
}

/** Everything a per-eye spring animates. */
export type EyeParams = FaceParams & ExtraParams;

/**
 * The mouth the prototype had. Pinned by the generated `MBASE` in emotion-data.ts exactly
 * as `FaceParams` is pinned by `BASE`, so it cannot grow — see `ExtraMouth`.
 */
export interface MouthParams {
  /** corner-to-corner width, px. The renderer floors the half-width at 6 */
  mW: number;
  /** how far the middle of the mouth sits below its corners; positive is a smile */
  mCurve: number;
  /** opening, px. Under 18 (or under 12 on a narrow mouth) the mouth draws as a line */
  mOpen: number;
  /** vertical offset from the mouth's resting line, px; positive is down */
  mY: number;
  /** sideways lean, about ±1 — a smirk. Shifts the corners *and* the midpoint */
  mSkew: number;
}

/**
 * Mouth params added after the port.
 *
 * Five numbers could not say "a caricature yawn wider than the eyes", "teeth", "a clenched
 * line", "a trembling lip" or "an O", and a time-driven speaking engine needs more handles
 * than five as well. They live here rather than in `MouthParams` for the same reason
 * `ExtraParams` exists: `MBASE` is generated and has to stay byte-identical to the
 * prototype, so a new mouth spring cannot be declared beside the old ones. Rest values are
 * in face/params.ts; every one of them is 0, which is what makes the ported faces draw
 * exactly as they did.
 *
 * The whole set is a *shape* vocabulary, not an animation: nothing here holds a phase or a
 * clock, so a speaking engine can write any of them frame by frame and the springs will do
 * the smoothing. See the note in face/mouth.ts for the safe range of each.
 */
export interface ExtraMouth {
  /**
   * Corner lift, about -1..1 — raises (positive) or drops the corners without moving the
   * middle, which is the half of a smile `mCurve` cannot express: `mCurve` bows the middle
   * *down* and leaves the corners, and a grimace needs the opposite.
   */
  mCorner: number;
  /**
   * Lower-lip drop, 0..1.2. Scales the bottom half of an open mouth only, so the opening
   * stops being symmetric about its own centre — which is what a hanging jaw is, and what
   * an ellipse can never be.
   */
  mLip: number;
  /**
   * Upper teeth, 0..1. Drawn as a *cut* out of the mouth, never as a lighter fill on top:
   * a paler band over the fill is re-lit by the glow pass into a smudge, exactly as the
   * lids were before they became clips. Needs roughly one grid cell of height to survive
   * quantisation, so it fades out below `mOpen` ≈ 10.
   */
  mTeeth: number;
  /** Tongue, 0..1 — an accent-coloured arc in the bottom of an open mouth. */
  mTongue: number;
  /**
   * Quiver, 0..1 — a trembling lip. Animated in the draw path off the wall clock, because
   * a frozen wobble reads as a badly drawn line rather than as a mouth about to go.
   */
  mWob: number;
  /**
   * Roundness, 0..1 — blends the half-width toward the half-height, so 1 is a circle
   * whatever `mW` says. The "O" of a gasp, and the one viseme a width alone cannot hit
   * without also making the mouth small.
   */
  mRound: number;
  /**
   * Corner taper, 0..1 — narrows the opening from an ellipse (0) toward a soft lens (1)
   * by raising the exponent of its profile. The caricature yawn is a wide taper; a shocked
   * O is none at all.
   */
  mTaper: number;
  /**
   * Corner asymmetry, about -1..1 — raises one corner and drops the other by the same amount,
   * leaving the middle of the mouth alone. Positive raises the mouth's **right** corner, the
   * same sense in which `mCorner` is positive-raises.
   *
   * It exists because nothing else in the vocabulary can say *lopsided*, and a smirk is
   * lopsided by definition. The three candidates that look like they could all fail on a
   * measurement:
   *
   *  - `mCorner` is even in `u` (it enters `midY` as `lift·u²`), so it moves both corners the
   *    same way. That is the whole point of it and cannot be bent.
   *  - `mSkew` is the *emotion's* lean and shifts the corners **and the midpoint** sideways
   *    (`skx` displaces `midX` at u = 0), so anything adding to it tilts whatever face is
   *    underneath. It is also linear in `u`, which spreads the displacement across the middle
   *    of the mouth rather than concentrating it at a corner.
   *  - a per-side pair (`mCornerL`/`mCornerR`) would say the same thing in two numbers and
   *    force every caller to write both. The mean is already `mCorner`; only the difference
   *    was missing, so only the difference is added.
   *
   * Enters `midY` as `-asym·u³`. Odd, so the two corners move oppositely; cubic, so at
   * u = ±0.5 only an eighth of the displacement has accumulated and the middle of the mouth
   * stays where the emotion put it. Scaled identically to `mCorner`, so ±1 means the same
   * ±9 px shut / ±16 px on a wide open mouth.
   *
   * Rest value 0, so every ported face is untouched — and because the shut mouth's exact
   * `quadraticCurveTo` cannot express a cubic, `face/mouth.ts` keeps issuing the prototype's
   * own quadratic whenever this is 0 (as it already does for `mWob`). That is what preserves
   * the 53-of-66 bit-identical result.
   *
   * **If an emotion ever sets this, `mirror()` in face/emotions.ts must flip its sign**, next
   * to where it already flips `mSkew` — it is a left-right quantity and a mirrored rendition
   * would otherwise smirk on the same side as the original. No emotion sets it today, so the
   * omission is currently invisible rather than wrong.
   */
  mCornerA: number;
}

/** Everything a mouth spring animates. */
export type MouthAll = MouthParams & ExtraMouth;

/** Gaze bias — a deliberate look direction on top of random saccades. */
export interface GazeBias {
  gbx: number;
  gby: number;
}

export type FxType =
  | 'hearts'
  /** inert: spawns nothing. Kept because the generated data and behaviour/expressions.ts name it */
  | 'sparkle'
  | 'tears'
  | 'zzz'
  | 'sweat'
  | 'dots'
  | 'flake'
  | 'notes'
  | 'code'
  | 'pew'
  | 'quest'
  | 'steam'
  | 'confetti'
  // ---- added after the port ----
  | 'bubbles'
  | 'zap'
  | 'bits'
  | 'heartbreak'
  | 'coins'
  | 'petals'
  | 'embers'
  | 'drool'
  | 'ping'
  | 'bang'
  // ---- added with the expression pass ----
  /** sneeze spray: a forward cone of droplets, once, hard */
  | 'spray'
  /** ! and ?! marks bursting outward — the beat a startle lands on */
  | 'excl'
  /** a rising cluster of notes on a short staff — music being made, not merely heard */
  | 'music'
  /** sickly motes drifting up off the face */
  | 'germs'
  /** radiant rays sweeping out from behind the head */
  | 'rays'
  /** the flying tick-marks of panic, in pairs, at the temples */
  | 'panic'
  // ---- added with the robot sheet ----
  /**
   * Two solid columns of water falling from the eyes to below the frame.
   *
   * Not a heavier `tears`: that one drops beads, and a bead is a shape a viewer counts. A
   * cartoon flood is a *column* — continuous, wide enough to be its own silhouette, and read
   * as one object rather than as fast weeping. At 64 columns it has to be wider than the 7.5
   * px cell to exist at all, which is why the slab is 18 px across.
   */
  | 'flood';

/**
 * An emotion is a sparse diff over EYE_BASE/MBASE/GBASE.
 * `base` applies to both eyes and the mouth; `L`/`R` override one eye.
 */
export interface EmotionDef {
  base?: Partial<EyeParams & MouthAll & GazeBias>;
  L?: Partial<EyeParams>;
  R?: Partial<EyeParams>;
  fx?: FxType;
  /**
   * How fast this face *arrives*, as a multiplier on every spring's rate. 1 is the
   * project's default settle; roughly 0.5–2.4 is useful.
   *
   * It is here, in the data, rather than in a branch somewhere, because "a startle snaps and
   * a mood eases in" is a property of the emotion and of nothing else — the alternative is a
   * growing `if (name === ...)` in whatever module happens to notice the change first, which
   * is how the face ended up with six owners the last time. The spring's damping ratio is
   * independent of its rate (stiffness scales as rate², damping as rate — see core/spring.ts),
   * so this changes speed without making anything bouncier.
   */
  snap?: number;
}

export type FaceKey = keyof EyeParams;
export type MouthKey = keyof MouthAll;
