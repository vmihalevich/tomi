import { EMOTIONS, EMOTION_NAMES } from '@/face/emotions';
import type { EmotionDef, EyeParams, FxType } from '@/face/types';
import { pickByMood } from './affect';

/**
 * Every face the bot can reach on its own, placed on the mood plane and tagged by
 * situation.
 *
 * The catalogue had a hundred and twenty-five emotions and the idle behaviour drew from
 * nine of them. Everything else was reachable only by asking the model for it, which meant
 * that the difference between a bot with a rich face and a bot with nine expressions was
 * whether the user was paying for tokens that minute. This table is the fix: the same
 * mood-weighted draw the idle pool already used, over the whole catalogue, filtered by what
 * is actually going on.
 *
 * `tone` is where the face sits on the valence/arousal plane affect.ts already defines.
 * `tags` are the situations it fits; a draw asks for one or more tags and gets a weighted
 * pick from whatever matches. An emotion with no tag beyond `idle` still turns up — just
 * only when nothing more specific applies, which is right.
 *
 * **The table below is the authored half, not the whole of it.** A hand-written list over a
 * growing catalogue is a list that silently stops covering it: add an emotion, forget the
 * line here, and the only way to ever see the new face is to pay a model to ask for it —
 * exactly the failure this module exists to fix, reintroduced by omission. So the catalogue
 * is *enumerated*: anything `TABLE` does not mention is placed by reading its own definition
 * (see `derive` below). Derived placement is coarser than authored placement and says so by
 * carrying the `rare` tag, so a new face is reachable from the first minute and gets
 * promoted into the common rotation when somebody puts it here on purpose.
 *
 * A few names are deliberately absent — see `RESERVED`.
 */

export interface Expression {
  name: string;
  tone: { valence: number; arousal: number };
  tags: readonly string[];
  /** relative chance before mood and recency; authored entries outrank derived ones */
  weight: number;
}

/** compact constructor — the table is data, and reads better without punctuation noise */
const E = (
  name: string,
  valence: number,
  arousal: number,
  tags: string,
): Omit<Expression, 'weight'> => ({
  name,
  tone: { valence, arousal },
  tags: tags.split(' '),
});

/**
 * Tags in use:
 *   idle      safe to show for no reason at all
 *   calm      settled and content — nothing held, nothing wrong
 *   quiet     low and still, but allowed to be unhappy about it
 *   night morning
 *   up down    plainly positive / plainly negative — for mood-led draws
 *   think work read
 *   social play music
 *   tired ill cold hot
 *   fail bother  something went wrong / being prodded
 *   weird rare   odd faces, kept out of the common rotation
 *   weather sun rain snow
 *
 * `calm` and `quiet` overlap but are not synonyms, and the derivation used to hand them out
 * as a pair. Every authored `calm` face is at least neutral in valence; `quiet` runs down to
 * MELANCHOLY. A rule asking for one is not asking for the other.
 */
