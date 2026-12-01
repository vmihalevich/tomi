import type { EmotionDef } from './types';

/**
 * The expression pass: the faces the owner asked for by name, plus their renditions.
 *
 * A separate module from face/emotions.ts on purpose. emotions.ts is the *merge point* — it
 * is what the rest of the app imports, it owns the order the tables are layered in, and it
 * owns the resolution of a name to a rendition. Adding another eight hundred lines of data
 * to it would bury all three. So the content lives here, exported as plain tables, and
 * emotions.ts spreads them in.
 *
 * Everything here obeys the same rules as everything else in the catalogue:
 *
 *  - a face is a **sparse diff** over EYE_BASE / MOUTH_BASE / GBASE, so an unmentioned param
 *    is at rest and stays there when a rest value changes;
 *  - `snap` says how fast it arrives, in the data rather than in a branch (see the note on
 *    `snap` in face/types.ts);
 *  - a transient duration means "this plays once and hands the face back";
 *  - every name gets a glow tint, and every name gets at least one alternative rendition,
 *    because a face seen for the tenth time should not be the same face.
 *
 * ## The families
 *
 *  - **fear that waits** — DREAD is not SCARED. A startle is an event and has a shape;
 *    dread is a held state whose whole content is that nothing has happened yet.
 *  - **interest** — INTERESTED leans in, INTRIGUED tilts and raises one brow. CURIOUS
 *    already existed and is the open, uncomplicated one.
 *  - **thinking, four ways** — WONDERING (idle), CONCENTRATING (hard), FORGETTING (the
 *    thread going), DAWNING (the slow arrival). REALIZING is the fast arrival and stays as
 *    it was; DELIBERATING weighs two things rather than chasing one.
 *  - **joy** — REJOICING is loud, RADIANT is lit from inside.
 *  - **the body** — PRESNEEZE is the wind-up SNEEZING never had, FEVERISH the one kind of
 *    unwell the catalogue was missing.
 *  - **agreement and denial, by mood** — nine faces that are the same two gestures at
 *    different temperatures. They are separate emotions rather than one emotion with a
 *    parameter because the *face* differs, not only the beat: agreeing through laughter and
 *    agreeing under stress share a nod and nothing else.
 */

// ---- corrections to the extracted reference data --------------------------------------

/**
 * Param corrections applied on top of the extracted reference data.
 *
 * Why a table here rather than the number in the data. The sixty-six ported faces live in
 * face/emotion-data.ts, which `scripts/extract-data.mjs` prints out of
 * face-grid-prototype.html: it is generated, it is what the port is *verified* against, and
 * the next run of the extractor overwrites anything typed into it by hand. So a measured
 * correction has exactly two honest homes — the prototype itself, which would move the thing
 * the check compares to, or a patch applied after extraction. This is the second, and the
 * catalogue already works this way twice over: `EMO_GLOW` and `SNAP` in face/emotions.ts are
 * both patch tables over these same names, for the same reason and in the same shape.
 *
 * A row is a sparse `EmotionDef` — `base`, `L` and `R` each merged over the extracted one —
 * rather than `Partial<FaceParams>`, for two reasons. What needs correcting is not always an
 * eye param: `mCorner` is mouth vocabulary added after the port (see `ExtraMouth` in
 * face/types.ts) and `Partial<FaceParams>` cannot name it. And it is not always on `base`
 * either: a wink is one eye's `lidT` and lives on `R`, so a base-only row could not reach the
 * param that decides whether the shut eye draws at all.
 *
 * Keep the table small and keep each row's reason inside it. A patch table that grows
 * without its reasons is a second, undocumented reference.
 *
 *  - **SOBBING** — the corners. The prototype gives it `mCurve: -14` with `mOpen: 18`, and
 *    `mCurve` bows the *middle* of the opening down while leaving the corners where a
 *    resting mouth has them. Moving a corner is what `mCorner` is for and the only thing
 *    that does it (see its note in face/types.ts). Without it the face reads at 64 columns
 *    as an open mouth sagging in the middle, and a sob is the other thing: pulled down at
 *    both ends. −0.5 is the measured value — about 5 px of corner drop against a 7.5 px
 *    cell, which is enough to move the corner cells and small enough to leave the opening's
 *    own outline intact.
 */
