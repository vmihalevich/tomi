import type { MouthAll } from './types';
import { opens } from './mouth';
import {
  SPEEDS, MOODS, VISEMES, LIMITS, JITTER, GAP_EVERY, GAP_LEN, BUMP_HALF,
  SPEECH_ENGINE, apertureGate, bumpCentre, clampSpeechMs, clampToward, envAt, prng, warpAt,
  type SpeechMood, type SpeechSpeed, type SpeedDef, type MoodDef, type VisemeId,
} from './speech-shape';

/**
 * The speaking mouth: a draw-time modulation of the mouth, and never a spring target.
 *
 * ## Why not a spring
 *
 * The mouth this replaces was one line in `core/loop.ts` — `mouth.mOpen.t = 13 + 9·sin(now/70)`
 * — written into a **spring target**. Four reasons that had to stop, and none of them is a
 * matter of taste:
 *
 *  1. **The project already states this invariant twice.** `overlay-types.ts` rule 1: an
 *     overlay "never writes a spring… it may contribute a render-time `FaceBias` — an
 *     additive nudge applied while drawing, never stored". `face/gesture.ts`: "a gesture here
 *     is a transient displacement with no pose at all… Nothing in this module touches a
 *     spring." Speech is exactly that kind of thing — not a pose, an instantaneous
 *     displacement — so a third mechanism with the same meaning has to be built the same way,
 *     or "the face has one owner" is a slogan.
 *  2. **A spring physically cannot keep up.** `core/spring.ts` is stiffness 130·m², damping
 *     13·m, ζ ≈ 0.57 at every m; at m = 1 the 10→90 % rise is about 120 ms. `vfast` needs a
 *     full open-and-shut in 110–160 ms. A spring low-passes that into a permanently
 *     half-open gape. Arithmetic, not opinion.
 *  3. **A target write loses to `face/drive.ts`.** The frame order is: the loop's own block →
 *     `stepFace(dt)` → `stepDrive(…)` inside it → only then every spring's `.step(dt)`. So
 *     `drive.ts` writes the mouth *after* any writer in the loop and wins. Ten emotions drive
 *     the mouth from there.
 *  4. **Composition with the emotion falls out for free.** The emotion's mouth stays the
 *     *carrier* (`mW`, `mCurve`, `mSkew`, `mCorner`); speech modulates the opening on top.
 *     Nothing is erased — and "speech must not erase the emotion" is the requirement.
 *
 * The payoff is visible at the end of a line: the old code needed `setEmotion(getEmotion())`
 * in two places to re-aim the springs it had hijacked (which silently re-rolled the emotion's
 * random variant and restarted the `motion.ts`/`drive.ts` clocks — a real defect, deleted
 * with this feature). The new code needs nothing at all: when speech stops it stops writing,
 * and the mouth is already exactly the one the springs produced.
 *
 * ## The clock is the wall clock
 *
 * `now` arrives from `drawFace`, and the time since the start is read from it rather than
 * accumulated per frame. Same argument as `gesture.ts`: a duration given in milliseconds has
 * to mean milliseconds, and it must end when it was going to end even if the tab stalled for
 * 200 ms. This is the opposite of an overlay's gated phase, which must survive being paused.
 * It also means there is nothing to drift: the deadline is `startedAt + ms` and is computed
 * once. `app.slowMo` deliberately does not scale it — a debug switch must not change what
 * "4500 ms" means.
 *
 * ## Cost
 *
 * No allocation in the frame path: the schedule is a cursor of module-level numbers, the
 * viseme interpolation writes into module-level scalars, and the PRNG advances only at a
 * syllable boundary. About a dozen multiplies, one `Math.sin` and one `Math.pow`-free
 * envelope per frame — roughly one overlay's bias.
 *
 * ## One caveat, stated rather than glossed
 *
 * `speechMouth` is idempotent in its *clock*: calling it twice with the same `now` advances
 * no state and reads the same envelope. It is **not** idempotent in `m`, because it reads the
 * carrier out of `m` and writes the biased value back — a second call would compose on top of
 * its own output. In `face/face.ts` the copy `M[k] = mouth[k].x` happens on the line before,
 * so this cannot arise; anywhere else, refresh the carrier first.
 */

