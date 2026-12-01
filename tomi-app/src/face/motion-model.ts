/**
 * The hand-tuned head gestures and squash beats, as data.
 *
 * The gestures whose whole content *is* six numbers live here, and `face/motion.ts` builds
 * its `MOTIONS` entries from them. The rest of the catalogue — the startles, the hiccups, the
 * stepped boot sequence — stays as functions in motion.ts, because their content is a curve
 * and not a table.
 *
 * The same test decided where the squash beats went: `HEAD_BEATS` at the foot of this file is
 * four numbers an entry, so it is here; the head *scale* it drives is a second contour beside
 * `headMotion` rather than a fourth field on `HeadOffset`, for the reasons written above it.
 *
 * ## Shape
 *
 * JSON-serialisable throughout: numbers, string tags, plain objects, `as const`. `rot` is
 * radians and `x`/`y` are logical canvas px (see `face/model.ts` ANCHORS for the frame).
 *
 *   wave 'nod'        v = nodAt(t/1000, freqHz)   // 0..1, never lifts the head above rest
 *   wave 'shake'      v = shakeAt(t/1000, freqHz) // ±1, symmetric, starts at zero
 *                     axis = v * amplitude * e;  rot = v * rot * e   (one shared phase)
 *   wave 'negAbsSin'  y = -|sin((t/1000) * 2PI * freqHz)| * amplitude * e
 *   wave 'hold'       x/y/rot = the value * e
 *   wave 'windupKick' p = min(1, t / (TRANSIENT[name] ?? fallbackDurationMs))
 *                     p < split: y = windup.y * p / split,  rot = windup.rot * p / split
 *                     else:      y = kick.y * exp(-(p - split) * kick.decay), rot likewise
 *
 * `windupKick` is the one entry that ignores the envelope `e`: it has a shape of its own from
 * start to finish, and a half-sine ramp would make a sneeze *arrive* slowly.
 *
 * `ambient: true` marks a rock or wallow that decorates a mood rather than being its content.
 * Those play only with the head-bob setting on (`S.headBob`, off by default); everything else
 * here is a movement the emotion means — a nod, a shake, a sob, a laugh, a sneeze.
 */

/**
 * The ramp a persistent emotion's motion fades in over, ms.
 *
 * A transient gets a half-sine across its whole lifetime instead — see `envelope()` in
 * face/motion.ts. A persistent one has no lifetime to scale by, so it only ramps in.
 */
export const GESTURE_RAMP_MS = 300;