export const PROTO_PATCH: Record<string, EmotionDef> = {
  SOBBING: { base: { mCorner: -0.5 } },
  /*
   * Blush that arrived by inertia rather than by meaning.
   *
   * The catalogue had 161 renditions of 508 with pink cheeks, which stopped reading as a
   * feeling and started reading as the face's complexion. It is kept where it *is* the
   * expression — embarrassment, love, shame, pride, warmth, a flush — and dropped from the
   * resting and the business-like faces, which is what these five are: three of the idle
   * pool's own neighbours, the begging face, and the one that nods along to music.
   *
   * A patch rather than an edit in emotion-data.ts, for the reason applyProtoPatch exists:
   * that file stays a verbatim extraction of the prototype.
   */
  SMILE: { base: { blush: 0 } },
  PLEADING: { base: { blush: 0 } },
  /*
   * The winking eye. `lidT: 0.96` shuts it to 2.4 px, which is 199 square px of eye — the
   * thinnest thing left in the catalogue and under the 4.0 px SLEEPING holds, which is the
   * value this project already treats as "shut and still drawn". 0.94 is that value, and it
   * is what WINK's own third rendition uses, so the two winks now close by the same amount.
   */
  WINK: { R: { lidT: 0.94 } },
  // a laugh has to open wider than a giggle and less than ECSTATIC, or the ladder flattens
  LAUGHING: { base: { mW: 50, mOpen: 26, mCurve: 10 } },
};

/**
 * Prototype faces redrawn whole, in the house style (see face/emotion-style.ts): a patch
 * row is a diff, and these keep nothing of the original worth diffing against.
 */
const PROTO_REDRAW: Record<string, EmotionDef> = {
  // the top of the joy ladder: big tilted arches, the widest open mouth of the family,
  // looking up. GIGGLING and LAUGHING stay below it on mouth size and on tilt
  ECSTATIC: {
    base: {
      eyeW: 92, eyeH: 94, eyeR: 26, cres: 0.6, gby: -7, mW: 72, mOpen: 30, mCurve: 14,
      mTongue: 0.45, shake: 0.08,
    },
    L: { rot: 6 },
    R: { rot: -6 },
    fx: 'confetti',
  },
  // half-lidded and looking up and away, the mouth barely smiling: a mind somewhere else
  DREAMY: {
    base: { eyeH: 80, eyeR: 24, lidT: 0.4, gbx: 6, gby: -8, mW: 24, mCurve: 10 },
    L: { rot: 4 },
    R: { rot: 4 },
  },
  // tall eyes, brows up, a small round mouth: wonder rather than the jolt of SURPRISED
  AMAZED: {
    base: {
      eyeW: 90, eyeH: 104, eyeR: 27, lidT: 0, gby: -4, mW: 22, mOpen: 24, mRound: 0.7,
      browY: -92, browOp: 0.8,
    },
  },
  // aiming: one eye open on the target, the other narrowed to a slit, the mouth set
  SHOOTING: {
    base: { gbx: 4, mW: 22, mCurve: 0, mOpen: 7 },
    L: { eyeW: 90, eyeH: 88, lidT: 0.06 },
    R: { lidT: 0.6, lidB: 0.24 },
    fx: 'pew',
  },
  // eyes shut in happy arches, the head tilted into the beat (core/loop.ts bobs it)
  VIBING: {
    base: { cres: 0.58, mW: 28, mCurve: 13 },
    L: { rot: 8 },
    R: { rot: 8 },
    fx: 'notes',
  },
  /*
   * The yawn as a caricature: eyes screwed shut and a mouth far wider than the face. The
   * opening is animated by face/drive.ts (wide, hold, close), so these values are the peak.
   */
  YAWNING: {
    base: {
      lidT: 0.56, lidB: 0.3, gby: -3, mW: 150, mOpen: 62, mY: 12, mCurve: 2, mTaper: 0.7,
      mLip: 0.4, mTongue: 0.5,
    },
    L: { rot: -3 },
    R: { rot: 3 },
    snap: 0.8,
  },
};

/**
 * Fold the corrections into a copy of the extracted table.
 *
 * A function rather than one more spread at the merge point, because a spread would replace
 * a whole `EmotionDef` with a one-field one: a row here is a diff over `base`, and `base` is
 * itself a sparse diff over the rest values. Nothing is mutated either — emotion-data.ts's
 * own export stays exactly as extracted, so anyone diffing it against the prototype still
 * sees the prototype.
 *
 * The throw is not defensive noise. A row naming an emotion the extractor no longer prints
 * is silently nothing at all, which is the one way a correction can be lost without any
 * symptom; renaming an emotion is exactly when that happens.
 */