// ---- the single slot -----------------------------------------------------------------

let live = false;
/** wall clock at the start */
let startedAt = 0;
/** wall-clock deadline. `endSpeech` may pull it in; the schedule still uses `spanMs` */
let endsAt = 0;
/** the granted duration the schedule was built against */
let spanMs = 0;
let fadeMs = 0;
let attackMs = 0;

let speed: SpeechSpeed = 'normal';
let mood: SpeechMood = 'neutral';
let def: Readonly<SpeedDef> = SPEEDS.normal;
let mo: Readonly<MoodDef> = MOODS.neutral;
let bumpC = 0.5;
let seed = 0;

/**
 * A replacement glides down from where the outgoing mouth was rather than snapping shut.
 *
 * A second `speakMouth` at equal or higher priority replaces the first, and the new claim's
 * first syllable starts from a closed mouth. Without this the switch frame jumps from
 * whatever the old claim was showing straight to nearly shut, which is a click. 70 ms is
 * shorter than the fastest syllable, so it can never mask a whole one.
 */
const HANDOFF_MS = SPEECH_ENGINE.handoffMs;
let handoffAmp = 0;
let lastAmp = 0;

// ---- the syllable cursor -------------------------------------------------------------

let rnd = prng(0);
/** ms since `startedAt` at which the current segment begins */
let segStart = 0;
let segDur = 1;
let segIdx = -1;
let segPause = false;
let segPath: readonly VisemeId[] = SPEEDS.normal.paths[0];
/** syllables since the last word pause, and how many are due before the next */
let sinceGap = 0;
let gapAt = 4;
/**
 * Coarticulation. Inside a word the mouth does not shut between syllables: each voiced
 * segment rides on a floor (`SpeedDef.link`) that is shared with its voiced neighbour at the
 * boundary and falls to zero at a word pause, and its shape starts from where the previous
 * syllable's ended. `segStress` gives every syllable its own weight, the first after a pause
 * the full one, so a phrase has a rhythm rather than a metronome's beat.
 */
let linkA = 0;
let linkB = 0;
let segStress = 1;
let fromPath: readonly VisemeId[] | null = null;

function resetCursor(): void {
  rnd = prng(seed);
  segStart = 0;
  segDur = 0;
  segIdx = -1;
  segPause = false;
  segPath = def.paths[0];
  linkB = 0;
  sinceGap = 0;
  gapAt = GAP_EVERY[0] + ((rnd() * (GAP_EVERY[1] - GAP_EVERY[0] + 1)) | 0);
  advance();
}

/**
 * Build the next segment — a syllable, or the pause between words.
 *
 * The last segment of a request is **compressed to fit** rather than being cut off partway
 * through: a 10 ms request has to be one whole clap, not the first 3 % of a syllable, and a
 * 4500 ms one has to finish with the mouth shut. This is also what keeps `segStart` from ever
 * running past `spanMs`, so the walk terminates for any duration.
 */
function advance(): void {
  const wasVoiced = segIdx >= 0 && !segPause;
  const lastPath = segPath;
  segStart += segDur;
  segIdx++;
  const base = 1000 / def.sps;

  if (sinceGap >= gapAt) {
    // A word pause. Not a metronome's rest: its length is drawn from the same stream as the
    // syllables, so "3 to 6 syllables then a breath" reads as speech rather than as a bar.
    segPause = true;
    segDur = base * (GAP_LEN[0] + rnd() * (GAP_LEN[1] - GAP_LEN[0]));
    sinceGap = 0;
    gapAt = GAP_EVERY[0] + ((rnd() * (GAP_EVERY[1] - GAP_EVERY[0] + 1)) | 0);
    linkA = 0;
    linkB = 0;
    fromPath = null;
  } else {
    segPause = false;
    segDur = base * (1 + (rnd() * 2 - 1) * JITTER);
    segPath = def.paths[(rnd() * def.paths.length) | 0];
    // the caricatures are defined by their one fixed shape, so only the natural speeds vary
    segStress = sinceGap === 0 || def.link === 0 ? 1 : STRESS_MIN + rnd() * (1 - STRESS_MIN);
    sinceGap++;
    linkA = wasVoiced ? linkB : 0;
    linkB = sinceGap < gapAt ? def.link : 0;
    fromPath = wasVoiced && def.link > 0 ? lastPath : null;
  }

  const room = spanMs - segStart;
  if (segDur > room) segDur = room;
  if (segDur < 1) segDur = 1;
}

