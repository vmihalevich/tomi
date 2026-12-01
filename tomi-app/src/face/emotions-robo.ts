import type { EmotionDef } from './types';

/**
 * The faces the robot sticker sheet has and this catalogue did not.
 *
 * A separate module for the same reason face/emotions-extra.ts is one: face/emotions.ts is the
 * *merge point* — it owns the layering order and the name-to-rendition lookup — and another
 * six hundred lines of data in it would bury both. The content lives here as plain tables and
 * emotions.ts spreads them in.
 *
 * Four faces the catalogue had no silhouette for: blowing a kiss, a tongue out at somebody, a
 * head coming apart, and being the devil about it. They are shapes, not moods, and a mood
 * dialled up cannot reach any of them.
 *
 * ## The two measurements every face here is written against
 *
 *  - **The grid.** 480 logical px across 64 columns is 7.5 px a cell. A shut mouth strokes at
 *    `max(5, mOpen)`, so `mOpen` under 8 is not a thin mouth, it is no mouth — POUTING and one
 *    SHY rendition both shipped that way and measured zero lit cells. Nothing below draws a
 *    line thinner than 9.
 *  - **The eye that cancels itself out.** `lidT` keeps what is below a line and `cres` keeps
 *    what is above an arc, so past `lidT + 1.15·cres ≈ 1` there is no eye left at all — see the
 *    note on `cres` in face/types.ts. Every squeezed-shut face here does it with *one* of the
 *    two, or with a chevron, which is a swap and cannot cancel anything.
 *
 * Teeth are the third measurement and it decides a number rather than forbidding one: the band
 * is cut out of the upper half of the opening and scales with it, so it survives the grid from
 * about `mOpen` 24 upward. Every `mTeeth` below sits at 24 or more, which is where the
 * catalogue's own bared-teeth faces (ANGRY's variant, REJOICING) were measured.
 */

// ---- the sheet's own four ---------------------------------------------------------------

export const ROBO_EMOTIONS: Record<string, EmotionDef> = {
  /**
   * Blowing a kiss.
   *
   * The chevrons are the point: this is not LOVE with a different mouth. A kiss is *aimed* —
   * the eyes are shut in the happy angular squeeze the sheet uses everywhere, and the whole
   * expression is a small round pucker slightly off centre with a heart leaving it. `mRound`
   * is what makes that a pucker rather than a small mouth; nothing else in the vocabulary can
   * pull the width toward the height without also shrinking the opening.
   */
  KISSING: {
    base: {
      chev: 1, gby: -2, mW: 20, mOpen: 22, mRound: 0.75, mTaper: 0.15, mSkew: 0.3, mY: 2,
      blush: 0.55, browOp: 0,
    },
    snap: 1.2,
    fx: 'hearts',
  },
  /**
   * Tongue out, eyes screwed shut — the cheeky one, not the sick one.
   *
   * PLAYFUL has a tongue and keeps its eyes open, which makes it a wink with a tongue. This is
   * the whole face committed: an angular squeeze over a wide grin with the tongue right out.
   * The chevrons are shared with the wincing family on purpose — the sheet draws both squeezes
   * the same way — and what separates them is the mouth, which is as far from a wince as the
   * vocabulary goes.
   */
  TONGUE_OUT: {
    base: {
      chev: 1, mW: 54, mOpen: 16, mCurve: 11, mLip: 0.55, mTongue: 1, mTaper: 0.2,
      mCorner: 0.45, blush: 0.5, browOp: 0, shake: 0.05,
    },
    L: { chevA: 90 },
    R: { chevA: -90 },
    snap: 1.5,
  },
  /**
   * The top of the head coming off.
   *
   * Two ringed eyes and a small round O: the face underneath an explosion is doing almost
   * nothing, and that is what sells the explosion. The rings are what separate it from plain
   * surprise; the sparks are the only debris, since scattered pixels read as dirt on the glass.
   */
  MINDBLOWN: {
    base: {
      ring: 1, eyeW: 92, eyeH: 92, eyeR: 46, lidT: 0, gby: -3,
      mW: 22, mOpen: 26, mRound: 0.7, mY: 3,
      browOp: 0, shake: 0.28,
    },
    snap: 2.3,
    fx: 'zap',
  },
  /**
   * Up to something, and enjoying it.
   *
   * MENACING is the same narrowed wedge with the mouth turned *down* — it means "do not". This
   * one grins, and the grin is the whole difference: sharpened eyes over a wide lopsided smile
   * is a face planning something, not a face threatening you. The horns are an overlay, so
   * nothing here depends on them.
   */
  DEVILISH: {
    base: {
      eyeW: 88, eyeH: 46, lidT: 0.3, cres: 0.25, mW: 44, mOpen: 9, mCurve: 15, mSkew: 0.5,
      mCorner: 0.3, browOp: 0,
    },
    L: { lidA: 22, slant: -0.12, rot: -3 },
    R: { lidA: -22, slant: 0.12, rot: 3 },
    snap: 0.9,
    fx: 'embers',
  },
};

// ---- how long the events last ----------------------------------------------------------

