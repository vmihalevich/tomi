import type { EmotionDef, EyeParams } from './types';
import { EMOTIONS as PROTO, TRANSIENT as PROTO_TRANSIENT } from './emotion-data';
import { EMO_GLOW } from '@/config/themes';
import {
  FEAR_EXTRA, INTEREST_EXTRA, THOUGHT_EXTRA, JOY_EXTRA, AGREE_EXTRA,
  EXTRA_TRANSIENT_2, EXTRA_GLOW_2, EXTRA_VARIANTS, applyProtoPatch,
} from './emotions-extra';
import {
  ROBO_EMOTIONS, ROBO_TRANSIENT, ROBO_GLOW, ROBO_VARIANTS,
} from './emotions-robo';
import { styleDef } from './emotion-style';
import { META, CANONICAL, ALIASES, canonical, resolveEmotion } from './emotion-families';

/**
 * The extracted reference data with face/emotions-extra.ts's measured corrections folded in.
 *
 * Hoisted rather than applied inline at the merge below, because the mirrored renditions are
 * built from this table as well — and a mirror taken from the *unpatched* `PROTO` would carry
 * the very number the patch exists to replace, on a face nobody thinks to re-measure. That
 * was harmless while the only row was SOBBING's mouth (it has no mirror) and stopped being
 * harmless the moment a row touched `WINK`'s shut eye, which does.
 */
const PROTO_FIXED = applyProtoPatch(PROTO);

/**
 * The emotion catalogue the rest of the app reads.
 *
 * emotion-data.ts is generated from the prototype and must stay byte-identical to it,
 * so everything added after the port — new emotions, gesture states, per-emotion visual
 * variants — lives here and is merged on top. Import EMOTIONS/TRANSIENT/EMOTION_NAMES
 * from this module, never from emotion-data directly (only BASE/MBASE/EYE_DX stay there).
 */

// ---- new emotions ------------------------------------------------------------------

/** Extra neutrals: subtle enough to rotate through at rest without reading as a mood. */
const NEUTRAL_EXTRA: Record<string, EmotionDef> = {
  // Deliberately *not* "CALM with a slightly different lid": that is what this was, at a
  // scan distance of 0.39 from it, and the two were indistinguishable on screen. Serenity
  // is the relaxed bottom arc — eyes resting low and content rather than merely half shut.
  SERENE: {
    base: { arcB: 0.34, lidT: 0.3, mCurve: 7, mW: 24, gby: 3, browY: -72, browOp: 0.4 },
    snap: 0.5,
  },
  // tucked in: eyes shut in soft arches, a low gaze, a small closed smile
  COZY: { base: { cres: 0.45, eyeR: 24, gby: 3, mW: 24, mCurve: 10 }, snap: 0.55 },
};

const EXPRESSIVE_EXTRA: Record<string, EmotionDef> = {
  OFFENDED: {
    base: { gbx: -10, gby: 2, lidT: 0.42, mW: 22, mCurve: -7, mY: 4, browY: -56 },
    L: { browA: -10, rot: -5 },
    R: { browA: 10, rot: 5 },
  },
  EMBARRASSED: {
    base: { gbx: -6, gby: 7, lidT: 0.38, blush: 1, mW: 24, mCurve: 4, mSkew: 0.5, browY: -60 },
    fx: 'sweat',
  },
  DISGUSTED: {
    base: { lidT: 0.35, lidB: 0.22, gbx: -6, mW: 28, mCurve: -13, mSkew: 0.8, mY: 4, browY: -52 },
    L: { browA: 8 },
    R: { lidT: 0.5, browA: -12 },
  },
  HOPEFUL: {
    base: { eyeW: 90, eyeH: 92, gby: -7, mW: 28, mCurve: 10, blush: 0.15 },
    L: { browA: -9, browY: -80 },
    R: { browA: 9, browY: -80 },
  },
};

/**
 * Read off the two reference sheets.
 *
 * The eye-shape chart (six basics plus their sub-faces) needs no new vocabulary: a slanted
 * upper lid, a bottom crescent and opposite eye tilts cover its whole silhouette language,
 * and everything it has that we lacked is here. The LED-grid sheet does need it — spirals,
 * a four-point twinkle, currency eyes and chevrons had no representation at all, and those
 * shapes came in as swap params (see face/params.ts and face/shapes.ts).
 */
const SHEET_EXTRA: Record<string, EmotionDef> = {
  // ---- sub-faces of sadness ----
  // caught out: a curved band low in the eye, looking down and away. The band is the eye's
  // own rounded bottom under a heavy lid — the crescent cuts from below and would fight it
  GUILTY: {
    base: {
      eyeR: 34, lidT: 0.62, gbx: -8, gby: 8, mW: 22, mCurve: -6, mSkew: 0.4, mY: 4,
      blush: 0.35, browY: -56,
    },
    L: { browA: -9 },
    R: { browA: 9 },
  },
  // ---- the LED grid ----
  // nodding off: lids nearly down, the gaze sinking, the mouth fallen open
  DOZING: {
    base: { lidT: 0.7, gby: 6, mW: 16, mOpen: 12, mRound: 0.6, mY: 4 },
    snap: 0.5,
    fx: 'zzz',
  },
};

/**
 * Conversational gestures: they enter from whatever the face was doing, play once
 * (TRANSIENT below) and hand the face back. Their motion (nod / head-shake / sneeze
 * kick) is procedural — see motion.ts — because springs alone can't oscillate.
 */
const GESTURE_EXTRA: Record<string, EmotionDef> = {
  NODDING: { base: { cres: 0.22, mCurve: 15, mW: 34 } },
  NOPE: { base: { lidT: 0.28, mCurve: -7, mW: 30, browY: -56, browOp: 1 } },
  LISTENING: { base: { eyeW: 88, eyeH: 90, mW: 18, mOpen: 3, mCurve: 6, browY: -76, gby: -2 } },
  // the release: eyes screwed into > <, the mouth thrown open, the whole face jolting
  SNEEZING: {
    base: { chev: 1, gby: 4, mW: 30, mOpen: 26, mRound: 0.5, mY: 2, shake: 0.18 },
    L: { chevA: 90 },
    R: { chevA: -90 },
    snap: 2.2,
    fx: 'spray',
  },
  SIGHING: {
    base: { lidT: 0.55, gby: 4, mW: 26, mOpen: 9, mCurve: -4, browY: -56 },
    L: { browA: -8 },
    R: { browA: 8 },
  },
  EYEROLL: { base: { gby: -11, lidT: 0.38, mW: 28, mCurve: -6, mY: 3, browY: -62 } },
};

/**
 * Faces the overlay layer needs, and the ones that came with it.
 *
 * The first four exist because a script has to be able to say "now look at the work" and
 * "now look up and think" without touching the gaze itself — an act that moved the eyes
 * directly would be a second face-owner, and the priority chain exists precisely so there
 * is only ever one. So the *look* is part of the emotion: PONDERING looks up, WRITING looks
 * down, and the thought bubble's gate reads the difference. See face/choreography.ts.
 *
 * The rest are what the brief asked for as "more emotions, more variety" — chosen for gaps
 * in the existing hundred rather than for the count: there was no flat deadpan, nothing
 * between TIRED and SLEEPING, no "impressed" that was not also "surprised", and nothing at
 * all for being rained on or dazzled.
 */
const ACT_EXTRA: Record<string, EmotionDef> = {
  // eyes down on the page — the writing half
  WRITING: {
    base: {
      eyeH: 76, lidT: 0.34, gby: 8, mW: 22, mCurve: 1, mOpen: 2, mY: 2,
      browY: -54, browOp: 0.9,
    },
    L: { browA: 5 },
    R: { browA: -5 },
  },
  READING: {
    base: { eyeH: 78, lidT: 0.3, gbx: -8, gby: 7, mW: 24, mCurve: 5, browY: -58 },
  },
  // the idea arriving: big bright eyes lifted by the cheeks, looking up, an open smile
  INSPIRED: {
    base: {
      eyeW: 92, eyeH: 96, eyeR: 26, lidB: 0.18, gby: -9, mW: 32, mOpen: 20, mCurve: 14,
      mRound: 0.2,
    },
    snap: 1.4,
    fx: 'ping',
  },
  // past TIRED and not yet asleep: the eyes are slivers but they are still open
  EXHAUSTED: {
    base: {
      eyeH: 26, eyeR: 10, lidT: 0.4, gby: 6, mW: 24, mOpen: 8, mCurve: -4, mY: 5,
      browY: -46, browOp: 0.4,
    },
    L: { lidA: -12, rot: -6 },
    R: { lidA: 12, rot: 6 },
  },
};