/**
 * Put the cursor on the segment containing `tRel`.
 *
 * Forward is the normal direction and costs at most a couple of steps a frame. A request for
 * an earlier time rewinds to zero and walks — only the harness does that (arrow keys step
 * backwards through a syllable), and because the PRNG is re-seeded the walk lands on exactly
 * the same schedule, which is what makes a stepped measurement repeatable.
 */
function seek(tRel: number): void {
  if (tRel < segStart) resetCursor();
  // the compressed last segment guarantees termination; the counter is a belt for the case
  // where `spanMs` is somehow zero, because a hung frame is worse than a wrong mouth
  let guard = 0;
  while (tRel >= segStart + segDur && guard++ < 2_000_000) advance();
}

// ---- the composed viseme, in module scalars (the draw path must not allocate) ---------

let vOpen = 0;
let vW = 0;
let vRound = 0;
let vTaper = 0;
let vLip = 0;
let vTeeth = 0;
let vCorner = 0;

/** Catmull-Rom through four values: C1 at every viseme, so the mouth never kinks at one. */
const cr = (p0: number, p1: number, p2: number, p3: number, f: number): number =>
  p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));

/** share of a syllable over which its shape takes over from the previous syllable's last one */
const COART = 0.35;
/** the lightest syllable, as a share of a stressed one */
const STRESS_MIN = 0.72;

/** Interpolate the current segment's shape path at traversal position `q` ∈ [0,1]. */
function shapeAt(q: number): void {
  const n = segPath.length;
  const fi = q * (n - 1);
  let i0 = fi | 0;
  if (i0 > n - 1) i0 = n - 1;
  const i1 = i0 + 1 > n - 1 ? n - 1 : i0 + 1;
  const f = fi - i0;
  const a = VISEMES[segPath[i0 > 0 ? i0 - 1 : 0]];
  const b = VISEMES[segPath[i0]];
  const c = VISEMES[segPath[i1]];
  const d = VISEMES[segPath[i1 + 1 > n - 1 ? n - 1 : i1 + 1]];
  vOpen = cr(a.open, b.open, c.open, d.open, f);
  vW = cr(a.w, b.w, c.w, d.w, f);
  vRound = cr(a.round, b.round, c.round, d.round, f);
  vTaper = cr(a.taper, b.taper, c.taper, d.taper, f);
  vLip = cr(a.lip, b.lip, c.lip, d.lip, f);
  vTeeth = cr(a.teeth, b.teeth, c.teeth, d.teeth, f);
  vCorner = cr(a.corner, b.corner, c.corner, d.corner, f);

  if (fromPath && q < COART) {
    const z = VISEMES[fromPath[fromPath.length - 1]];
    const k = smoothstep(q / COART);
    vOpen = z.open + (vOpen - z.open) * k;
    vW = z.w + (vW - z.w) * k;
    vRound = z.round + (vRound - z.round) * k;
    vTaper = z.taper + (vTaper - z.taper) * k;
    vLip = z.lip + (vLip - z.lip) * k;
    vTeeth = z.teeth + (vTeeth - z.teeth) * k;
    vCorner = z.corner + (vCorner - z.corner) * k;
  }
}

const smoothstep = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