export const HEAD_GESTURES = {
  /** brisk triple nod — a *dip*, which is the difference between a nod and a shrug */
  NODDING: { wave: 'nod', axis: 'y', freqHz: 2.1, amplitude: 9, rot: -0.014 },
  /** quick side-to-side refusal */
  NOPE: { wave: 'shake', axis: 'x', freqHz: 2.4, amplitude: 9, rot: 0.02 },
  /** wind up (head back, inhale), then the kick forward */
  SNEEZING: {
    wave: 'windupKick',
    fallbackDurationMs: 2000,
    split: 0.55,
    windup: { y: -6, rot: -0.02 },
    kick: { y: 12, rot: 0.03, decay: 9 },
  },
  /** head tips back while the mouth is widest, then settles */
  YAWNING: { wave: 'hold', y: -5, rot: -0.015 },
  /** bouncy giggle jitter */
  GIGGLING: { wave: 'negAbsSin', axis: 'y', freqHz: 3, amplitude: 3.5 },
  /** laughter keeps a gentle continuous bounce (persistent — ramps in, never fades) */
  LAUGHING: { wave: 'negAbsSin', axis: 'y', freqHz: 2.4, amplitude: 2.5 },
  /** slow deflating exhale */
  SIGHING: { wave: 'hold', y: 4, rot: 0.012 },
  /** attentive lean toward the speaker */
  LISTENING: { wave: 'hold', x: 3, rot: 0.02 },

  /*
   * ---- the second batch: rolls, wallows and leans read off a reference pack -------------
   *
   * Every number below was measured off a set of forty looping 60 fps head animations, and
   * only the **scale-free** quantities were taken literally: a roll in degrees and a beat in
   * Hz mean the same thing at any size. Translations were *not* copied: the reference's heads
   * are ~390 units wide inside a 512 comp and bounce up to 92 units in a cycle, which is a
   * sticker doing a sticker's job — transferred one to one it would throw this face a third of
   * the frame. So `amplitude` here is authored in our own px against the scale this project
   * already uses (a nod is 13 px, `face/gesture.ts` KIND), and the reference supplied the
   * direction, the rhythm and the roll.
   *
   * `shake` with `axis: 'x'` is the honest wave for a **rock**: one shared phase driving a
   * sideways slide and a roll is exactly what a head tipping side to side does, and it is
   * already in this table's vocabulary — a sixth wave for it would have been a second
   * definition of the same movement.
   */

  /** a slow rock, ±11 degrees — the roll measured on the reference's soft smile */
  COZY: { wave: 'shake', axis: 'x', freqHz: 0.34, amplitude: 6, rot: 0.192, ambient: true },
  /** the head cocked and held, about 2 deg: the reference's −5.2 tipped the open eye into a lozenge */
  WINK: { wave: 'hold', y: -3, rot: -0.04 },
  /** ±19 deg at 0.5 Hz — the widest roll in the reference pack, and it is the party one */
  PARTY: { wave: 'shake', axis: 'x', freqHz: 0.5, amplitude: 8, rot: 0.33 },
  /** a slow vertical wallow: the reference's single tear sinks and rises once per loop */
  SAD: { wave: 'shake', axis: 'y', freqHz: 0.35, amplitude: 9, rot: 0.012, ambient: true },
  /** the same wallow, deeper and slower — the reference's pleading face */
  PLEADING: { wave: 'shake', axis: 'y', freqHz: 0.35, amplitude: 9, rot: 0.014, ambient: true },
  /** each sob heaves the head up: the reference's bawling control null cycles ~1.5 times a second */
  SOBBING: { wave: 'negAbsSin', axis: 'y', freqHz: 1.5, amplitude: 9 },
  /** the same heave, softer and slower */
  CRYING: { wave: 'negAbsSin', axis: 'y', freqHz: 1.1, amplitude: 7 },
  /** a slow greedy lunge, once every other second — the reference's money face */
  PAYDAY: { wave: 'negAbsSin', axis: 'y', freqHz: 0.55, amplitude: 9, ambient: true },
  // SLEEPING deliberately has no entry: a sleeping head only breathes, it never sways.
  /** a slow sick sway — the reference's retching control null rises and falls twice a loop */
  NAUSEOUS: { wave: 'shake', axis: 'y', freqHz: 0.5, amplitude: 9, rot: 0.02, ambient: true },
  /** the world tipping: +5.5/−7 deg across 2.5 s on the reference's spiral eyes */
  DIZZY: { wave: 'shake', axis: 'x', freqHz: 0.4, amplitude: 5, rot: 0.11 },

  // ---- the new emotions this pass introduces ----
  /** head cocked to one side and held, at the reference's 3.3 deg */
  SKEPTICAL: { wave: 'hold', x: 3, rot: 0.058 },
  /** a fast ±8 deg waggle at 2.9 Hz — the reference's tongue-out face */
  TONGUE_OUT: { wave: 'shake', axis: 'x', freqHz: 2.9, amplitude: 5, rot: 0.14 },
  /** a slow, wide ±8 deg roll at 0.76 Hz — the reference's devil */
  DEVILISH: { wave: 'shake', axis: 'x', freqHz: 0.76, amplitude: 5, rot: 0.14, ambient: true },
} as const;