/**
 * The social register.
 *
 * The gap this fills: the catalogue could be pleased, cross, sad or amazed, and had almost
 * nothing for the things a face does *at another person* — deferring, conspiring, apologising,
 * being unimpressed-but-amused, wanting this to be over. A companion spends most of its
 * screen time in exactly that register, and "HAPPY at 40%" is not it.
 *
 * Several of these get their movement from face/drive.ts (a sidelong check, an impatient
 * flick) and face/motion.ts (a lean, a dip), because the pose alone would be a still.
 */
const SOCIAL_EXTRA: Record<string, EmotionDef> = {
  IMPATIENT: {
    base: { eyeH: 62, lidT: 0.38, mW: 24, mCurve: -2, mOpen: 0, mY: 2, browOp: 1 },
    L: { browY: -50, browA: 6 },
    R: { browY: -66, browA: -3 },
  },
  // heavy lids slanted in, chin up, a wide smirk: pleased with itself at your expense
  GLOATING: {
    base: { lidT: 0.48, lidB: 0.1, gby: 5, mW: 38, mCurve: 16, mSkew: 0.55 },
    L: { lidA: 12 },
    R: { lidA: -12 },
  },
  // affection with the volume down — LOVE has hearts and blush, this is the everyday version
  FOND: {
    base: { cres: 0.42, lidT: 0.22, mW: 32, mCurve: 15, blush: 0.3, browY: -72, browOp: 0.7 },
    L: { rot: 3 },
    R: { rot: -3 },
    snap: 0.6,
  },
};

/**
 * Cognitive states.
 *
 * THINKING, PENSIVE, PONDERING and FOCUSED all meant roughly "the eyes are busy". These are
 * the specific ones: retrieving something, working through something in steps, and — the two
 * the brief actually asked for — losing the thread and getting it back.
 *
 * Three of them lean on the new hollow-eye cut (`ring`), which is what a screen has instead
 * of a thousand-yard stare.
 */
const COGNITIVE_EXTRA: Record<string, EmotionDef> = {
  // two hollow rings and nothing else moving: the honest face of "I am waiting on something"
  BUFFERING: {
    base: {
      ring: 1, eyeW: 82, eyeH: 82, eyeR: 40, mW: 22, mCurve: 0, mOpen: 3, browOp: 0,
    },
    snap: 1.3,
    fx: 'dots',
  },
  // two wide visor bars sweeping (face/drive.ts), the mouth a flat line
  SCANNING: {
    base: { eyeW: 88, eyeH: 44, eyeR: 12, lidT: 0, mW: 20, mCurve: 0, mOpen: 7 },
    snap: 1.4,
    fx: 'ping',
  },
  DISTRACTED: {
    base: { eyeH: 84, lidT: 0.1, mW: 24, mCurve: 5, mOpen: 6 },
    L: { browY: -70 },
    R: { browY: -62 },
  },
};

/**
 * Physical states — the body, not the mood.
 *
 * The port had COLD, HOT, SICK, NAUSEOUS and COUGHING and stopped there. Everything here is
 * a sensation with a face of its own, and the transients (a startle, a flinch, a hiccup, a
 * stretch) are the ones that make the face look *inhabited* rather than displayed.
 */
const PHYSICAL_EXTRA: Record<string, EmotionDef> = {
  HUNGRY: {
    base: {
      eyeW: 88, eyeH: 90, lidT: 0.06, gby: 4, mW: 22, mOpen: 8, mCurve: 6,
      browY: -74,
    },
    fx: 'drool',
  },
  // SURPRISED is a state you can hold; a startle is an event, and it has to *land*
  STARTLED: {
    base: {
      eyeW: 96, eyeH: 102, eyeR: 34, lidT: 0, mW: 20, mOpen: 20, mCurve: -2,
      browY: -92, browOp: 1, shake: 0.26,
    },
    snap: 2.4,
    fx: 'bang',
  },
  ZAPPED: {
    base: { cross: 0.9, mW: 28, mOpen: 16, mCurve: 0, browOp: 0, shake: 0.5 },
    snap: 2.3,
    fx: 'zap',
  },
  HICCUP: {
    base: {
      eyeW: 88, eyeH: 92, lidT: 0, mW: 18, mOpen: 8, mCurve: 2, browY: -86, browOp: 0.9,
    },
    snap: 2,
  },
  // A squeezed-shut eye has to be shut and still *there*. `cres` past ~0.85 on top of any
  // real `lidT` deletes the eye outright — at 64 columns the surviving sliver is thinner than
  // a cell and the face renders as two brows and a mouth. A heavy lid with a modest crescent
  // reads as the same squeeze and leaves a band you can see, which is what YAWNING does.
  STRETCHING: {
    // the note above is right and these numbers were not: 0.3 under a 0.72 lid still cleared
    // the eye by 4 px. 0.2 is the largest crescent this lid can carry and leave a band
    base: { cres: 0.2, lidT: 0.72, mW: 24, mOpen: 22, mCurve: 4, browY: -60, browOp: 0.5 },
    snap: 0.9,
  },
};

/**
 * The low-key states a companion actually spends most of its time in.
 *
 * This is the group the catalogue was thinnest in and the one that matters most: between two
 * exchanges the face is not HAPPY or SAD, it is waiting, or humming, or slouched, or still
 * coming round. All of them are slow (`snap` well under 1) because none of them *arrive* —
 * they settle.
 */
const EVERYDAY_EXTRA: Record<string, EmotionDef> = {
};

/**
 * States that only make sense because this face is a screen.
 *
 * GLITCHING was the only one, and it was doing a lot of work on its own. Leaning into the
 * device rather than hiding it is cheap character: nothing else in the catalogue can be
 * *booting*.
 */
const MACHINE_EXTRA: Record<string, EmotionDef> = {
  // two small square pixels coming up, the mouth not drawn in yet
  BOOTING: {
    base: { eyeW: 40, eyeH: 40, eyeR: 8, lidT: 0, mW: 10, mCurve: 0, mOpen: 7, shake: 0.12 },
    snap: 2.1,
    fx: 'bits',
  },
  // two hairlines and nothing else. DEADPAN has an opinion; this one is not there
  OFFLINE: {
    base: {
      eyeW: 74, eyeH: 12, eyeR: 6, lidT: 0, mW: 26, mCurve: 0, mOpen: 3, browOp: 0,
    },
    snap: 0.7,
  },
};

/**
 * The feelings the hundred-and-twenty-five still had no face for.
 *
 * Each one is here because a neighbour was doing its job badly: ANGRY is hot and open and
 * had to stand in for cold fury; OFFENDED had to stand in for indignation; and there was
 * nothing at all between "sad" and "this specific person did this to me".
 */
const FEELING_EXTRA: Record<string, EmotionDef> = {
  // TERRIFIED is frozen; panic moves. The darting comes from face/drive.ts
  PANICKED: {
    base: {
      eyeW: 82, eyeH: 92, lidT: 0, mW: 24, mOpen: 17, mCurve: -5, browY: -88,
      browOp: 1, shake: 0.18,
    },
    snap: 2,
    fx: 'sweat',
  },
  // same crescent budget as STRETCHING above, and for the same reason — and, like
  // STRETCHING, it was over that budget: 0.5 under a 0.66 lid left -18 px of eye. 0.22 is
  // what fits, and shame is carried by the heavy lid rather than by the crescent anyway
  MORTIFIED: {
    base: {
      cres: 0.26, lidT: 0.66, mW: 18, mCurve: -6, mSkew: 0.5, mOpen: 5, mY: 4, blush: 1,
      shake: 0.1, browY: -66, browOp: 0.5,
    },
    snap: 1.4,
    fx: 'steam',
  },
  // GREEDY is the wanting; this is the arriving
  PAYDAY: {
    base: { money: 1, mW: 44, mOpen: 14, mCurve: 20, browOp: 0 },
    snap: 1.5,
    fx: 'coins',
  },
};