const TABLE: readonly Omit<Expression, 'weight'>[] = [
  // ---- neutral and calm ----
  E('NEUTRAL', 0, 0.2, 'idle calm quiet'),
  E('CALM', 0.2, 0.12, 'idle calm quiet night'),
  E('DISTRACTED', 0.05, 0.25, 'idle calm quiet think'),
  E('SERENE', 0.35, 0.08, 'idle calm quiet night'),
  E('COZY', 0.4, 0.1, 'idle calm quiet night cold up'),

  // ---- plainly good ----
  E('SMILE', 0.55, 0.35, 'idle up social morning'),
  E('HAPPY', 0.7, 0.5, 'idle up social morning play work'),
  E('GIGGLING', 0.75, 0.65, 'idle up social play'),
  E('LAUGHING', 0.85, 0.8, 'up social play'),
  E('ECSTATIC', 0.95, 0.95, 'up play rare'),
  E('EXCITED', 0.8, 0.85, 'up play work'),
  E('HOPEFUL', 0.45, 0.45, 'idle up morning'),
  E('PARTY', 0.85, 0.9, 'play rare'),
  E('VIBING', 0.55, 0.5, 'idle music play'),
  E('SINGING', 0.6, 0.6, 'music play idle'),
  E('LOVE', 0.85, 0.5, 'up social rare'),
  E('FOND', 0.6, 0.35, 'up social rare'),
  E('SHY', 0.3, 0.4, 'idle social play'),
  E('WINK', 0.55, 0.45, 'idle social play'),
  E('SMUG', 0.4, 0.4, 'idle play work social up'),
  E('DREAMY', 0.35, 0.15, 'idle quiet night calm'),

  // ---- attention, thought and work ----
  E('CURIOUS', 0.25, 0.55, 'idle think social'),
  E('LISTENING', 0.2, 0.5, 'social think'),
  E('THINKING', 0, 0.35, 'idle think work quiet read social'),
  E('FOCUSED', 0.05, 0.5, 'work think read play sun weather'),
  E('WRITING', 0.05, 0.45, 'work think'),
  E('READING', 0.05, 0.3, 'work read quiet'),
  // `read` cannot be derived: no geometry says a face is looking at text rather than at
  // something. SCANNING keeps `rare`, so placing it here only lets the readerly rules reach it.
  E('SCANNING', 0, 0.4, 'read think work rare'),
  E('CODING', 0.1, 0.55, 'work rare'),
  E('INSPIRED', 0.6, 0.7, 'work think rare'),
  E('NODDING', 0.4, 0.4, 'social'),
  E('AMAZED', 0.4, 0.75, 'social play up'),
  E('SURPRISED', 0.1, 0.8, 'social bother up'),

  // ---- doubt and displeasure ----
  E('SKEPTICAL', -0.1, 0.4, 'idle think social'),
  E('CONFUSED', -0.2, 0.45, 'think fail'),
  E('EYEROLL', -0.4, 0.5, 'down bother'),
  E('NOPE', -0.3, 0.45, 'social'),
  E('BORED', -0.35, 0.1, 'idle down quiet bother'),
  E('ANNOYED', -0.45, 0.45, 'down bother night'),
  E('OFFENDED', -0.5, 0.45, 'down bother social'),
  E('DISGUSTED', -0.6, 0.5, 'down rare'),
  E('ANGRY', -0.7, 0.8, 'down rare'),
  E('FURIOUS', -0.85, 0.95, 'down rare'),

  // ---- worry and sorrow ----
  E('WORRIED', -0.4, 0.6, 'down fail'),
  E('EMBARRASSED', -0.25, 0.5, 'fail social bother'),
  E('GUILTY', -0.45, 0.35, 'fail rare'),
  E('MELANCHOLY', -0.5, 0.15, 'down quiet night fail'),
  E('SAD', -0.6, 0.2, 'down rain weather'),
  E('PLEADING', -0.3, 0.45, 'down social rare'),
  E('SIGHING', -0.3, 0.2, 'idle down quiet'),
  E('CRYING', -0.85, 0.5, 'down rare'),
  E('SOBBING', -0.95, 0.6, 'down rare'),
  E('SCARED', -0.6, 0.9, 'down rare'),
  E('TERRIFIED', -0.8, 0.95, 'down rare'),

  // ---- the body ----
  E('YAWNING', -0.05, 0.05, 'tired night morning idle'),
  E('SLEEPY', 0.05, 0.05, 'tired night'),
  E('DOZING', 0.15, 0.02, 'tired night'),
  E('TIRED', -0.2, 0.08, 'tired night down'),
  E('EXHAUSTED', -0.35, 0.05, 'tired night down'),
  E('PRESNEEZE', -0.05, 0.45, 'idle ill'),
  E('SNEEZING', 0, 0.6, 'idle ill'),
  E('COUGHING', -0.2, 0.4, 'ill'),
  E('SICK', -0.5, 0.2, 'ill rare fail'),
  E('NAUSEOUS', -0.6, 0.3, 'ill rare down'),
  E('COLD', -0.2, 0.45, 'cold snow weather'),
  E('HOT', -0.25, 0.5, 'hot sun weather'),
  E('EATING', 0.4, 0.3, 'idle rare'),

  // ---- the odd ones ----
  E('DIZZY', -0.2, 0.6, 'bother weird'),
  E('ZAPPED', -0.1, 0.7, 'fail weird rare'),
  E('PAYDAY', 0.6, 0.75, 'up play weird rare'),

  // ---- the robot sheet ----
  // Events (a kiss, a head coming apart) carry no `idle`: they are reachable only through
  // the situation tags a rule asks for. The moods among them may idle.
  E('KISSING', 0.8, 0.5, 'up social play rare'),
  E('TONGUE_OUT', 0.65, 0.7, 'idle up play social'),
  E('MINDBLOWN', 0.15, 0.9, 'bother think rare'),
  E('DEVILISH', 0.25, 0.6, 'idle play weird'),
];