/**
 * How present the speech is overall, 0..1 — the attack, the release ramp, and nothing else.
 *
 * The release is a **ramp, not a cut**: the last `min(SPEECH_ENGINE.rampMaxMs, rampShare x
 * duration)` — 180 ms or 30 % — fade the
 * whole modulation to zero, so the last syllable finishes playing instead of being chopped.
 * The 30 % share is what makes the 10 ms extreme work at all — a fixed 180 ms ramp on a 10 ms
 * request would be the whole request, and the mouth would never open.
 */
function ampEnv(tRel: number): number {
  const left = endsAt - startedAt - tRel;
  if (left <= 0) return 0;
  let a = left >= fadeMs ? 1 : smoothstep(left / fadeMs);
  if (tRel < attackMs) a *= smoothstep(tRel / attackMs);
  return a;
}

// ---- public API ----------------------------------------------------------------------

interface StartSpeech {
  /** already clamped by the channel; clamped again here because this is the engine's contract */
  ms: number;
  speed: SpeechSpeed;
  mood: SpeechMood;
  /** wall clock of the start; defaults to now. The harness pins it, which pins the PRNG */
  at?: number;
  /**
   * Override the PRNG seed.
   *
   * Normally the seed *is* the start instant, which is what makes two calls a second apart
   * two different mouths. The harness needs the opposite: to move the clock — `at` shifted
   * backwards is how it lands on a chosen frame — while the schedule stays put, so that
   * stepping 40 ms at a time walks one syllable instead of a fresh one each press.
   */
  seed?: number;
}

export function startSpeech(o: StartSpeech): void {
  const ms = clampSpeechMs(o.ms);
  const at = o.at ?? performance.now();

  // carry the outgoing mouth's amplitude across, so a replacement glides instead of clicking
  handoffAmp = live ? lastAmp : 0;
  lastAmp = 0;

  speed = o.speed;
  mood = o.mood;
  def = SPEEDS[speed];
  mo = MOODS[mood];
  bumpC = bumpCentre(def.env, def.hold);

  startedAt = at;
  spanMs = ms;
  endsAt = at + ms;
  fadeMs = Math.min(SPEECH_ENGINE.rampMaxMs, ms * SPEECH_ENGINE.rampShare);
  attackMs = Math.min(SPEECH_ENGINE.attackMaxMs, ms * SPEECH_ENGINE.attackShare);
  // seeded from the start instant: two calls at the same instant are the same mouth, which
  // is what the harness needs, and two calls a second apart are different, which is what a
  // companion needs
  seed = o.seed !== undefined ? o.seed | 0 : Math.round(at * 1000) | 0;
  live = true;
  resetCursor();
}

/**
 * Stop speaking. `fadeMs` 0 is an immediate cut and is used for exactly one thing — the face
 * going to sleep, where a mouth that keeps moving for another 90 ms is the mumbling bug in
 * new clothes. Everything else (barge-in, a stopped reply) gets the short ramp.
 */
export function endSpeech(fade: number = SPEECH_ENGINE.stopFadeMs): void {
  if (!live) return;
  if (fade <= 0) {
    live = false;
    lastAmp = 0;
    return;
  }
  const now = performance.now();
  const left = endsAt - now;
  if (left <= fade) return; // already inside a ramp at least this short
  endsAt = now + fade;
  fadeMs = fade;
}

export const speechActive = (): boolean => live;

/** ms until the mouth stops, 0 when silent. */
export function speechRemaining(now: number = performance.now()): number {
  if (!live) return 0;
  const left = endsAt - now;
  return left > 0 ? left : 0;
}

/**
 * Modulate the mouth for this frame. Mutates `m` in place: no allocation, no springs.
 *
 * Called from `face/face.ts` immediately after the copy of the springs into the scratch, and
 * before `drawMouth` — so `drawMouth` stays a pure renderer of `MouthAll`, which is the file
 * whose geometry is compared against `face-grid-prototype.html` by eye.
 */
export function speechMouth(m: MouthAll, now: number): number {
  if (!live) return 0;
  if (now >= endsAt) {
    live = false;
    lastAmp = 0;
    return 0;
  }
  return sample(m, now - startedAt);
}