const EXTRA_TRANSIENT: Record<string, number> = {
  NODDING: 1700,
  NOPE: 1700,
  LISTENING: 3200,
  SNEEZING: 2000,
  SIGHING: 2600,
  EYEROLL: 1700,
  STARTLED: 1300,
  ZAPPED: 1400,
  HICCUP: 1100,
  STRETCHING: 2600,
  BOOTING: 2200,
};

/** Glow tints for the extras; EMO_GLOW itself is generated, so it's patched, not edited. */
const EXTRA_GLOW: Record<string, string | null> = {
  SERENE: null,
  COZY: null,
  OFFENDED: '#b0a4ff',
  EMBARRASSED: '#ff8fb3',
  DISGUSTED: '#9dd06b',
  HOPEFUL: '#7fe3c0',
  NODDING: '#7fe3c0',
  NOPE: '#c56b4d',
  LISTENING: '#6fd9ff',
  SNEEZING: '#a3b3a8',
  SIGHING: '#7f9cff',
  EYEROLL: '#8fa3ad',
  GUILTY: '#a58fd0',
  DOZING: '#6b7fff',
  WRITING: '#7fe3c0',
  READING: '#8fc0ff',
  INSPIRED: '#ffe07f',
  EXHAUSTED: '#7f8cb3',

  // ---- social ----
  IMPATIENT: '#c9a24d',
  GLOATING: '#9dff6b',
  FOND: '#ff9dc0',
  // ---- cognitive ----
  BUFFERING: '#6fb7ff',
  SCANNING: '#45ff70',
  DISTRACTED: '#9db3c5',
  // ---- physical ----
  HUNGRY: '#ffb648',
  STARTLED: '#ffd24d',
  ZAPPED: '#ffee4d',
  HICCUP: '#7fd6ff',
  STRETCHING: '#7fe3c0',
  // ---- machine ----
  BOOTING: '#45ff70',
  OFFLINE: '#5f6a70',
  // ---- feelings ----
  PANICKED: '#e8d24d',
  MORTIFIED: '#ff6b9d',
  PAYDAY: '#ffd24d',
};
Object.assign(EMO_GLOW, EXTRA_GLOW, EXTRA_GLOW_2, ROBO_GLOW);
// core/grid.ts looks the tint up by the name face/state.ts holds, which may be an alias: every
// alias wears its canonical face's tint, and names that are neither are dropped
for (const k of Object.keys(EMO_GLOW)) {
  if (!Object.hasOwn(META, k) && !Object.hasOwn(ALIASES, k)) delete EMO_GLOW[k];
}
for (const a of Object.keys(ALIASES)) {
  const c = canonical(a);
  if (Object.hasOwn(EMO_GLOW, c)) EMO_GLOW[a] = EMO_GLOW[c];
  else delete EMO_GLOW[a];
}

/**
 * Arrival speed for emotions whose definition cannot carry one.
 *
 * `EmotionDef.snap` is the right place for this and every emotion added in this module uses
 * it. The prototype's own sixty-six cannot: their defs live in the generated
 * emotion-data.ts, which has to stay byte-identical to face-grid-prototype.html. So they are
 * patched here, exactly the way EMO_GLOW is, and for the same reason.
 *
 * Unlisted means 1. The numbers say what kind of thing the emotion is: a shock lands, a
 * mood settles, and sleep takes its time.
 */
const SNAP: Record<string, number> = {
  // shocks and impacts — they have to be *there* before you noticed them arriving
  HIT: 2.4,
  TERRIFIED: 2.1,
  SURPRISED: 2,
  SCARED: 1.9,
  FURIOUS: 1.9,
  COUGHING: 1.8,
  ANGRY: 1.7,
  AMAZED: 1.6,
  EXCITED: 1.5,
  SHOOTING: 1.5,
  DIZZY: 1.4,
  ECSTATIC: 1.35,
  LAUGHING: 1.3,
  GIGGLING: 1.3,
  PARTY: 1.3,
  NAUSEOUS: 1.2,
  // moods — they are not events and must not look like them
  SMILE: 0.85,
  NEUTRAL: 0.8,
  SOBBING: 0.8,
  CRYING: 0.85,
  SAD: 0.7,
  BORED: 0.65,
  CALM: 0.6,
  MELANCHOLY: 0.6,
  TIRED: 0.6,
  VIBING: 0.6,
  SLEEPY: 0.55,
  DREAMY: 0.5,
  SNOOZY: 0.5,
  COLD: 1.1,
  HOT: 0.75,
  SICK: 0.7,
  // falling asleep is the slowest thing the face does
  SLEEPING: 0.4,
};

/** How fast a rendition should arrive: its own `snap`, else the patch table, else 1. */
export const snapFor = (name: string, d: EmotionDef): number => d.snap ?? SNAP[name] ?? 1;

// ---- merged catalogue ---------------------------------------------------------------

const MERGED: Record<string, EmotionDef> = {
  // the extracted reference data, patched — see PROTO_FIXED above and PROTO_PATCH in
  // face/emotions-extra.ts for why a correction cannot live in the generated file
  ...PROTO_FIXED,
  ...NEUTRAL_EXTRA,
  ...EXPRESSIVE_EXTRA,
  ...SHEET_EXTRA,
  ...GESTURE_EXTRA,
  ...ACT_EXTRA,
  ...SOCIAL_EXTRA,
  ...COGNITIVE_EXTRA,
  ...PHYSICAL_EXTRA,
  ...EVERYDAY_EXTRA,
  ...MACHINE_EXTRA,
  ...FEELING_EXTRA,
  ...FEAR_EXTRA,
  ...INTEREST_EXTRA,
  ...THOUGHT_EXTRA,
  ...JOY_EXTRA,
  ...AGREE_EXTRA,
  ...ROBO_EMOTIONS,
};

/**
 * The canonical catalogue, in face/emotion-families.ts order.
 *
 * emotion-data.ts is generated from the prototype and still carries the retired names, so the
 * catalogue is picked by `CANONICAL` rather than spread. Alias names resolve through
 * non-enumerable keys: `name in EMOTIONS` and `EMOTIONS[name]` accept them, while
 * `Object.keys` (and so `EMOTION_NAMES`) lists canonical names only.
 */
export const EMOTIONS: Record<string, EmotionDef> = (() => {
  const o: Record<string, EmotionDef> = {};
  for (const n of CANONICAL) {
    const d = MERGED[n];
    if (!d) throw new Error(`emotion ${n} is in META but has no definition`);
    o[n] = styleDef(n, META[n as keyof typeof META].family, d, n);
  }
  for (const a of Object.keys(ALIASES)) {
    Object.defineProperty(o, a, { value: o[canonical(a)], enumerable: false });
  }
  return o;
})();

export const TRANSIENT: Record<string, number> = Object.fromEntries(
  Object.entries({
    ...PROTO_TRANSIENT,
    ...EXTRA_TRANSIENT,
    ...EXTRA_TRANSIENT_2,
    ...ROBO_TRANSIENT,
  }).filter(([n]) => Object.hasOwn(META, n)),
);

export const EMOTION_NAMES: readonly string[] = CANONICAL;

/**
 * The model's vocabulary: canonical names minus what only the app may claim.
 *
 * Dropped: device states (the `system` family), the sleep ladder past drowsy, involuntary
 * impacts and startles the reaction layer plays, and the game face. Aliases are never
 * offered — an old name in a reply still resolves, it just is not advertised.
 */
const NOT_FOR_MODEL = new Set([
  'SLEEPING', 'SNOOZY', 'DOZING', 'HIT', 'HICCUP', 'COUGHING', 'STARTLED', 'SHOOTING',
]);
export const PROMPT_EMOTIONS: readonly string[] = CANONICAL.filter(
  (n) => META[n].family !== 'system' && !NOT_FOR_MODEL.has(n),
);