/**
 * The three that are events rather than states: a kiss, a raspberry and a head coming apart
 * all *finish*; DEVILISH does not, and a transient duration would hand it back mid-expression.
 */
export const ROBO_TRANSIENT: Record<string, number> = {
  KISSING: 1800,
  TONGUE_OUT: 1900,
  MINDBLOWN: 2200,
};

// ---- glow tints --------------------------------------------------------------------------

export const ROBO_GLOW: Record<string, string | null> = {
  KISSING: '#ff6b9d',
  TONGUE_OUT: '#ffb648',
  MINDBLOWN: '#ff9a4d',
  DEVILISH: '#a04dff',
};

// ---- renditions ---------------------------------------------------------------------------

/**
 * Second readings — the four new faces, and the faces the sheet draws differently from us.
 *
 * The second half is the point of the pass. Emotions the catalogue already had are
 * drawn by the sheet in a silhouette we have no rendition of: a laugh with its eyes screwed
 * shut and its teeth showing, a cry that is two columns of water rather than two drops, dot
 * eyes over a bar of clenched teeth, an X-eyed knockout at two different angles. None of them
 * is the existing face with different numbers — the rule the WIDE_VARIANTS note in
 * face/emotions.ts states is that two renditions differing in seven cells out of nine hundred
 * are one rendition under two names, so every entry below changes the *shape*.
 */