/**
 * Deterministic step for the harness: the clock is nailed down instead of being read.
 *
 * `tMs` is time since the start of the current speech. Same arithmetic as `speechMouth`, so
 * a measurement taken here is a measurement of the shipped path — which is the only reason
 * to have it. A headless run of this is `src/dev/speech-probe.mjs`.
 */
export function speechAt(m: MouthAll, tMs: number): number {
  if (!live) return 0;
  if (tMs >= spanMs) return 0;
  return sample(m, tMs);
}

/**
 * The whole composition. Reads the carrier out of `m`, writes the biased value back.
 *
 * **Nine parameters are driven: `mOpen mW mCorner mCornerA mLip mTeeth mTongue mRound mTaper`.**
 * `mCurve`, `mSkew`, `mY` and `mWob` are the emotion's and are never written — the aperture
 * is speech's, the expression is the face's, and that split is what makes a mood compose with
 * an emotion instead of overwriting it. The measurements behind it are on `MOODS` in
 * speech-shape.ts; `mY` in particular is left alone because the mouth already rides the head's
 * breath through `face/face.ts`, and a second writer on one anchor is how the face acquired
 * six owners the first time.
 */
function sample(m: MouthAll, tRel: number): number {
  if (tRel < 0) return 0;

  const A = ampEnv(tRel);
  if (A <= 0) {
    lastAmp = 0;
    return 0;
  }
  // tells `drawMouth` it is a chatting mouth, and over a shut carrier to use its continuous scale
  const talk = opens(m) ? 2 : 1;

  seek(tRel);
  const p = (tRel - segStart) / segDur;
  const tSec = tRel / 1000;

  // ---- the syllable's own amplitude ----
  let eRaw = segPause ? 0 : envAt(def.env, p, def.hold);
  if (!segPause) {
    if (def.overshoot > 1) {
      // An overshoot is a bump, not a scale: the mouth goes past its target as it arrives and
      // settles back, which is what an overshoot *is*. A flat scale would just be a louder mouth.
      const d = Math.abs(p - bumpC) / BUMP_HALF;
      if (d < 1) {
        const b = (1 - d) * (1 - d);
        eRaw *= 1 + (def.overshoot - 1) * b;
      }
    } else if (def.overshoot < 1) {
      // An *under*shoot is the opposite statement - "this mouth never gets all the way there" -
      // so it scales the whole envelope. As a bump it would have cut a notch into the tip of the
      // triangle, which is a double peak rather than a mouth that opens less.
      eRaw *= def.overshoot;
    }
  }
  if (!segPause) {
    const link = linkA + (linkB - linkA) * smoothstep(p);
    eRaw = link + (1 - link) * segStress * eRaw;
  }
  eRaw *= def.amp;
  if (def.shakeHz !== 0) {
    // `vfast` only: without this the fast mouth reads as a vibrating jaw. Grouping the
    // amplitude at roughly a word rate is what turns the clatter back into speech
    eRaw *= 1 - def.shakeAmt * (0.5 + 0.5 * Math.sin(2 * Math.PI * def.shakeHz * tSec));
  }

  let eAmp = A * eRaw;
  if (handoffAmp > 0) {
    if (tRel < HANDOFF_MS) {
      const glide = handoffAmp * (1 - tRel / HANDOFF_MS);
      if (glide > eAmp) eAmp = glide;
    } else handoffAmp = 0;
  }
  lastAmp = eAmp;

  /** the envelope as the rest of the composition sees it, glide included */
  const eEff = A > 1e-6 ? Math.min(1, eAmp / A) : 0;
  /**
   * How strongly the mood colours the mouth.
   *
   * It keeps a floor through the trough and through a word pause, because a smile that
   * appears and vanishes with every syllable is not a smile — it is a flicker. The floor is
   * still scaled by `A`, so at the end of the release the colouring is gone too and the
   * mouth is exactly the emotion's own.
   */
  const mAmp = A * (SPEECH_ENGINE.moodFloor + (1 - SPEECH_ENGINE.moodFloor) * eEff);

  shapeAt(segPause ? 0 : warpAt(def.env, p, def.hold));

  // ---- the opening ----
  /*
   * Relative to the room there is, never in absolute pixels.
   *
   * `mOpen` in the catalogue runs 10…64. A fixed contribution would be invisible on YAWNING
   * (64, and its own note says one more pixel clips the frame) and would shove a resting face
   * past the ceiling a *chatting* mouth keeps to (`LIMITS`). So the speech share is a
   * fraction of the headroom above the carrier — and for a carrier already at or past the
   * ceiling the headroom is zero, so the mouth articulates by *closing* instead, through
   * `dip`: a yawn that talks pulses 10 px narrower rather than trying to open wider than the
   * display.
   */
  const cOpen = m.mOpen;
  const oLim = LIMITS.mOpen;
  const ceil = cOpen > oLim[1] ? cOpen : oLim[1];
  const span = ceil - cOpen;
  const dip = Math.min(cOpen * SPEECH_ENGINE.dipShare, SPEECH_ENGINE.dipMaxPx);
  let share = vOpen * mo.openMul * eAmp;
  if (share > 1) share = 1;
  let open = cOpen - dip * A * (1 - eEff) + span * share;
  if (mo.quiverPx !== 0) open += mo.quiverPx * Math.sin(2 * Math.PI * mo.quiverHz * tSec) * eAmp;
  m.mOpen = clampToward(open, cOpen, oLim[0], oLim[1]);

  // ---- width ----
  /*
   * Width is a share of the *room*, exactly like the opening, and for the same reason.
   *
   * It used to be a fraction of the carrier, which is wrong at both ends of the catalogue:
   * `mW` runs from 10 to 244, so ±30 % is 3 px on a hairline mouth and 73 px on the caricature
   * yawn. Reaching into the headroom instead means the widest speaking mouth is the widest one
   * T2 measured as safe (60 px, eight grid cells) whatever face it is sitting on, and a face
   * already wider than that can only be narrowed — which is right, because nothing is wider
   * than a full yawn.
   */
  const cW = m.mW;
  const wUp = Math.max(LIMITS.mW[1], cW) - cW;
  const wDown = cW - Math.min(LIMITS.mW[0], cW);
  let wDev = vW * eAmp + mo.w * mAmp;
  if (def.breathAmt !== 0) {
    // `normal` only: a slow breath across the phrase rather than the syllable, so an ordinary
    // speaking mouth is not identical every 294 ms
    wDev += def.breathAmt * Math.sin(2 * Math.PI * def.breathHz * tSec) * A;
  }
  m.mW = clampToward(
    cW + wDev * (wDev > 0 ? wUp : wDown), cW, LIMITS.mW[0], LIMITS.mW[1],
  );

  // ---- the corners: the whole of the mood's expression ----
  // `mCorner` is positive-raises and moves +-16 px on a wide open mouth, which is two grid
  // cells; `mCurve` would have been the obvious choice and is capped into near-invisibility on
  // an open mouth by the renderer. See the note on MOODS.
  m.mCorner = clampToward(
    m.mCorner + vCorner * eAmp + mo.corner * mAmp, m.mCorner,
    LIMITS.mCorner[0], LIMITS.mCorner[1],
  );
  /*
   * The asymmetry, which is a `smirk` and almost nothing else.
   *
   * It rides `mAmp` rather than `eAmp` — with the mood floor, so the lopsidedness holds through
   * a word pause instead of appearing and vanishing with each syllable. A smirk that only
   * exists at the peak of a syllable is a twitch.
   */
  if (mo.cornerA !== 0) {
    m.mCornerA = clampToward(
      m.mCornerA + mo.cornerA * mAmp, m.mCornerA,
      LIMITS.mCornerA[0], LIMITS.mCornerA[1],
    );
  }

  // ---- the jaw, which may lag the opening ----
  let lipAmp = eAmp;
  if (def.lipLagMs !== 0) {
    /*
     * `vslow` only: the lower lip runs 90 ms behind the opening.
     *
     * In real slow motion the jaw arrives after the lips, and at 1.2 syllables a second that
     * delay is visible — it is a good part of what makes the caricature read as slow *motion*
     * rather than as a slow mouth. Sampled inside the current syllable and floored at zero
     * across the boundary: the envelope is zero at both ends of a syllable anyway, so the
     * approximation costs a fraction of a pixel and saves keeping a second cursor.
     */
    const pl = (tRel - def.lipLagMs - segStart) / segDur;
    lipAmp = pl <= 0 ? 0 : A * envAt(def.env, pl, def.hold) * def.amp;
  }
  m.mLip = clampToward(
    m.mLip + vLip * lipAmp + mo.lip * mAmp, m.mLip, LIMITS.mLip[0], LIMITS.mLip[1],
  );

  /*
   * Teeth and a tongue only exist above an opening that can hold them.
   *
   * The band is 5 px at `mOpen` 14 against a ~7.5 px grid cell, so below roughly 24 it is
   * noise. And both of them above 0.15 force `face/mouth.ts` down its *open* branch — an
   * `angry` mood keeping teeth through the trough of a syllable would make a nearly shut mouth
   * render as a hole. The gate is on the opening this frame actually composed, so it closes
   * with the mouth rather than being guessed from the mood.
   */
  const ap = apertureGate(m.mOpen);
  m.mTeeth = clampToward(
    m.mTeeth + (vTeeth * eAmp + mo.teeth * mAmp) * ap, m.mTeeth,
    LIMITS.mTeeth[0], LIMITS.mTeeth[1],
  );
  m.mTongue = clampToward(
    m.mTongue + mo.tongue * mAmp * ap, m.mTongue, LIMITS.mTongue[0], LIMITS.mTongue[1],
  );
  m.mRound = clampToward(
    m.mRound + (vRound + def.round) * eAmp + mo.round * mAmp, m.mRound,
    LIMITS.mRound[0], LIMITS.mRound[1],
  );
  m.mTaper = clampToward(
    m.mTaper + (vTaper + def.taper) * eAmp + mo.taper * mAmp, m.mTaper,
    LIMITS.mTaper[0], LIMITS.mTaper[1],
  );
  return talk;
}