/**
 * Idle pool: the face drifts between these when nothing is happening.
 *
 * Everything here has to be subtle enough not to read as a mood — the pool is what the face
 * does when it has nothing to say, so a viewer who watches it for a minute should see it
 * being alive, not cycling through opinions.
 */
export const NEUTRAL_POOL = ['NEUTRAL', 'CALM', 'SERENE', 'COZY', 'DISTRACTED'];

// ---- variants -----------------------------------------------------------------------

/**
 * Angle-like params flip sign when an eye moves to the other side of the face.
 *
 * Forgetting one of these produces a *half*-mirrored face — a bug that reads as "the variant
 * looks slightly wrong" rather than as a crash.
 */
const MIRROR_SIGNED = ['rot', 'lidA', 'browA', 'chevA', 'slant'] as const;

/**
 * The left-right quantities that only exist on `base`: gaze direction, the mouth's lean, and
 * the mouth's corner asymmetry. Separate from `MIRROR_SIGNED` because they are not per-eye
 * params, so `flipSide()` must not touch them — and `mCornerA` in particular is not a member
 * of `EyeParams` at all, so it could not go in that list even if it belonged there.
 *
 * `mCornerA` joined this pass, with the first faces that set it (QUIZZICAL and the sheet's
 * knocked-out HIT — see face/emotions-robo.ts). Until then the omission the note on
 * `mCornerA` in face/types.ts warns about was invisible rather than absent: it raises one
 * corner of the mouth and drops the other, so a mirrored rendition that did not flip it would
 * smirk on the same side as the original while everything else had swapped over.
 */
const MIRROR_BASE_ONLY = ['gbx', 'mSkew', 'mCornerA'] as const;

function flipSide(p?: Partial<EyeParams>): Partial<EyeParams> | undefined {
  if (!p) return undefined;
  const o = { ...p };
  for (const k of MIRROR_SIGNED) if (o[k] !== undefined) o[k] = -(o[k] as number);
  return o;
}

/** Mirror an emotion left-right: swap the eyes, flip gaze, smirk direction and tilts. */
export function mirror(d: EmotionDef): EmotionDef {
  const base = d.base ? { ...d.base } : undefined;
  if (base) {
    for (const k of MIRROR_BASE_ONLY) {
      const v = base[k];
      if (v !== undefined) base[k] = -v;
    }
    for (const k of MIRROR_SIGNED) if (base[k] !== undefined) base[k] = -(base[k] as number);
  }
  // `snap` travels with the mirror: the same feeling arriving at a different speed is a
  // different feeling, and a mirrored rendition is meant to be the same one
  return { base, L: flipSide(d.R), R: flipSide(d.L), fx: d.fx, snap: d.snap };
}

/**
 * Alternative renditions of the same emotion, so a repeated feeling doesn't repeat the
 * same face. Index 0 is always the canonical def from EMOTIONS (the one the prototype
 * harness compares against); the entries here are indices 1..N.
 */
const PORT_VARIANTS: Record<string, EmotionDef[]> = {
  // laughter: head thrown back / one-eyed wheeze
  LAUGHING: [
    {
      base: { gby: -8, cres: 0.9, mW: 44, mOpen: 26, mCurve: 8, blush: 0.45, browY: -78, shake: 0.1 },
      L: { rot: 8 },
      R: { rot: -8 },
    },
    {
      base: { mW: 38, mOpen: 18, mCurve: 7, mSkew: 0.6, blush: 0.5, shake: 0.07, browY: -72 },
      L: { cres: 0.9, rot: 6 },
      R: { lidT: 0.9 },
    },
  ],
  HAPPY: [
    {
      base: { cres: 0.8, mCurve: 28, mW: 50, blush: 0.4, browY: -74 },
      L: { rot: 5 },
      R: { rot: -5 },
    },
    {
      base: { cres: 0.35, mCurve: 20, mW: 42, mSkew: 0.4, blush: 0.45, browY: -70 },
      L: { rot: 8 },
      R: { rot: -2 },
    },
  ],
  GIGGLING: [
    {
      // 0.95 left 32 px² of eye — two half-lit cells at 128 columns, where the rest of the
      // laughing family sits between 150 and 380. 0.88 is YAWNING's own value
      base: { cres: 0.88, mW: 26, mOpen: 8, mCurve: 10, blush: 0.6, shake: 0.09 },
      L: { rot: 6 },
      R: { rot: -6 },
    },
  ],
  WINK: [mirror(PROTO_FIXED.WINK)],
  THINKING: [mirror(PROTO_FIXED.THINKING)],
  CURIOUS: [mirror(PROTO_FIXED.CURIOUS)],
  SMUG: [mirror(PROTO_FIXED.SMUG)],
  SKEPTICAL: [mirror(PROTO_FIXED.SKEPTICAL)],
  // The mirror of PROTO.SHY belongs to MIRROR_VARIANTS and used to be listed here as well,
  // so SHY had two byte-identical renditions and a third of its draws looked like a bug.
  // This one is the other kind of shy: not glancing away, but hiding — lids most of the way
  // down over both eyes, the gaze straight at the floor, and barely any mouth left.
  SHY: [
    {
      base: {
        // same measured failure as POUTING: at `mOpen: 2` the stroke is the 5 px floor,
        // narrower than a cell, and this rendition drew no mouth whatsoever. SHY's other
        // two renditions sit at `mW: 26` and read fine; this one is the shy *small* mouth,
        // so it takes the smallest width and thickness that clear the grid.
        eyeH: 66, lidT: 0.62, gby: 11, blush: 1, mW: 20, mCurve: 6, mOpen: 7, mY: 2,
        browY: -54, browOp: 0.6,
      },
      L: { lidT: 0.72, rot: -4 },
      R: { rot: 3 },
      snap: 0.8,
    },
  ],
  BORED: [mirror(PROTO_FIXED.BORED)],
  CONFUSED: [mirror(PROTO_FIXED.CONFUSED)],
  // opposite eye tilt (L −, R +) sells grief/fear far better than lids alone — see reference
  SAD: [
    {
      base: { lidT: 0.55, gby: 6, mCurve: -16, mW: 26, browY: -52 },
      L: { browA: -12, rot: -10 },
      R: { browA: 12, rot: 10 },
    },
    {
      // looking up at the user, Cozmo-style
      base: { gby: -6, lidT: 0.45, mCurve: -14, mW: 28, browY: -54 },
      L: { lidA: -12, rot: -8, browA: -10 },
      R: { lidA: 12, rot: 8, browA: 10 },
    },
  ],
  WORRIED: [
    {
      base: { lidT: 0.18, mCurve: -9, mW: 24, mOpen: 6, gby: -3 },
      L: { rot: -8, browA: -10, browY: -74 },
      R: { rot: 8, browA: 10, browY: -74 },
    },
  ],
  SCARED: [
    {
      base: { eyeW: 58, eyeH: 62, lidT: 0, mW: 20, mOpen: 13, browY: -82, shake: 0.22 },
      L: { rot: -10 },
      R: { rot: 10 },
      fx: 'sweat',
    },
  ],
  TERRIFIED: [
    {
      base: { eyeW: 46, eyeH: 50, lidT: 0, mW: 30, mOpen: 20, browY: -86, shake: 0.3 },
      L: { rot: -13 },
      R: { rot: 13 },
      fx: 'sweat',
    },
  ],
  PLEADING: [
    {
      base: { eyeW: 88, eyeH: 92, gby: -8, mW: 22, mCurve: -6 },
      L: { browA: -12, browY: -78, rot: -7 },
      R: { browA: 12, browY: -78, rot: 7 },
    },
  ],
  MELANCHOLY: [
    {
      base: { lidT: 0.4, gbx: 7, gby: 5, mCurve: -12, mW: 28, browY: -56 },
      L: { browA: -10, rot: -8 },
      R: { browA: 10, rot: 8 },
    },
  ],
  CRYING: [
    {
      base: { lidT: 0.9, mCurve: -18, mOpen: 10, mW: 26, mSkew: 0.4, browY: -50, shake: 0.05 },
      L: { browA: -14 },
      R: { browA: 14 },
      fx: 'tears',
    },
  ],
  LOVE: [
    {
      base: { mCurve: 20, mW: 38, blush: 1, browOp: 0.6 },
      L: { heart: 1, browOp: 0 },
      R: { cres: 0.7 },
      fx: 'hearts',
    },
  ],
  SURPRISED: [
    {
      base: { lidT: 0, mW: 16, mOpen: 18, mCurve: 0, browY: -86 },
      L: { eyeW: 96, eyeH: 100, eyeR: 32 },
      R: { eyeW: 74, eyeH: 78 },
    },
    {
      base: { eyeW: 94, eyeH: 98, eyeR: 32, lidT: 0, mW: 22, mOpen: 24, browY: -90 },
      L: { rot: -6 },
      R: { rot: 6 },
    },
  ],
  EXCITED: [
    {
      base: { mW: 40, mOpen: 20, mCurve: 12, blush: 0.5, browOp: 0 },
    },
  ],
  ANGRY: [
    {
      base: { lidT: 0.85, mW: 34, mOpen: 2, mCurve: -12, browY: -44, browOp: 1, shake: 0.12 },
      L: { browA: 18 },
      R: { browA: -18 },
      fx: 'steam',
    },
  ],
  // the snarl; its eyes are restyled in face/emotion-style.ts, where the angry family is kept round
  FURIOUS: [
    {
      base: {
        tri: 0.9, chevA: 180, eyeW: 88, eyeH: 78, mW: 42, mOpen: 24, mCurve: -12,
        mTeeth: 0.8, mY: 2, browOp: 0, shake: 0.3,
      },
      snap: 1.9,
      fx: 'steam',
    },
  ],
  SLEEPY: [
    {
      base: { gby: 4, mOpen: 6, mW: 24, mCurve: 2, browY: -50, browOp: 0.5 },
      L: { lidT: 0.7 },
      R: { lidT: 0.45 },
    },
  ],
  PARTY: [
    {
      base: { cres: 0.7, mW: 36, mOpen: 18, mCurve: 8, blush: 0.4, browY: -76 },
      fx: 'confetti',
    },
  ],
};