/** One entry above, so a lookup by a run-time emotion name keeps its `wave` discriminant. */
export type HeadGesture = (typeof HEAD_GESTURES)[keyof typeof HEAD_GESTURES];

// =========================================================================================
// The squash beat
// =========================================================================================

/**
 * Squash-and-stretch: the contour that makes a face read as a body rather than a diagram.
 *
 * ## Why it is a second contour and not a fourth field
 *
 * The obvious move was to grow `HeadOffset` a `scale` field and let `headMotion` return it
 * with the rest. Three things say no:
 *
 *  - `HeadOffset` is declared in **face/gesture.ts**, and it is the type a *gesture* answers
 *    with. A nod is a displacement with no pose in it — that is the whole contract the
 *    choreography layer leans on — and a nod that could also squash the head is a nod with a
 *    pose in it.
 *  - The three existing contributors **sum**, and face.ts sums them in one line because that
 *    is what displacements of one head do. Scales do not sum, they multiply, and their
 *    identity is 1 rather than 0 — so folding one into that line means a fourth term with a
 *    different algebra hiding inside an `if (hx || hy || hr)`.
 *  - The whole content of a squash *is* a table of four numbers, which is the exact test this
 *    module was created to apply: tables live here, curves live in face/motion.ts.
 *
 * ## The shape
 *
 *   v  = nodAt(t / 1000, hz, cycles)      // 0..1, the same dip curve a nod is made of
 *   sy = 1 - depth(beat.sy) * v           // depth() applies `gain` and clamps at `maxDepth`
 *   sx = 1 - depth(beat.sx) * v           // sx > 1 widens while sy shortens
 *   both are then multiplied by `1 - depth(hold) * envelope`, a constant shrink or swell
 *
 * `nodAt` rather than a sine, for the reason face/gesture.ts gives for the nod itself: the
 * reference dips are a **train of dips** — 100 → 95 → 100 → 95 → 100 at a fixed step, never
 * rising above rest between them — and a sine would spend half its time stretching. What the
 * reference *does* do, and this model deliberately does not, is ring past rest once at the end
 * of a train (100.7, 102.9, 104 on three of the forty). That overshoot is 0.7–4 % against dips
 * of 5–15 %, and buying it costs a second decay term nobody can read off the table.
 *
 * `cycles` is how many dips, and it ends the train cleanly: `nodAt` returns 0 the moment the
 * count is reached, and it reaches it *at* a zero crossing, so there is nothing to fade.
 */
export interface HeadBeat {
  /** dips per second. The reference's commonest step is 0.17 s between keyframes, i.e. ~2.9 */
  hz: number;
  /** how many dips before the head settles. One is a pop; eight is a shudder */
  cycles: number;
  /** vertical scale at the bottom of a dip, in *reference* units — `gain` adapts it below */
  sy: number;
  /** horizontal scale at the same instant. Omitted means 1: the reference mostly squashes
   * vertically only, and inventing a bulge it does not have would be a different animation */
  sx?: number;
  /** a constant scale held for the emotion's life, under the beat: a cowering shrink (< 1) or
   * an angry swell (> 1). Uniform, because every reference layer that holds one is uniform */
  hold?: number;
}