export function applyProtoPatch(
  proto: Record<string, EmotionDef>,
): Record<string, EmotionDef> {
  const out: Record<string, EmotionDef> = { ...proto };
  for (const [name, def] of Object.entries(PROTO_REDRAW)) {
    if (!proto[name]) {
      throw new Error(
        `face/emotions-extra.ts: PROTO_REDRAW names ${name}, which the extracted data does not have`,
      );
    }
    out[name] = def;
  }
  for (const [name, patch] of Object.entries(PROTO_PATCH)) {
    const d = out[name];
    if (!d) {
      throw new Error(
        `face/emotions-extra.ts: PROTO_PATCH names ${name}, which the extracted data does not have`,
      );
    }
    // each section merges only when the row names it, so a def that had no `L`/`R` keeps
    // none: an empty `{}` would read as a per-eye override
    const merged: EmotionDef = { ...d };
    if (patch.base) merged.base = { ...d.base, ...patch.base };
    if (patch.L) merged.L = { ...d.L, ...patch.L };
    if (patch.R) merged.R = { ...d.R, ...patch.R };
    out[name] = merged;
  }
  return out;
}

// ---- fear that waits, and the body ---------------------------------------------------

export const FEAR_EXTRA: Record<string, EmotionDef> = {
  /**
   * The wind-up. Eyes screwing shut, brows climbing, the gaze pulled up — and the mouth
   * already open for what is about to happen. SNEEZING is the release and keeps its own def.
   */
  PRESNEEZE: {
    base: {
      lidT: 0.5, lidB: 0.18, gby: -9, mW: 26, mOpen: 22, mCurve: 2, mRound: 0.45,
      mTaper: 0.2, mLip: 0.2, browY: -88, browOp: 1, shake: 0.09,
    },
    L: { browA: -8, rot: -3 },
    R: { browA: 8, rot: 3 },
    snap: 1.3,
  },
};

// ---- interest ------------------------------------------------------------------------

export const INTEREST_EXTRA: Record<string, EmotionDef> = {
};

// ---- thinking, four ways, and deliberation -------------------------------------------

export const THOUGHT_EXTRA: Record<string, EmotionDef> = {
  /**
   * The penny dropping *slowly*.
   *
   * REALIZING is the same event at `snap` 2.2 and is a jolt. At 0.45 the identical geometry
   * becomes something else entirely: you can watch it arrive. That is the clearest thing in
   * the catalogue that arrival speed is part of an expression and not a rendering detail.
   */
  DAWNING: {
    base: { eyeW: 88, eyeH: 92, eyeR: 26, lidT: 0, gby: -5, mW: 18, mOpen: 14, mRound: 0.6 },
    snap: 0.45,
  },
};

// ---- joy -----------------------------------------------------------------------------

export const JOY_EXTRA: Record<string, EmotionDef> = {
};

// ---- agreement and denial, by mood ---------------------------------------------------

/**
 * Nine faces for two gestures.
 *
 * The head motion is in face/motion.ts, generated from one table so that all nine are the
 * same nod and the same shake at different temperatures. What is here is the *face* each one
 * wears while it does it, and the point of the family is that those faces have almost
 * nothing in common: an enthusiastic yes and a stressed yes agree about the answer and about
 * nothing else.
 */
export const AGREE_EXTRA: Record<string, EmotionDef> = {
};

// ---- how long the transients last ----------------------------------------------------

export const EXTRA_TRANSIENT_2: Record<string, number> = {
  PRESNEEZE: 1400,
  DAWNING: 2200,
};

// ---- glow tints ----------------------------------------------------------------------

export const EXTRA_GLOW_2: Record<string, string | null> = {
  PRESNEEZE: '#a3b3a8',
  DAWNING: '#ffe07f',
};

// ---- renditions ----------------------------------------------------------------------

/**
 * Second and third faces for everything above, plus extra renditions for the emotions the
 * owner's list names that the catalogue already had.
 *
 * Two things they are for. The obvious one is variety — the tenth wink should not be the
 * ninth wink. The less obvious one is *range*: a variant is where an emotion gets to try the
 * far end of the vocabulary without risking its canonical rendition, which is why the
 * caricature yawn, the bared-teeth snarl and the tongue-out wink are all here rather than in
 * the tables above.
 */