/**
 * The same feelings redrawn in the reference chart's silhouettes, kept apart from
 * PORT_VARIANTS so it stays obvious which face came from where. Appended, never
 * substituted: the canonical rendition each emotion had is still index 0.
 */
const SHEET_VARIANTS: Record<string, EmotionDef[]> = {
  // "HAPPINESS": tall eyes scooped from below, no brows at all
  HAPPY: [
    {
      base: { eyeH: 96, eyeR: 26, cres: 0.5, lidT: 0.1, mCurve: 22, mW: 44, blush: 0.35, browOp: 0 },
    },
  ],
  // "ANGER": the browless glare; eyes restyled round in face/emotion-style.ts
  ANGRY: [
    {
      base: { eyeW: 88, lidT: 0.34, cres: 0.3, mW: 30, mCurve: -11, mY: 2, browOp: 0, shake: 0.1 },
      L: { lidA: 26, rot: -4 },
      R: { lidA: -26, rot: 4 },
    },
  ],
  // "FEAR": lids low, brows high and pinched — small eyes under a big forehead
  SCARED: [
    {
      base: {
        eyeH: 54, lidT: 0.4, gby: -4, mW: 22, mOpen: 14, browY: -84, browOp: 0.9, shake: 0.18,
      },
      L: { lidA: -13, browA: -12 },
      R: { lidA: 13, browA: 12 },
      fx: 'sweat',
    },
  ],
  // "DISGUST": both eyes tilted the same way — parallel, not mirrored, is what sells it
  DISGUSTED: [
    {
      base: {
        eyeH: 48, lidT: 0.44, lidB: 0.16, gbx: -6, mW: 28, mCurve: -13, mSkew: 0.8, mY: 4,
        browY: -52, browOp: 0.9,
      },
      L: { rot: -7, slant: -0.12, browA: -6 },
      R: { rot: -7, slant: -0.12, lidT: 0.56, browA: -10 },
    },
  ],
  // "SURPRISE": two tall pills, lids fully open
  AMAZED: [
    {
      base: {
        eyeW: 74, eyeH: 104, eyeR: 34, lidT: 0, gby: -3, mW: 24, mOpen: 22, browY: -90,
        browOp: 0.5,
      },
    },
  ],
  // pills scooped from below, then the LED sheet's twinkle version
  EXCITED: [
    {
      base: {
        eyeW: 76, eyeH: 102, eyeR: 30, cres: 0.62, lidT: 0, mW: 34, mOpen: 18, mCurve: 12,
        blush: 0.4, browOp: 0,
      },
    },
    {
      base: { mW: 40, mOpen: 20, mCurve: 12, blush: 0.5, browOp: 0 },
    },
  ],
  // "BORED": flat-topped blocks, gaze parked off to one side
  BORED: [
    {
      base: {
        eyeW: 82, eyeH: 88, eyeR: 16, lidT: 0.5, gbx: -10, mW: 22, mCurve: -3, mY: 3,
        browY: -52, browOp: 0.35,
      },
    },
  ],
  // "TIRED": slivers, drooping outward
  TIRED: [
    {
      base: { eyeH: 36, lidT: 0.5, gby: 5, mW: 26, mCurve: -5, browY: -50, browOp: 0.5 },
      L: { lidA: -10, rot: -5 },
      R: { lidA: 10, rot: 5 },
    },
  ],
  // "ANNOYED": one eye still open, the other flattened — the asymmetry is the expression
  ANNOYED: [
    {
      base: { mW: 32, mCurve: -6, mSkew: 0.6, mY: 3, browY: -54, browOp: 0.9 },
      L: { eyeH: 92, lidT: 0.12, lidA: 16, browA: 9 },
      R: { eyeH: 46, lidT: 0.5, lidA: -12, browA: -5 },
    },
  ],
  // "SKEPTICAL": one eye pushed up from below, the other wide
  SKEPTICAL: [
    {
      base: { mW: 30, mCurve: -5, mSkew: 0.5, mY: 3 },
      L: { eyeH: 88, lidB: 0.42, browY: -74 },
      R: { eyeH: 92, lidT: 0.1, browA: -10, browY: -60 },
    },
  ],
  // "CONFUSED": one eye scooped, one flattened
  CONFUSED: [
    {
      base: { gbx: 6, mW: 22, mCurve: 2, mSkew: 0.6, mY: 4 },
      L: { eyeH: 94, cres: 0.4, browY: -80, browA: -6 },
      R: { eyeH: 42, lidT: 0.4, lidA: 10, browA: 8 },
      fx: 'quest',
    },
  ],
  // spirals read as dizzy far better than the crossed eyes do
  DIZZY: [
    {
      base: { spiral: 1, mW: 24, mOpen: 10, mCurve: -3, mY: 2, browOp: 0, shake: 0.12 },
    },
  ],
  // the grid's leaning trapezoids: a head-tilt without moving the head
  CURIOUS: [
    {
      base: { gbx: 7, gby: -4, mW: 22, mCurve: 6, mOpen: 8, browOp: 0 },
      L: { eyeH: 96, slant: -0.18 },
      R: { eyeH: 78, lidT: 0.16, slant: -0.18 },
    },
  ],
};

/**
 * Renditions for faces that only ever had one.
 *
 * Chosen by how often the emotion actually comes up rather than by how interesting it is to
 * draw: SMILE, CONTENT and LISTENING are what the autonomous layer reaches for dozens of
 * times an hour, and a companion that pulls a pixel-identical smile every time is the exact
 * thing variants exist to prevent. The two writing faces get one each because the
 * think-write act loops — five minutes of it with one rendition apiece would be a GIF.
 */