/**
 * Faces the local layer must never draw on its own.
 *
 * SLEEPING and SNOOZY belong to auto-sleep and the sleep-talker, and pulling them out from
 * under either would mean the bot appears to fall asleep without the state machine that
 * wakes it up again. HIT and SHOOTING belong to the games and mean nothing outside one.
 *
 * A game or a sleep state added later has to be added here too — there is no property on an
 * emotion that says "this one is owned by a subsystem", and inventing one would be a change
 * to face/emotions.ts. See the handoff note.
 */
const RESERVED = new Set(['SLEEPING', 'SNOOZY', 'HIT', 'SHOOTING']);

// ---- placing an emotion nobody placed by hand -------------------------------------------

/**
 * Rest values, so a diff can be read as a diff.
 *
 * Copied as numbers rather than imported from face/emotion-data.ts: these are the only ones
 * this file needs, importing the generated table for them would drag the whole prototype dump
 * into the behaviour tree, and if a rest value ever changes the effect here is that a derived
 * face lands slightly off — not that anything breaks.
 */
const REST = {
  mCurve: 7, mOpen: 7, mW: 30, lidT: 0.06, browY: -64, browOp: 0.85, eyeH: 84,
} as const;

/**
 * What a particle effect implies, when the geometry alone is ambiguous.
 *
 * `[valence, arousal, tags]`. Tears are the clearest case: an emotion can have a perfectly
 * level mouth and still obviously be crying, and the fx is the only place that shows.
 *
 * **Total over `FxType`, not `Partial`, and that is the point.** Six effects were added with
 * the expression pass (`spray`, `excl`, `music`, `germs`, `rays`, `panic`) and nothing here
 * grew to meet them, so a feverish face carried no `ill`, a radiant one no `up` and a
 * panicking one no `fail` — the silent under-inclusion that a `Partial` record cannot warn
 * about. Declared total, a new effect fails the build until somebody says what it means,
 * which is the same trick `WEATHER_TRAITS` plays on the eleven skies.
 *
 * A hint claims a tag only when the effect *is* the subject. `steam` used to claim `hot` and
 * put a mortified face in the pool the "it is sweltering outside" rule draws from; steam off a
 * face says worked-up, never weather. `drool` used to claim `tired`, which made a hungry face
 * a candidate yawn; sleep already has `zzz` and drool alone cannot tell hunger from a nap.
 *
 * And a hint claims **subjects only, never the four mood-plane tags** (`calm`, `quiet`,
 * `night`, `idle`). Those are decided below, from the tone, behind gates — so a hint that
 * named one was a door around the gate: `petals` claimed `calm quiet`, and a wistful face at
 * arousal 0.29 turned up in the pool a rule draws from when it wants something still. `zzz`
 * keeps `tired` because sleep genuinely is the subject of a sleeping face, and `night`
 * follows from `tired` at the gate like it does for everything else.
 */