/**
 * Adapting the reference's percentages to this frame — the one number that is not measured.
 *
 * A 5 % dip is the reference's commonest, and on a ~100 px sticker it reads clearly. Here the
 * face is 480 × 270 logical px drawn at **64 columns → 7.5 px a cell**, the eyes sit at y 105
 * and the squash pivots at y 218, so 5 % moves the eye line 5.6 px — **0.75 of a cell**, which
 * is under the 1.15-cell floor this project keeps re-learning (see the note on `MOODS` in
 * face/gesture.ts, where four of eight moods shipped invisible and the fix was the base
 * amplitude rather than the multipliers).
 *
 * So the table stays a faithful transcription of the reference — auditable against it, entry
 * by entry — and three published constants adapt it. `gain` 1.6 puts the commonest dip at
 * 9.0 px, 1.21 cells, just over the floor. `maxDepth` catches the other end: the deepest
 * reference dips are 85 %, which the gain would turn into 24 % and a face being stood on.
 * `minDepth` catches the shallow end, and it is the one that changes what the table *says*:
 * the reference's 96–98 % dips land at 0.7–0.96 of a cell even after the gain, and a movement
 * of three quarters of a cell is not a small movement, it is no movement — so they are raised.
 *
 * The consequence is worth being plain about: **this frame cannot tell 95 % from 98 %.** Six
 * entries below are authored a percent or two apart because the reference is, and they will
 * all show the same depth. Keeping the measured number and losing the distinction is the
 * honest half of that trade; rounding them all to one value in the table would lose the
 * measurement as well, and the next person to widen the frame would have nothing to restore.
 */
export const SQUASH = {
  /**
   * The y the squash pivots about, logical px.
   *
   * The base of the head, not its middle. The reference's scale nulls all sit at the head
   * layer's own anchor, which is below everything it draws — a thing that squashes keeps its
   * footing and loses height upward. Here that is just under the face's own zone (x 130..350,
   * y 40..215 in the head-shell contract), below the mouth at `ANCHORS.mouthCy` 182.
   */
  pivotY: 218,
  /** reference depth → our depth. See the note above; this is the whole adaptation */
  gain: 1.6,
  /** the deepest squash after the gain, as `1 - sy` */
  maxDepth: 0.2,
  /**
   * The shallowest squash worth drawing, as `1 - sy`.
   *
   * `MIN_CELLS × CELL_PX / (pivotY − ANCHORS.eyeCy)` = 1.15 × 7.5 / 113 = 0.0763, rounded up.
   * Below it the eye line moves less than the grid's own floor and the beat is a flicker.
   */
  minDepth: 0.077,
} as const;

/**
 * The beat per emotion.
 *
 * `sy`/`sx`/`hold` are the reference's own percentages; `hz` is `1 / (2 × the keyframe step)`,
 * because a dip is two keyframes; `cycles` is how many consecutive dips that sticker plays
 * before it rests. Persistent emotions therefore beat **once on arrival and then settle**,
 * which is what our emotions do — the reference loops because a sticker has to.
 */