const ACT_VARIANTS: Record<string, EmotionDef[]> = {
  SMILE: [
    { base: { cres: 0.4, mCurve: 17, mW: 34, browY: -70 } },
    { base: { mCurve: 14, mW: 30, mSkew: 0.35 }, L: { lidT: 0.24 }, R: { browY: -76 } },
  ],
  FOCUSED: [
    {
      base: { eyeW: 72, eyeH: 72, lidT: 0.3, lidB: 0.14, mW: 22, mCurve: 0, mOpen: 2, browY: -56 },
      L: { browA: 6 },
      R: { browA: -6 },
    },
  ],
  DREAMY: [
    { base: { cres: 0.3, lidT: 0.34, gbx: -7, gby: -6, mW: 26, mCurve: 10, browY: -74, browOp: 0.5 } },
  ],
  VIBING: [
    {
      base: { cres: 0.5, gbx: 6, mW: 30, mOpen: 8, mCurve: 12, browOp: 0 },
      L: { rot: 6 },
      R: { rot: -6 },
      fx: 'notes',
    },
  ],
  LISTENING: [
    {
      base: { eyeW: 92, eyeH: 94, gbx: -5, mW: 16, mOpen: 4, mCurve: 7, browY: -80 },
      L: { browA: -5 },
      R: { browA: 5 },
    },
  ],
  WRITING: [
    {
      base: { eyeH: 68, lidT: 0.42, gby: 9, gbx: -4, mW: 20, mCurve: 3, mY: 2, browY: -58 },
      L: { lidA: -6 },
      R: { lidA: 6 },
    },
  ],
};

/**
 * Left-right mirrors, one line each.
 *
 * The cheapest variety in the project by a wide margin: `mirror` is exact, so a face that
 * looks or smirks to one side gets a second rendition for the cost of naming it. Only
 * genuinely asymmetric faces are listed — mirroring a symmetric one produces the same def
 * back and would only pad `variantCount`, which the harness reads.
 *
 * A mirror is not a *different* expression, and that is the point: the same feeling coming
 * out the other side of the face is exactly what stops the tenth repetition from looking
 * like a replay.
 *
 * **What counts as asymmetric is measured, not eyeballed.** `mSkew` displaces the mouth's
 * midpoint by `6.5·mSkew` px and its corners by `5·mSkew`, and `gbx` moves an eye by only
 * `0.3·gbx` px — so a face whose entire left-right content is one of those small is a
 * mirror of nothing: at 128 columns (3.75 px a cell) the flipped rendition lights the same
 * cells as the original. Nine entries were removed here for that reason — the contact sheet
 * put `SQUINTING`, `CONFIDENT`, `QUEASY` and `FLUSTERED` at a zero-cell diff from their own
 * mirrors — and the rule is the one the `DEVILISH` note below already stated: a rendition
 * that differs by three px is one rendition with two names. A mirror earns its line when a
 * lid, an eye height, a tilt or a brow changes sides, not when only the mouth leans.
 */
const MIRROR_VARIANTS: Record<string, EmotionDef[]> = {
  // ---- the prototype's own asymmetric faces ----
  SHY: [mirror(PROTO_FIXED.SHY)],
  SNOOZY: [mirror(PROTO_FIXED.SNOOZY)],
  SHOOTING: [mirror(PROTO_FIXED.SHOOTING)],
  // ---- added with the first pass ----
  EMBARRASSED: [mirror(EXPRESSIVE_EXTRA.EMBARRASSED)],
  OFFENDED: [mirror(EXPRESSIVE_EXTRA.OFFENDED)],
  DISGUSTED: [mirror(EXPRESSIVE_EXTRA.DISGUSTED)],
  GUILTY: [mirror(SHEET_EXTRA.GUILTY)],
  READING: [mirror(ACT_EXTRA.READING)],
  // ---- added with this pass ----
  IMPATIENT: [mirror(SOCIAL_EXTRA.IMPATIENT)],
  GLOATING: [mirror(SOCIAL_EXTRA.GLOATING)],
  DISTRACTED: [mirror(COGNITIVE_EXTRA.DISTRACTED)],
  // ---- the robot sheet ----
};

/**
 * Second renditions written by hand, for the faces that had exactly one.
 *
 * Ordered by how often the face is actually on screen rather than by how interesting it is
 * to draw — which is why the list starts with the neutrals and the gestures and not with the
 * spectacular ones. A repeated *nod* is what a user sees fifty times an hour.
 *
 * Several of them exist to give the new eye vocabulary somewhere to earn its place: COLD and
 * SICK as squiggles, MENACING as triangles, DEADPAN and HYPNOTIZED as hollow rings.
 *
 * The robot sheet's own second readings of fourteen of these — the screwed-shut laugh, the
 * waterfall cry, the bar of clenched teeth over two dot eyes — are in `ROBO_VARIANTS` in
 * face/emotions-robo.ts rather than here, for the reason the header of that module gives:
 * this file is the merge point and stops being readable as one the moment it also holds the
 * content. They come in through the same list below and behave identically.
 */