const FX_HINT: Record<FxType, [number, number, string]> = {
  hearts: [0.5, 0.15, 'up social'],
  sparkle: [0.35, 0.1, 'up'],
  tears: [-0.55, 0.1, 'down'],
  zzz: [0.05, -0.3, 'tired'],
  sweat: [-0.25, 0.2, 'fail bother'],
  dots: [0, 0.05, 'think'],
  flake: [-0.1, 0.05, 'cold weather snow'],
  notes: [0.3, 0.1, 'music'],
  code: [0.05, 0.15, 'work'],
  pew: [0, 0.3, 'play'],
  quest: [-0.05, 0.1, 'think'],
  steam: [-0.2, 0.25, 'bother'],
  confetti: [0.6, 0.35, 'play up'],
  // bubbles are a thought and a queasy stomach in equal measure, so they say nothing about
  // valence — at the +0.25 they used to carry, a nauseated face read as mildly pleased
  bubbles: [0.05, 0.05, 'weird'],
  zap: [-0.15, 0.4, 'fail weird'],
  bits: [-0.05, 0.3, 'fail weird'],
  heartbreak: [-0.6, 0.2, 'down social'],
  coins: [0.3, 0.25, 'weird play'],
  petals: [0.35, 0.05, 'up'],
  embers: [-0.3, 0.35, 'down hot'],
  drool: [0.2, -0.1, 'weird'],
  ping: [0.1, 0.3, 'think work'],
  bang: [-0.1, 0.5, 'bother'],
  spray: [-0.15, 0.45, 'ill bother'],
  excl: [-0.05, 0.5, 'bother'],
  music: [0.35, 0.15, 'music play'],
  germs: [-0.4, 0.05, 'ill down'],
  rays: [0.5, 0.2, 'up'],
  panic: [-0.5, 0.5, 'fail bother'],
  // the waterfall cry: further down than `tears` because nobody floods over a small thing
  flood: [-0.7, 0.25, 'down'],
};

/**
 * What an eye *shape* says, where neither the mood plane nor the particles can.
 *
 * Swaps and cuts replace or punch out the eye body (see face/types.ts), and three of them name
 * a subject outright: a swirl is dizziness, a wavy line is the "unwell" eye the lids cannot
 * make, a currency sign is greed, a hollow ring is a blank. Read at 0.4 because these are
 * blend weights, and anything below that is a hint of a shape rather than the shape.
 *
 * `chev` and `glint` are deliberately absent: the chevron is worn by a wince, a pleased squint
 * and a glitch, and the glint by admiration, a realisation and a boot sequence — a mark five
 * unrelated faces share cannot classify any of them.
 */
const EYE_HINT: readonly [keyof EyeParams, string][] = [
  ['spiral', 'weird'],
  ['squig', 'ill'],
  ['money', 'weird'],
  ['ring', 'weird'],
  ['cross', 'weird'],
];

/**
 * Tags whose subject is something other than the body's own state.
 *
 * A face that already says "this is about thinking" (or music, or the weather) is not a
 * candidate yawn however heavy its lids are, and that is what put RECALLING and CALCULATING in
 * the `tired` pool: both are half-lidded, and both carry an effect that says what they are
 * actually doing.
 */
const CLAIMED = ['think', 'work', 'music', 'play', 'social', 'ill', 'hot', 'cold', 'fail'];

/**
 * Every numeric literal `derive()` runs on, named and grouped. The constants are data; the
 * formula that combines them is code — see `derive()`'s own doc comment for where the numbers
 * came from.
 */
const DERIVE = {
  /** how far past REST a reading has to travel before it counts as one full unit */
  norm: { smile: 13, frown: 23, wideMouth: 20, open: 20, furrow: 20, raise: 20 },
  /** the eyeH ratio is clamped to this range before either formula sees it */
  wideEyeClamp: [-0.35, 0.3] as [number, number],
  /** how hard the face is "working": browOp/lidB/shake weighted, then clamped 0..1 */
  tension: { browOp: 2, lidB: 3, shake: 4 },
  valence: {
    smile: 0.3, frown: -0.62, wideMouth: 0.08,
    mCorner: 0.3, mWob: -0.2,
    cres: 0.44, arcB: 0.12,
    blush: 0.25, heart: 0.5,
    starSparkle: 0.3, money: 0.2,
    cross: -0.2,
    raise: 0.3, furrow: -0.1,
    shake: -0.15, wideEye: -0.12, snap: -0.17,
    /** applied to `mY / 8` */
    mY: -0.15,
  },
  arousal: {
    rest: 0.2,
    shake: 0.7, wideEye: 0.45,
    raise: 0.3, furrow: 0.14,
    snap: 0.16,
    cres: 0.15, blush: 0.15, lidB: 0.18,
    wideMouth: 0.12, open: 0.08, frown: 0.15,
    /** applied equally to mTeeth, mRound and mLip */
    mouthFx: 0.2,
    cross: 0.15, arcB: -0.11, lid: -0.12,
  },
  finalClamp: { valence: [-1, 1], arousal: [0.02, 1] } as {
    valence: [number, number];
    arousal: [number, number];
  },
  /** an eye-shape hint (EYE_HINT) applies once its blend weight reaches this */
  eyeHintThreshold: 0.4,
  /** the boundaries every tag rule below `derive()`'s formulas checks against */
  tagBounds: {
    upDown: 0.35,
    tired: {
      lid: 0.32, browSlackFurrow: 0.2, browSlackOpacity: 0.2, gbx: 4, tension: 0.45, snap: 1,
      arousalMax: 0.4, valenceMin: -0.4, valenceMax: 0.3,
    },
    settledArousal: 0.25,
    calm: { tension: 0.35, valenceMin: -0.15 },
    quiet: { tension: 0.55, valenceMin: -0.55 },
    night: { tension: 0.55, valenceMin: -0.35, valenceMax: 0.6 },
    bother: { arousalMin: 0.62, valenceMax: 0.2, valenceMin: -0.75 },
    idle: { valenceMin: -0.3, valenceMax: 0.8, arousalMax: 0.66 },
  },
} as const;