export const EXTRA_VARIANTS: Record<string, EmotionDef[]> = {
  // ---- the caricature range ----
  /*
   * The yawn the owner asked for: a mouth wider than the eyes, spanning the whole imaginary
   * head. Every number in it is against a measured limit.
   *
   *  - `mW` 244 ⇒ half-width 122, so the mouth runs x 118…362 against the eyes' own
   *    142…338. Wider than the eyes, and 118 px of clearance inside the 480-wide frame.
   *  - `mY` 12 and `mOpen` 64 ⇒ the opening runs y 148…268: it starts just below the eyes
   *    (which end at 147) and stops 2 px inside the bottom of the frame. Any more of either
   *    and it clips.
   *  - `mTaper` 0.8 pulls it into a lens, which is what a stretched mouth is; a plain
   *    ellipse this size reads as a hole cut in the display.
   *  - `mTeeth` 0.9 survives the grid *here* and nowhere smaller — the band is 24 px at this
   *    opening and three grid cells at the default resolution.
   */
  YAWNING: [
    {
      base: {
        cres: 0.28, lidT: 0.4, gby: 4, mW: 244, mOpen: 64, mY: 12, mCurve: 4,
        mTaper: 0.8, mLip: 0.5, mTeeth: 0.9, mTongue: 0.5, browY: -50, browOp: 0.3,
      },
      L: { rot: -4 },
      R: { rot: 4 },
      snap: 0.6,
    },
    {
      // the small polite one, behind a hand it does not have: barely open, eyes watering
      base: {
        lidT: 0.78, gby: 5, mW: 20, mOpen: 20, mRound: 0.6, mY: 3, browY: -52,
        browOp: 0.4,
      },
      snap: 0.8,
      fx: 'tears',
    },
  ],
  // bared teeth: the one angry face that opens its mouth, and it needs `mTeeth` to not read
  // as a shout
  ANGRY: [
    {
      base: {
        eyeH: 70, lidT: 0.4, gby: 1, mW: 44, mOpen: 26, mCurve: -9, mTeeth: 0.95,
        mTaper: 0.35, mY: 2, browY: -44, browOp: 1, shake: 0.14,
      },
      L: { browA: 20, lidA: 16 },
      R: { browA: -20, lidA: -16 },
      snap: 1.8,
      fx: 'embers',
    },
  ],
  // ---- winking, flirting, coquettishness ----
  WINK: [
    {
      // the slow, deliberate one, with the tongue just showing
      base: {
        cres: 0.3, mW: 50, mOpen: 13, mCurve: 10, mCorner: 0.45, mTongue: 0.55, mLip: 0.6,
        blush: 0.5, browY: -74,
      },
      L: { browA: -7 },
      // `lidT: 1` shuts the lid one px *past* the eye, so the winking side drew nothing at
      // all rather than the closed line a wink is made of. 0.94 is SLEEPING's own value and
      // leaves the 4 px that reads as a shut eye
      R: { lidT: 0.94, cres: 0, browA: 5, browY: -58 },
      snap: 0.85,
    },
    {
      // both eyes shut for a beat, one already opening — the wink caught mid-way
      base: { mW: 40, mCurve: 19, mCorner: 0.3, blush: 0.4, browY: -76, browOp: 0.4 },
      L: { cres: 0.62, rot: 4 },
      R: { lidT: 0.88, rot: -4 },
      snap: 1.4,
    },
  ],
  // the release, with the spray the effect list existed for. The canonical SNEEZING is
  // generated and cannot carry an fx, so this is where the droplets live
  SNEEZING: [
    {
      base: {
        cres: 0.68, mW: 34, mOpen: 30, mCurve: -4, mRound: 0.3, mLip: 0.5,
        mTaper: 0.25, mY: 3, browY: -70, browOp: 0.6, shake: 0.2,
      },
      snap: 2.2,
      fx: 'spray',
    },
  ],
  SINGING: [
    {
      base: {
        cres: 0.64, gby: -7, mW: 30, mOpen: 26, mRound: 0.55, mLip: 0.4,
        mTongue: 0.3, browY: -80, browOp: 0.3,
      },
      L: { rot: 5 },
      R: { rot: -5 },
      snap: 1.2,
      fx: 'music',
    },
  ],
  SICK: [
    {
      // the same illness a day later: less drama, more decay
      base: {
        squig: 0.9, eyeW: 84, eyeH: 72, lidT: 0.3, gby: 4, mW: 26, mOpen: 6,
        mCurve: -6, mCorner: -0.35, mY: 4, browY: -50, browOp: 0.5,
      },
      snap: 0.6,
      fx: 'germs',
    },
  ],
  // ---- the new faces get their own alternatives ----
  PRESNEEZE: [
    {
      // eyes fully shut, head further back, mouth already committed
      base: {
        lidT: 0.46, lidB: 0.16, gby: -6, mW: 30, mOpen: 28, mRound: 0.35, mTaper: 0.3,
        mLip: 0.35, browY: -84, browOp: 0.8, shake: 0.14,
      },
      snap: 1.5,
    },
  ],
  DAWNING: [
    {
      // it dawns as a smile rather than as a shock
      base: { eyeH: 90, cres: 0.22, gby: -5, mW: 30, mCurve: 14, mCorner: 0.35 },
      snap: 0.5,
    },
  ],
};