const WIDE_VARIANTS: Record<string, EmotionDef[]> = {
  // ---- the resting face: seen more than everything else put together ----
  NEUTRAL: [
    // the upper lid only just lowered and curved: under 0.25 `arcB` is that sag, not yet the ∪
    // arch, and a resting face that went further would read as dozing off
    { base: { lidT: 0.1, arcB: 0.14, mW: 28, mCurve: 8 }, snap: 0.8 },
    // rounder and taller with the gaze parked a little off centre. A neutral must not read
    // as a mood, but two neutrals that differ in seven cells out of nine hundred are one
    // rendition wearing two names — the silhouette has to change, not just the numbers
    {
      base: { eyeW: 76, eyeH: 92, eyeR: 34, lidT: 0.02, gbx: 4, mW: 34, mCurve: 5 },
      snap: 0.8,
    },
  ],
  CALM: [
    // not the bottom arc: NEUTRAL, SERENE, WANDERING, COZY and SETTLED already carry one
    // between them, and a sixth in the same pool is the collision this pass was clearing
    { base: { lidT: 0.26, lidB: 0.18, gby: 3, mCurve: 9, mW: 28, browY: -66, browOp: 0.7 }, snap: 0.6 },
  ],
  SERENE: [
    // no crescent: SERENE's own note says serenity is the relaxed bottom arc, not a squint
    { base: { lidT: 0.34, mCurve: 11, mW: 30, gby: 2, browY: -74, browOp: 0.3 }, snap: 0.5 },
  ],
  // was a 0.58 from SETTLED — same lids, same mouth, same blush. A cosy face leans:
  // the bottom arc, a warmer flush and an actual head tilt are what tell the two apart
  COZY: [
    {
      // drowsy-content: lids low, a slight tilt, the smile a little wider
      base: { lidT: 0.42, lidB: 0.1, eyeR: 22, gby: 4, mW: 28, mCurve: 12 },
      L: { rot: 5 },
      R: { rot: 5 },
      snap: 0.55,
    },
  ],

  // ---- gestures: the autonomous layer reaches for these constantly ----
  NODDING: [
    { base: { lidT: 0.1, cres: 0.2, mCurve: 11, mW: 30, browY: -74 } },
    { base: { cres: 0.35, mCurve: 17, mW: 36, mOpen: 5 }, L: { rot: 4 }, R: { rot: -4 } },
  ],
  NOPE: [
    {
      base: { eyeH: 76, lidT: 0.2, mCurve: -5, mW: 26, mOpen: 3, browY: -60, browOp: 1 },
      L: { browA: 8 },
      R: { browA: -8 },
    },
  ],
  SIGHING: [
    {
      base: { cres: 0.3, lidT: 0.4, gby: 3, mW: 24, mOpen: 11, mCurve: -2, browOp: 0.6 },
      fx: 'steam',
    },
  ],
  SNEEZING: [
    // squeezed into slits rather than chevrons, the head thrown down
    {
      base: { lidT: 0.55, lidB: 0.3, gby: 7, mW: 26, mOpen: 22, mRound: 0.6, mY: 4, shake: 0.2 },
      snap: 2.2,
      fx: 'spray',
    },
  ],
  LISTENING: [
    {
      base: { eyeW: 86, eyeH: 92, mW: 20, mOpen: 2, mCurve: 8, browY: -78 },
      L: { browA: -4 },
      R: { browA: 4 },
    },
  ],

  // ---- the prototype's remaining single-rendition faces ----
  SLEEPING: [
    {
      base: {
        eyeW: 76, eyeH: 16, eyeR: 8, lidT: 0, browOp: 0, mW: 18, mOpen: 8,
        mCurve: 2, gby: 3,
      },
      snap: 0.4,
      fx: 'zzz',
    },
  ],
  SNOOZY: [
    // 0.5 under a 0.6 lid cancelled the eye outright; 0.3 keeps the drowsy slit visible
    { base: { cres: 0.3, lidT: 0.6, mW: 24, mOpen: 16, gby: 3, browOp: 0.3 }, snap: 0.5, fx: 'zzz' },
  ],
  YAWNING: [
    {
      base: { cres: 0.88, mW: 26, mOpen: 28, browY: -58, browOp: 0.7, gby: 2 },
      L: { rot: -3 },
      R: { rot: 3 },
    },
  ],
  ECSTATIC: [
    {
      // squeezed into > < over the same huge mouth
      base: { chev: 1, gby: -6, mW: 72, mOpen: 32, mCurve: 14, mTongue: 0.45, shake: 0.12 },
      L: { chevA: 90 },
      R: { chevA: -90 },
      snap: 1.35,
      fx: 'confetti',
    },
  ],
  SOBBING: [
    {
      base: {
        lidT: 0.75, mCurve: -16, mOpen: 20, mW: 32, mY: 4, browY: -48, browOp: 1, shake: 0.1,
      },
      L: { browA: -18, rot: -6 },
      R: { browA: 18, rot: 6 },
      snap: 0.8,
      fx: 'tears',
    },
  ],
  // shivering is a wobble, which is exactly what the new squiggle eye is for
  COLD: [
    {
      base: {
        squig: 1, mW: 28, mCurve: -7, mSkew: 0.4, shake: 0.32, browY: -60, browOp: 0.7,
      },
      snap: 1.1,
      fx: 'flake',
    },
  ],
  HOT: [
    {
      base: {
        eyeH: 64, lidT: 0.52, mW: 28, mOpen: 17, mCurve: -3, blush: 1, browY: -54,
      },
      snap: 0.75,
      fx: 'embers',
    },
  ],
  SICK: [
    {
      base: {
        squig: 1, mW: 24, mCurve: -9, mSkew: 0.4, mY: 4, gby: 3, browY: -56, browOp: 0.6,
      },
      snap: 0.7,
      fx: 'bubbles',
    },
  ],
  NAUSEOUS: [
    {
      base: {
        spiral: 0.6, lidT: 0.35, mW: 26, mCurve: -9, mSkew: 0.6, mY: 4, gby: 4, shake: 0.12,
      },
      snap: 1.2,
      fx: 'bubbles',
    },
  ],
  EATING: [
    {
      base: { cres: 0.6, lidT: 0.15, mW: 26, mOpen: 14, mSkew: 0.3, blush: 0.35, browY: -70 },
      L: { rot: 3 },
      R: { rot: -3 },
    },
  ],
  CODING: [
    {
      base: {
        eyeW: 80, eyeH: 66, lidT: 0.34, lidB: 0.12, gby: 7, mW: 18, mCurve: 1,
        mOpen: 3, browY: -58, browOp: 1,
      },
      fx: 'code',
    },
  ],
  SINGING: [
    {
      base: { cres: 0.75, mW: 30, mOpen: 26, mCurve: 6, browY: -76 },
      L: { rot: 5 },
      R: { rot: -5 },
      fx: 'notes',
    },
  ],
  HIT: [
    {
      base: {
        chev: 1, mW: 28, mCurve: -12, mOpen: 14, browOp: 0, shake: 0.36,
      },
      L: { chevA: 90 },
      R: { chevA: -90 },
      snap: 2.4,
      fx: 'bang',
    },
  ],
  COUGHING: [
    {
      // squeezed shut: the whole ∩, thinned by the lid. Short of `cres` 0.5 the arch is still
      // blending with the box (face/eye-sdf.ts) and paints thinner than the house stroke
      base: { cres: 0.5, lidT: 0.45, mW: 20, mOpen: 14, shake: 0.26, browY: -50, browOp: 0.7 },
      snap: 1.8,
      fx: 'steam',
    },
  ],

  // ---- first-pass extras that only ever had the one face ----
  HOPEFUL: [
    {
      base: {
        eyeW: 88, eyeH: 94, lidT: 0, gby: -6, mW: 24, mCurve: 8, blush: 0.15,
        browY: -84,
      },
      fx: 'ping',
    },
  ],
  DOZING: [
    {
      // gone a step further: lids all but shut, the head sunk, drooling
      base: { lidT: 0.84, gby: 8, mW: 20, mOpen: 16, mRound: 0.5, mY: 5 },
      snap: 0.5,
      fx: 'drool',
    },
  ],
  EXHAUSTED: [
    {
      base: {
        eyeH: 34, eyeR: 12, lidT: 0.5, gby: 6, mW: 26, mOpen: 10, mCurve: -5,
        mY: 5, browOp: 0.3,
      },
      snap: 0.55,
    },
  ],
  INSPIRED: [
    {
      // the idea as delight: happy arches looking up, a wide closed grin
      base: { cres: 0.5, gby: -9, mW: 40, mCurve: 18 },
      L: { rot: 6 },
      R: { rot: -6 },
      snap: 1.6,
      fx: 'ping',
    },
  ],
  FOND: [
    {
      base: { arcB: 0.5, lidT: 0.24, mW: 30, mCurve: 13, blush: 0.35, browY: -74, browOp: 0.6 },
      snap: 0.6,
    },
  ],

  // ---- second renditions for the faces added in this pass ----
  BUFFERING: [
    {
      base: {
        eyeW: 84, eyeH: 24, eyeR: 12, lidT: 0, mW: 22, mCurve: 0, mOpen: 3,
        browOp: 0,
      },
      snap: 1.3,
      fx: 'ping',
    },
  ],
  STARTLED: [
    {
      base: {
        eyeW: 66, eyeH: 74, eyeR: 22, lidT: 0, mW: 26, mOpen: 22, browY: -92,
        browOp: 1, shake: 0.3,
      },
      L: { rot: -8 },
      R: { rot: 8 },
      snap: 2.4,
      fx: 'bang',
    },
  ],
  PANICKED: [
    {
      base: {
        eyeW: 90, eyeH: 96, eyeR: 30, lidT: 0, mW: 30, mOpen: 22, mCurve: -8,
        browY: -90, browOp: 1, shake: 0.24,
      },
      L: { rot: -6 },
      R: { rot: 6 },
      snap: 2,
      fx: 'sweat',
    },
  ],
  HUNGRY: [
    {
      base: {
        eyeW: 90, eyeH: 94, lidT: 0, gby: 3, mW: 26, mOpen: 11,
        mCurve: 8, mSkew: 0.3, browY: -78,
      },
      fx: 'drool',
    },
  ],
  OFFLINE: [
    {
      base: {
        ring: 1, eyeW: 70, eyeH: 70, eyeR: 35, mW: 22, mCurve: 0, mOpen: 2,
        browOp: 0,
      },
      snap: 0.7,
    },
  ],
  PAYDAY: [
    {
      base: { mW: 46, mOpen: 16, mCurve: 18, browOp: 0 },
      snap: 1.5,
      fx: 'coins',
    },
  ],
  MORTIFIED: [
    {
      base: {
        chev: 1, mW: 16, mCurve: -7, mOpen: 6, mY: 4, blush: 1, shake: 0.12, browOp: 0,
      },
      L: { chevA: 90 },
      R: { chevA: -90 },
      snap: 1.4,
      fx: 'steam',
    },
  ],
  STRETCHING: [
    {
      base: {
        chev: 1, mW: 26, mOpen: 24, mCurve: 3, browOp: 0,
      },
      L: { chevA: 90 },
      R: { chevA: -90 },
      snap: 0.9,
    },
  ],
  IMPATIENT: [
    {
      base: {
        eyeH: 52, lidT: 0.44, lidB: 0.12, mW: 22, mCurve: -3, mOpen: 0, mY: 3, browOp: 1,
      },
      L: { browY: -48, browA: 8 },
      R: { browY: -48, browA: -8 },
    },
  ],
  // A hollow ring was already BUFFERING's whole face (scan distance 0.54), and a machine
  // that scans and a machine that waits must not look the same. This is the other axis:
  // a narrow vertical slit, the column a scanning beam actually is.
  SCANNING: [
    {
      base: {
        eyeW: 26, eyeH: 90, eyeR: 10, lidT: 0, mW: 22, mCurve: 0,
        mOpen: 2, browOp: 0,
      },
      snap: 1.4,
      fx: 'ping',
    },
  ],
  BOOTING: [
    {
      base: { eyeW: 84, eyeH: 14, eyeR: 6, lidT: 0, mW: 18, mCurve: 0, mOpen: 7, shake: 0.2 },
      snap: 2.1,
      fx: 'zap',
    },
  ],
  ZAPPED: [
    {
      base: { mW: 30, mOpen: 18, mCurve: -2, browOp: 0, shake: 0.45 },
      snap: 2.3,
      fx: 'zap',
    },
  ],
  HICCUP: [
    {
      base: {
        eyeW: 78, eyeH: 84, lidT: 0.1, mW: 16, mOpen: 10, mCurve: 4, mSkew: 0.4, browY: -82,
        browOp: 0.8,
      },
      snap: 2,
    },
  ],
  DISTRACTED: [
    {
      base: { eyeH: 80, lidT: 0.18, mW: 20, mCurve: 3, mOpen: 5, mSkew: 0.3, browOp: 0.7 },
      L: { browY: -64 },
      R: { lidT: 0.28, browY: -72 },
    },
  ],
  GLOATING: [
    {
      base: { arcB: 0.5, lidT: 0.45, gby: 4, mW: 38, mCurve: 16, mSkew: 0.55 },
      fx: 'coins',
    },
  ],

  // ---- the last two faces in the catalogue with only one rendition ----
  // its gaze arc is driven by core/loop.ts, so a second rendition has to differ in the
  // lids and the mouth rather than in where it looks
  EYEROLL: [
    {
      base: {
        lidT: 0.5, gby: -11, mW: 26, mCurve: -8, mSkew: 0.6, mY: 3, browY: -66,
        browOp: 0.6,
      },
    },
  ],
};