const clamp = (lo: number, hi: number, v: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Place an emotion by reading its own definition.
 *
 * The geometry is not a mood, but it correlates with one strongly enough to be useful, and
 * "useful" is the whole bar here: the alternative for an unplaced face is never being seen at
 * all. A smile curve and a happy squint make valence; wide eyes, a raised brow, a jitter and a
 * fast arrival make arousal. The particle effect and the eye shape break the ties the geometry
 * cannot — see FX_HINT and EYE_HINT.
 *
 * ## Every reading is normalised against the range the catalogue actually uses
 *
 * The old formula divided the mouth curve by one number for both directions, and because the
 * catalogue's frowns reach −16 while its smiles stop near +20 measured from a rest of 7, the
 * two sides came out on different scales: a mouth four pixels below rest — a faint downturn —
 * scored −0.76, unhappier than the authored CRYING. Fifteen derived faces piled up at −1 and
 * the whole negative half of the plane stopped meaning anything. Splitting the curve into a
 * `smile` and a `frown` reading, each 0 at rest and about 1 at its own extreme, is most of the
 * fix; the rest of the readings follow the same rule.
 *
 * ## The coefficients are fitted, not guessed
 *
 * The authored table is 121 hand-placed faces, which is to say 121 labelled examples of
 * geometry → tone. The weights below are a ridge fit of these readings against the 86 of those
 * that carry no particle effect (so the fx hint cannot confound them), rounded. Against the
 * authored placements the fit halves the error of the formula it replaces: mean absolute error
 * 0.164 against 0.337 on valence and 0.126 against 0.229 on arousal. It also killed a
 * superstition: heavy lids were being read as −0.55 of arousal, which is what collapsed
 * twenty-one derived faces onto the 0.02 floor and swept them all into `tired`. The fit puts
 * the coefficient at about −0.12, because in the authored data a low lid belongs to DESPAIR and
 * SCHEMING as often as to SLEEPY, and lidT alone predicts nearly nothing.
 *
 * Params no authored face uses — `mCorner`, `mTeeth`, `mRound`, `mLip`, `mWob`, `heart`,
 * `money` — cannot be fitted at all and are set by hand, at the scale of the reading they most
 * resemble. They are named in the arithmetic below rather than left out, because everything
 * that uses them arrived after the port and would otherwise be read as a face at rest.
 */
function derive(name: string, def: EmotionDef): Expression {
  const b = def.base ?? {};
  const eye = { ...def.base, ...def.L, ...def.R };

  const mCurve = b.mCurve ?? REST.mCurve;
  const lidB = eye.lidB ?? 0;
  const browY = eye.browY ?? REST.browY;
  const browOp = eye.browOp ?? REST.browOp;
  const shake = eye.shake ?? 0;
  const snap = def.snap ?? 1;

  const N = DERIVE.norm;
  const smile = Math.max(0, mCurve - REST.mCurve) / N.smile;
  const frown = Math.max(0, REST.mCurve - mCurve) / N.frown;
  const wideMouth = ((b.mW ?? REST.mW) - REST.mW) / N.wideMouth;
  const open = ((b.mOpen ?? REST.mOpen) - REST.mOpen) / N.open;
  const lid = Math.max(0, (eye.lidT ?? REST.lidT) - REST.lidT);
  // browY is a coordinate, so *less* negative is lower: a brow pulled down toward the eye.
  // Anger and fatigue both do it — what tells them apart is `tension` below, not this
  const furrow = Math.max(0, browY - REST.browY) / N.furrow;
  const raise = Math.max(0, REST.browY - browY) / N.raise;
  // clamped: past a quarter of the rest height the eye is a slit, and a slit says the same
  // thing whether it is 20 px or 12
  const [wideEyeLo, wideEyeHi] = DERIVE.wideEyeClamp;
  const wideEye = clamp(wideEyeLo, wideEyeHi, (eye.eyeH ?? REST.eyeH) / REST.eyeH - 1);

  /**
   * How hard the face is working.
   *
   * An emphasised brow, a raised lower lid and a jitter are all muscles being *held*, and none
   * of them belongs on a face that is merely resting. This is the reading the old derivation
   * had no equivalent of, and its absence is why a straining face and a seething one landed in
   * the pool a rule draws from when nobody is looking at the screen.
   */
  const T = DERIVE.tension;
  const tension = clamp(
    0, 1,
    T.browOp * Math.max(0, browOp - REST.browOp) + T.lidB * lidB + T.shake * shake,
  );

  const V = DERIVE.valence;
  let valence = V.smile * smile + V.frown * frown + V.wideMouth * wideMouth;
  valence += V.mCorner * (b.mCorner ?? 0) + V.mWob * (b.mWob ?? 0);
  valence += V.cres * (eye.cres ?? 0) + V.arcB * (eye.arcB ?? 0);
  valence += V.blush * (eye.blush ?? 0) + V.heart * (eye.heart ?? 0);
  valence += V.starSparkle * ((eye.star ?? 0) + (eye.sparkle ?? 0)) + V.money * (eye.money ?? 0);
  valence += V.cross * (eye.cross ?? 0);
  valence += V.raise * raise + V.furrow * furrow;
  valence += V.shake * shake + V.wideEye * wideEye + V.snap * (snap - 1);
  valence += V.mY * ((b.mY ?? 0) / 8);

  // arousal.rest is where NEUTRAL sits in the authored table, so a face at rest arrives there
  const A = DERIVE.arousal;
  // Explicit `number`: `A.rest` is the literal type `0.2` (DERIVE is `as const`), and a bare
  // property read — unlike an arithmetic expression — does not widen on assignment to a
  // mutable binding, so `arousal` would otherwise stay pinned to that one literal value.
  let arousal: number = A.rest;
  arousal += A.shake * shake + A.wideEye * wideEye;
  arousal += A.raise * raise + A.furrow * furrow;
  arousal += A.snap * (snap - 1);
  arousal += A.cres * (eye.cres ?? 0) + A.blush * (eye.blush ?? 0) + A.lidB * lidB;
  arousal += A.wideMouth * wideMouth + A.open * open + A.frown * frown;
  arousal += A.mouthFx * ((b.mTeeth ?? 0) + (b.mRound ?? 0) + (b.mLip ?? 0));
  arousal += A.cross * (eye.cross ?? 0) + A.arcB * (eye.arcB ?? 0) + A.lid * lid;

  const fx = def.fx ? FX_HINT[def.fx] : undefined;
  if (fx) {
    valence += fx[0];
    arousal += fx[1];
  }

  const [valLo, valHi] = DERIVE.finalClamp.valence;
  const [arLo, arHi] = DERIVE.finalClamp.arousal;
  valence = clamp(valLo, valHi, valence);
  arousal = clamp(arLo, arHi, arousal);

  const tags = new Set<string>(fx ? fx[2].split(' ') : []);
  for (const [key, named] of EYE_HINT) {
    if ((eye[key] ?? 0) >= DERIVE.eyeHintThreshold) {
      for (const t of named.split(' ')) tags.add(t);
    }
  }
  // `rare` on every derived entry: it is what keeps a face nobody has looked at out of the
  // common rotation while still leaving it reachable — see the `curio` rule in rules.ts
  tags.add('rare');

  if (valence >= DERIVE.tagBounds.upDown) tags.add('up');
  if (valence <= -DERIVE.tagBounds.upDown) tags.add('down');

  /**
   * Tired, defined by what fatigue looks like rather than by what is left over.
   *
   * The old test was "low arousal and not visibly happy", which is a description of half the
   * catalogue: twenty-four faces carried the tag, among them a dismissal, a heartbreak and a
   * face doing arithmetic, and the yawn rule drew from all of them. Fatigue has a signature,
   * and every clause below is one part of it:
   *
   *  - the upper lid is genuinely down (`lid`), not merely narrowed;
   *  - the brow has gone slack — sagged toward the eye without gaining opacity, or faded out
   *    altogether. A brow held *above* rest is deliberate, which is what separates a sly, a
   *    reluctant and a gloating face (all heavily lidded, all with the brow up) from SLEEPY,
   *    TIRED, YAWNING and EXHAUSTED (all heavily lidded, all with the brow sagging and half
   *    transparent);
   *  - nothing is being held (`tension`) and nothing is being aimed at: a sideways gaze is
   *    attention pointed at something, and a tired face is not looking at anything;
   *  - the face does not snap in — sleepiness arrives slowly, by definition;
   *  - nothing else has claimed the face (see CLAIMED);
   *  - and the mood is in the narrow band the authored tired faces occupy, −0.4 to 0.3. Being
   *    devastated is not being sleepy, and neither is being delighted.
   */
  // the sag counts only while the brow is no more visible than at rest, because anger sags it
  // too and turns the opacity up; `browSlack` is the sleeping brow, faded out rather than moved
  const TB = DERIVE.tagBounds;
  const browSlack =
    (furrow >= TB.tired.browSlackFurrow && browOp <= REST.browOp) ||
    browOp <= TB.tired.browSlackOpacity;
  const tired =
    lid >= TB.tired.lid && browSlack &&
    Math.abs(b.gbx ?? 0) <= TB.tired.gbx && tension <= TB.tired.tension && snap <= TB.tired.snap &&
    !CLAIMED.some((t) => tags.has(t)) &&
    arousal <= TB.tired.arousalMax && valence >= TB.tired.valenceMin && valence <= TB.tired.valenceMax;
  if (tired) tags.add('tired');

  // `calm` and `quiet` are not the same request and used to be handed out together. Every
  // authored `calm` face is at −0.05 or above and none of them is holding anything; `quiet`
  // reaches down to MELANCHOLY and RESIGNED. Split at the authored boundaries, a rule that
  // wants "something small and still, nobody is looking" can no longer draw a seething face.
  const settled = arousal <= TB.settledArousal;
  if (settled && tension <= TB.calm.tension && valence >= TB.calm.valenceMin) tags.add('calm');
  if (settled && tension <= TB.quiet.tension && valence >= TB.quiet.valenceMin) tags.add('quiet');
  // the evening wind-down: a settled face that is not wretched, or a tired one
  if (
    tired ||
    (settled && tension <= TB.night.tension &&
      valence >= TB.night.valenceMin && valence <= TB.night.valenceMax)
  ) {
    tags.add('night');
  }

  // being prodded is answered by a startle or an objection, never by delight — and never by
  // the bottom of the plane either, because five taps do not warrant being betrayed
  if (arousal >= TB.bother.arousalMin && valence <= TB.bother.valenceMax && valence >= TB.bother.valenceMin) {
    tags.add('bother');
  }
  // mild enough to show for no reason. The floor is where the authored `idle` faces stop
  // (BORED, at −0.35) rather than a symmetric band: a bot that idles at −0.55 is sulking
  if (valence >= TB.idle.valenceMin && valence <= TB.idle.valenceMax && arousal <= TB.idle.arousalMax) {
    tags.add('idle');
  }

  return { name, tone: { valence, arousal }, tags: [...tags], weight: 0.5 };
}

// ---- the catalogue, enumerated -----------------------------------------------------------

const AUTHORED = new Map(TABLE.map((e) => [e.name, e]));

/**
 * Everything the local layer can reach, in catalogue order.
 *
 * Enumerating `EMOTION_NAMES` rather than filtering `TABLE` is the load-bearing change: the
 * list is whatever the face catalogue holds today, minus the four names another subsystem
 * owns. An authored placement is used where there is one; everything else is derived. A
 * `TABLE` entry naming an emotion that no longer exists simply falls out, which is the same
 * silent-typo protection the old `name in EMOTIONS` filter gave.
 */
export const EXPRESSIONS: readonly Expression[] = EMOTION_NAMES.filter((n) => !RESERVED.has(n)).map(
  (name) => {
    const hand = AUTHORED.get(name);
    return hand ? { ...hand, weight: 1 } : derive(name, EMOTIONS[name]);
  },
);

/**
 * How much of the catalogue the local layer actually reaches, and why the rest is out.
 *
 * Printed by the debug CLI. `unplaced` is the number the model can name but the bot cannot
 * reach on its own initiative — it should be zero, and if it is not, something excluded an
 * emotion that nobody meant to exclude.
 */
export function expressionCoverage(): {
  catalogue: number;
  reachable: number;
  authored: number;
  derived: number;
  reserved: number;
  unplaced: string[];
} {
  const reachable = new Set(EXPRESSIONS.map((e) => e.name));
  return {
    catalogue: EMOTION_NAMES.length,
    reachable: reachable.size,
    authored: EXPRESSIONS.filter((e) => e.weight >= 1).length,
    derived: EXPRESSIONS.filter((e) => e.weight < 1).length,
    reserved: RESERVED.size,
    unplaced: EMOTION_NAMES.filter((n) => !reachable.has(n) && !RESERVED.has(n)),
  };
}

// ---- picking ---------------------------------------------------------------------------

/**
 * The last handful of faces, so the same one does not come round twice in a minute.
 *
 * Suppression rather than exclusion: a recently used face is heavily down-weighted, not
 * forbidden. A hard ban makes the sequence *less* natural, because a bot that visibly never
 * repeats itself is as obviously mechanical as one that always does.
 */
const recent: string[] = [];
const RECENT_KEEP = 12;

export function noteExpressionUsed(name: string): void {
  recent.push(name);
  if (recent.length > RECENT_KEEP) recent.shift();
}

/** What has been on the face lately — read by the debug CLI and by the variety check. */
export const recentExpressions = (): readonly string[] => recent;

const matches = (e: Expression, tags: readonly string[]): boolean =>
  tags.length === 0 || tags.some((t) => e.tags.includes(t));

/**
 * Draw a face for a situation.
 *
 * Three filters and one weighted pick: candidates must carry one of the requested tags, an
 * optional `theme` tag nudges the draw toward whatever the last few minutes have been about,
 * the mood decides between them (see pickByMood), and anything used lately gets its chance
 * cut. Returns null when nothing matches, which callers must handle by doing nothing rather
 * than by falling back to NEUTRAL — a rule with no fitting face should stay quiet.
 *
 * Weights are integers because the draw is "offer this entry n times", which keeps the whole
 * thing to one array and one `pickByMood` call. The scale is small on purpose: the point is
 * to shift the odds, not to make the outcome predictable.
 */
export function pickExpression(
  tags: readonly string[],
  opts: { theme?: string | null } = {},
): string | null {
  const pool = EXPRESSIONS.filter((e) => matches(e, tags));
  if (!pool.length) return null;

  const weighted: Expression[] = [];
  for (const e of pool) {
    // authored 6, derived 3 — then halved for anything seen in the last dozen draws, and
    // doubled when it fits the running theme. Never zero: every entry keeps a chance.
    let n = e.weight >= 1 ? 6 : 3;
    const seen = recent.lastIndexOf(e.name);
    if (seen >= 0) n = seen < RECENT_KEEP - 5 ? Math.round(n / 2) : 1;
    if (opts.theme && e.tags.includes(opts.theme)) n *= 2;
    for (let i = 0; i < Math.max(1, n); i++) weighted.push(e);
  }
  const pick = pickByMood(weighted);
  noteExpressionUsed(pick.name);
  return pick.name;
}