export const HEAD_BEATS: Record<string, HeadBeat> = {
  // ---- laughter: three even 95 % dips at a 0.17 s step ----
  LAUGHING: { hz: 2.9, cycles: 3, sy: 0.95 },
  /** the same sticker's tail beats measure 98 %, which is the quieter laugh */
  GIGGLING: { hz: 2.9, cycles: 3, sy: 0.97 },

  // ---- the nervous smile: 90 % at a 0.14 s step, then a shallow 98 % alternation ----
  EMBARRASSED: { hz: 3.6, cycles: 2, sy: 0.9 },

  // ---- the soft smile: one 95 % dip every 1.17 s ----
  COZY: { hz: 2.9, cycles: 1, sy: 0.95 },
  HAPPY: { hz: 2.9, cycles: 1, sy: 0.96 },
  /** two hops on arrival — the cue that tells EXCITED from SURPRISED at a glance */
  EXCITED: { hz: 2.9, cycles: 2, sy: 0.93 },
  SMILE: { hz: 2.9, cycles: 1, sy: 0.96 },

  /** the wink dips to 94 % and rebounds to 104 — the rebound is the part not modelled */
  WINK: { hz: 2.9, cycles: 1, sy: 0.94 },
  /** hearts in the eyes: a single 85 % pop, the deepest ordinary dip in the pack */
  LOVE: { hz: 2.9, cycles: 1, sy: 0.85 },

  /** wonder: 85 % in and out inside 0.17 s, the fastest pop measured */
  AMAZED: { hz: 5.9, cycles: 1, sy: 0.85, hold: 0.96 },

  /** the raised brow: 96 % at a 0.16 s step */
  SKEPTICAL: { hz: 3.1, cycles: 1, sy: 0.96 },

  /** the pleading face dips 95 % twice a loop */
  PLEADING: { hz: 3.1, cycles: 1, sy: 0.95 },

  /** the waterfall cry: 90 % at a 0.17 s step */
  SOBBING: { hz: 2.9, cycles: 2, sy: 0.9 },
  CRYING: { hz: 2.9, cycles: 1, sy: 0.92 },

  /**
   * Rage, which is the one entry where the sticker does something no other does: it crushes
   * the head to 90 % over most of a second and then settles it at 105–108 % and holds there.
   * A build and a swell, not a tremor; ANGRY, next door, gets the lighter version.
   */
  FURIOUS: { hz: 0.85, cycles: 1, sy: 0.9, hold: 1.04 },
  ANGRY: { hz: 0.85, cycles: 1, sy: 0.94, hold: 1.03 },

  /** the yawn dips 95 % twice per loop while the mouth is widest */
  YAWNING: { hz: 2.9, cycles: 2, sy: 0.95 },

  /**
   * Fear, and the one place `hold` earns its keep: both fright stickers run *two* scale nulls,
   * one dipping to 90 % on the beat and one holding the whole head at 92.8–94 % for the length
   * of the clip. That second one is the cowering, and no beat expresses it.
   */
  TERRIFIED: { hz: 3.1, cycles: 2, sy: 0.9, hold: 0.94 },
  SCARED: { hz: 3.1, cycles: 1, sy: 0.9, hold: 0.94 },

  /** the knock-out: 92 % on impact (the 110 % rebound after it is not modelled) */
  HIT: { hz: 1.5, cycles: 1, sy: 0.92 },
  /** the dizzy face: 93 % on a slow 0.66 s cycle */
  DIZZY: { hz: 1.5, cycles: 1, sy: 0.93 },

  /** money: an 88 % uniform shrink, the pack's only *uniform* squash outside the fright pair */
  PAYDAY: { hz: 0.8, cycles: 1, sy: 0.88, sx: 0.88 },

  // ---- the emotions this pass introduces ----
  /** tongue out: a uniform 85 % shrink and back, once, slowly */
  TONGUE_OUT: { hz: 1, cycles: 1, sy: 0.85, sx: 0.85 },
  /**
   * The head coming off: the sticker judders the head 3 % *wider* at a 0.06 s step and only
   * then dips it 5 %. One beat carries both, as squash-and-stretch — which is what the two
   * phases add up to and is cheaper than two contours.
   */
  MINDBLOWN: { hz: 8.3, cycles: 4, sy: 0.97, sx: 1.03 },
  /**
   * Freezing: a 98 % shiver at a 0.07 s step, eight cycles, and then the sticker's position
   * track flatlines for the rest of the file. The stopping is the point, so the beat ends.
   *
   * The measured 2 % is 3.6 px even after the gain — a third of a cell — so this is one of the
   * six entries `minDepth` lifts, and it shivers at 7.7 % here. That is the right call rather
   * than a compromise: the sticker is 100 px of screen and this face is 480, and a shiver you
   * cannot see is the emotion's whole first half missing.
   */
  COLD: { hz: 7.1, cycles: 8, sy: 0.98 },
  /** retching: 95 % on the beat while the face itself swells to 113 %, leaning at the viewer */
  NAUSEOUS: { hz: 2.9, cycles: 2, sy: 0.95, hold: 1.06 },
  /** the gasp: one slow 95 % dip, 0.6 s down and back */
  SURPRISED: { hz: 1.7, cycles: 1, sy: 0.95 },
  /** the devil has no scale layer at all; the swell is this file's reading of its slow rise */
  DEVILISH: { hz: 0.7, cycles: 1, sy: 0.96, hold: 1.03 },
};