/**
 * Looks whose names were folded into a canonical face but whose art was worth keeping. Each
 * is pinned by its old name in ALIASES (face/emotion-families.ts), so they stay last here:
 * the pins are indices into this order.
 */
const LOST_VARIANTS: Record<string, EmotionDef[]> = {
  // SQUINTING / DAZZLED: lids closing in from both sides, brows knitted
  FOCUSED: [
    {
      base: { eyeH: 70, lidT: 0.46, lidB: 0.24, mW: 26, mCurve: -2, browY: -46, browOp: 1 },
      L: { browA: 8 },
      R: { browA: -8 },
    },
  ],
  // SOAKED: drooping lids, a shiver, the brows giving up
  SAD: [
    {
      base: {
        eyeH: 60, lidT: 0.52, gby: 5, mW: 30, mCurve: -6, mY: 4, browY: -50, browOp: 0.8,
        shake: 0.05,
      },
      L: { lidA: -12, browA: -6, rot: -4 },
      R: { lidA: 12, browA: 6, rot: 4 },
      fx: 'sweat',
    },
  ],
  // MELTING: eyes sliding down their sockets, one further than the other, a wobbling mouth
  HOT: [
    {
      base: {
        eyeW: 70, eyeR: 20, gby: 7, mW: 30, mOpen: 9, mCurve: 9, mWob: 0.35, mY: 9,
        blush: 0.6,
      },
      L: { eyeH: 74, rot: 6, slant: 0.14 },
      R: { eyeH: 56, rot: 6, slant: 0.14 },
      snap: 0.3,
      fx: 'drool',
    },
  ],
};

const VARIANTS: Record<string, EmotionDef[]> = (() => {
  const o: Record<string, EmotionDef[]> = { ...PORT_VARIANTS };
  for (const src of [
    SHEET_VARIANTS, ACT_VARIANTS, MIRROR_VARIANTS, WIDE_VARIANTS, EXTRA_VARIANTS,
    ROBO_VARIANTS, LOST_VARIANTS,
  ]) {
    for (const [name, list] of Object.entries(src)) o[name] = [...(o[name] ?? []), ...list];
  }
  for (const [name, list] of Object.entries(o)) {
    const fam = Object.hasOwn(META, name) ? META[name as keyof typeof META].family : '';
    o[name] = list.map((d, i) => styleDef(name, fam, d, `${name}-v${i + 1}`));
  }
  return o;
})();

/** Total renditions for a name: canonical + variants. */
export const variantCount = (name: string): number => 1 + (VARIANTS[canonical(name)]?.length ?? 0);

// dev only: a key per rendition, so `/emotion CONFUSED-v2` passes the name checks on its way
// in; the suffix itself is read by `resolveEmotion` (emotion-families.ts)
if (import.meta.env?.DEV) {
  for (const n of CANONICAL) {
    for (let i = 0; i < variantCount(n); i++) {
      Object.defineProperty(EMOTIONS, `${n}-V${i}`, { value: EMOTIONS[n], enumerable: false });
    }
  }
}

/**
 * A rendition asked for by the *next* lookup of one named emotion, and only that one.
 *
 * This exists so `ChoreoStep.variant` can work without a second writer to the face.
 *
 * The chain from an act to a rendition runs `behaviour/choreo.ts` → `claimFace`
 * (behaviour/index.ts) → `selectEmotion` (core/loop.ts) → `setEmotion` (face/state.ts) →
 * here, and the three modules in the middle each take only a name. Threading an index
 * through all of them is four signature changes across four owners; calling `setEmotion`
 * directly from the act player instead would put a second writer next to the priority chain,
 * which is the one thing `src/behaviour` exists to prevent — a face with six writers is what
 * this project already fixed once.
 *
 * So the act says which rendition it wants *of the emotion it is about to claim*, and this
 * module — the only place a rendition is ever resolved — honours it. Deliberately one-shot
 * and self-clearing: the pin is consumed or discarded by the very next `emotionDef` call,
 * whichever emotion that turns out to be, so a claim that gets refused cannot leave a pin
 * lying in wait for an unrelated face later. The caller clears it explicitly on refusal too.
 */
let pinName = '';
let pinIndex = 0;

/** Ask for `variant` of `name` on the next resolution of it. */
export function pinVariant(name: string, variant: number): void {
  pinName = name;
  pinIndex = variant;
}

export function clearVariantPin(): void {
  pinName = '';
}

/** A pin is waiting for `name`, so asking for the face already on screen must still re-resolve it. */
export const pinWaiting = (name: string): boolean => pinName !== '' && pinName === name;

let lastPick = 0;

/** The rendition index the last `emotionDef` call resolved to, 0 being the canonical one. */
export const lastVariant = (): number => lastPick;

/**
 * Resolve a rendition. No `variant` → the pin if one is waiting for this name, else a random
 * pick (that's what keeps a repeated emotion from looking identical); an explicit index is
 * for the emocycle harness and debug CLI, where determinism matters more than variety.
 */
export function emotionDef(asked: string, variant?: number): EmotionDef | undefined {
  const r = resolveEmotion(asked);
  const pinned = pinName === asked || pinName === r?.name ? pinIndex : undefined;
  // one-shot whatever happens: a pin that was not for this name is stale by definition
  pinName = '';
  if (!r) return undefined;
  const name = r.name;
  variant ??= r.variant;
  const base = EMOTIONS[name];
  const alts = VARIANTS[name];
  lastPick = 0;
  if (!alts?.length) return base;
  const n = alts.length + 1;
  const want = variant ?? pinned;
  const i = want === undefined ? (Math.random() * n) | 0 : ((want % n) + n) % n;
  lastPick = i;
  return i === 0 ? base : alts[i - 1];
}