export const ROBO_VARIANTS: Record<string, EmotionDef[]> = {
  // ---- alternatives for the four ----
  KISSING: [
    {
      // the soft one: eyes shut in a crescent rather than an angle, head tilted into it
      base: {
        cres: 0.55, lidT: 0.1, mW: 16, mOpen: 15, mRound: 0.75, mSkew: -0.4, mY: 2,
        blush: 0.7, browY: -74, browOp: 0.4,
      },
      L: { rot: 5 },
      R: { rot: -3 },
      snap: 1,
      fx: 'hearts',
    },
  ],
  TONGUE_OUT: [
    {
      // one eye still open and watching you take it — a raspberry is aimed at somebody
      base: {
        mW: 50, mOpen: 15, mCurve: 10, mLip: 0.6, mTongue: 1, mTaper: 0.2, mCorner: 0.45,
        blush: 0.45, browOp: 0.6,
      },
      L: { eyeW: 40, eyeH: 92, eyeR: 18, browY: -80 },
      R: { chev: 1, chevA: -90 },
      snap: 1.4,
    },
  ],
  MINDBLOWN: [
    {
      // the display itself has blown out: two hollow rings, nothing behind them, mouth open
      base: {
        ring: 1, eyeW: 84, eyeH: 84, eyeR: 42, lidT: 0,
        mW: 24, mOpen: 26, mRound: 0.45, mTaper: 0.25, mY: 3, browOp: 0, shake: 0.34,
      },
      snap: 2.3,
      fx: 'zap',
    },
  ],
  DEVILISH: [
    {
      // filled wedges instead of narrowed eyes: MENACING's shape wearing a grin
      base: {
        tri: 1, chevA: 180, eyeW: 86, eyeH: 62, mW: 46, mOpen: 10, mCurve: 16, mSkew: 0.6,
        mCorner: 0.35, browOp: 0,
      },
      snap: 0.95,
      fx: 'embers',
    },
  ],

  // ---- the sheet's reading of faces we already had ----
  /*
   * The laugh with its eyes screwed shut and its teeth showing.
   *
   * LAUGHING's other three renditions are all crescents and lids, which is the same squeeze
   * drawn softly. The sheet draws it as two hard angles over a grin wide enough to show the
   * whole row of teeth, and the angles are a swap: they replace the eye body outright, so
   * there is no lid arithmetic to get wrong and nothing that can cancel them out.
   */
  LAUGHING: [
    {
      base: {
        chev: 1, mW: 52, mOpen: 26, mCurve: 14, mTeeth: 0.9, mCorner: 0.35, mTaper: 0.2,
        blush: 0.4, browOp: 0, shake: 0.08,
      },
      L: { chevA: 90 },
      R: { chevA: -90 },
      snap: 1.4,
    },
  ],
  // the LED wink: one eye a tall bar, the other collapsed to a single angle
  WINK: [
    {
      base: {
        mW: 24, mOpen: 14, mCurve: 12, mCorner: 0.3, blush: 0.45, browOp: 0,
      },
      L: { eyeW: 40, eyeH: 96, eyeR: 18 },
      R: { chev: 1, chevA: -90 },
      snap: 1.2,
    },
  ],
  // hearts at full size — they scale with `eyeH`, so a bigger eye is a bigger heart, and the
  // mouth gets out of the way. The existing rendition puts a heart in one eye only
  LOVE: [
    {
      base: {
        heart: 1, eyeH: 100, gby: -3, mW: 20, mOpen: 9, mCurve: 14, blush: 1, browOp: 0,
      },
      snap: 1.3,
      fx: 'hearts',
    },
  ],
  // eyes as big as the frame allows, lit, with a lip that will not hold still
  PLEADING: [
    {
      base: {
        eyeW: 94, eyeH: 102, eyeR: 34, lidT: 0, gby: -7,
        mW: 22, mOpen: 9, mCurve: -5, mWob: 0.6, mY: 3, browY: -82, browOp: 1,
      },
      L: { browA: -12, rot: -5 },
      R: { browA: 12, rot: 5 },
      snap: 0.9,
    },
  ],
  /*
   * The waterfall.
   *
   * `tears` is drops, and drops are what SOBBING already has. The sheet cries in two solid
   * columns from eye to chin, which is a different picture and not a heavier one — hence
   * `flood`, the one new effect this pass adds (see face/particles.ts). The face under it is
   * squeezed to a slit rather than shut: a lid this heavy on top of any crescent would leave
   * nothing at all, so the tilt comes off `lidA` and the crescent is not used.
   */
  SOBBING: [
    {
      base: {
        eyeH: 40, eyeR: 12, lidT: 0.55, mW: 34, mOpen: 26, mCurve: -12, mCorner: -0.6,
        mTaper: 0.3, mY: 4, browY: -50, browOp: 1, shake: 0.08,
      },
      L: { lidA: -14, browA: -16 },
      R: { lidA: 14, browA: 16 },
      snap: 0.85,
      fx: 'flood',
    },
  ],
  // two slanted wedges and a thick downturned bar, no brows: the sheet's red-faced rage says
  // it all with the silhouette, where the canonical FURIOUS says it with lids and brows
  FURIOUS: [
    {
      base: {
        eyeW: 90, eyeH: 52, lidT: 0.2, cres: 0.3, mW: 36, mOpen: 10, mCurve: -14,
        mCorner: -0.55, mY: 2, browOp: 0, shake: 0.24,
      },
      L: { lidA: 26, slant: -0.14, rot: -5 },
      R: { lidA: -26, slant: 0.14, rot: 5 },
      snap: 1.9,
      fx: 'embers',
    },
  ],
  // blank tall ovals and a sagging open mouth: the lights are on and nobody is looking out
  TERRIFIED: [
    {
      base: {
        eyeW: 74, eyeH: 104, eyeR: 36, lidT: 0, gby: -2,
        mW: 34, mOpen: 30, mCurve: -12, mCorner: -0.5, mTaper: 0.45, mLip: 0.4, mY: 2,
        browOp: 0, shake: 0.32,
      },
      snap: 2.1,
      fx: 'panic',
    },
  ],
  // dot eyes over a mouth shaped like a falling drop: the sheet's fright is nearly all mouth
  SCARED: [
    {
      base: {
        eyeW: 26, eyeH: 30, eyeR: 13, lidT: 0, gby: -4,
        mW: 26, mOpen: 30, mRound: 0.55, mTaper: 0.45, mLip: 0.25, mY: 4,
        browY: -84, browOp: 0.9, shake: 0.16,
      },
      L: { browA: -10 },
      R: { browA: 10 },
      snap: 1.9,
    },
  ],
  // knocked out: two crosses at different angles and a mouth that has slid off level. The
  // second user of `mCornerA` — one corner up, one down, and the middle left where it was
  HIT: [
    {
      base: {
        cross: 1, mW: 40, mOpen: 9, mCurve: -2, mSkew: 0.9, mCornerA: 0.5, mY: 3,
        browOp: 0, shake: 0.3,
      },
      L: { rot: -12 },
      R: { rot: 16 },
      snap: 2.4,
      fx: 'bang',
    },
  ],
  /*
   * Bigger spirals over a dead flat line.
   *
   * The mouth alone was not enough and that is a measurement: written first as the existing
   * spiral rendition with a wider mouth, this came out **six cells** away from it on the
   * acceptance sheet — two names for one face, which is the exact failure the WIDE_VARIANTS
   * note in face/emotions.ts describes. A spiral's radius is `eyeH · 0.5` and nothing else, so
   * the eye height is the only handle that moves the swirl at all; at 104 it is a quarter
   * wider than the catalogue's other two spiral faces and the difference is no longer subtle.
   */
  DIZZY: [
    {
      base: {
        spiral: 1, eyeW: 100, eyeH: 104, mW: 52, mOpen: 10, mCurve: 0, mY: 4, gby: 2,
        browOp: 0,
      },
      snap: 0.9,
    },
  ],
  /*
   * Currency eyes with a banknote of a tongue hanging out of a jaw that has dropped.
   *
   * The tongue is worth saying out loud: it is an accent-coloured fill *inside* the mouth's
   * own fill, so it changes the colour of lit cells and not which cells are lit. It cannot
   * carry a rendition on its own — the first draft of this one relied on it and measured
   * eighteen cells from the canonical PAYDAY. So the jaw does the work instead (`mLip` 0.75
   * on a 30 px opening) and the signs are drawn a sixth larger, `money` being scaled by
   * `eyeH` in exactly the way the spiral is.
   */
  PAYDAY: [
    {
      base: {
        money: 1, eyeH: 98, mW: 34, mOpen: 30, mCurve: 8, mTongue: 1, mLip: 0.75,
        mTaper: 0.2, mY: 2, browOp: 0,
      },
      snap: 1.5,
      fx: 'coins',
    },
  ],
};