// ---- introspection, for the harness and the HUD --------------------------------------

interface SpeechTrace {
  live: boolean;
  /** ms since the start */
  t: number;
  /** the granted duration */
  span: number;
  /** ms left before the mouth stops */
  left: number;
  speed: SpeechSpeed;
  mood: SpeechMood;
  /** index of the current segment in the schedule */
  syllable: number;
  /** whether that segment is a word pause */
  pause: boolean;
  /** the shape sequence the current syllable walks */
  path: readonly VisemeId[];
  /** ms since the start at which the current segment began */
  segStart: number;
  /** the current segment's length, ms */
  segDur: number;
  /** progress through the current segment, 0..1 */
  p: number;
  /** the composed amplitude last written */
  amp: number;
  /** overall presence: attack × release */
  strength: number;
}

/**
 * Everything about the live speech, as plain numbers.
 *
 * Published for the same reason `__ovl` is: reading a proof off a screenshot of a HUD is not
 * a proof. `t` is optional so a harness stepping the clock by hand gets the trace for the
 * frame it just stepped rather than for the wall clock.
 */
export function speechTrace(t?: number): SpeechTrace {
  const tRel = t ?? (live ? performance.now() - startedAt : 0);
  return {
    live,
    t: tRel,
    span: spanMs,
    left: live ? Math.max(0, endsAt - startedAt - tRel) : 0,
    speed,
    mood,
    syllable: segIdx,
    pause: segPause,
    path: segPath,
    segStart,
    segDur,
    p: segDur > 0 ? (tRel - segStart) / segDur : 0,
    amp: lastAmp,
    strength: live ? ampEnv(tRel) : 0,
  };
}
