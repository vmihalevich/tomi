import { S } from '@/settings/store';
import { TRANSIENT } from './emotions';
import { canonical } from './emotion-families';
import { nodAt, shakeAt, type HeadOffset } from './gesture';
import {
  GESTURE_RAMP_MS, HEAD_BEATS, HEAD_GESTURES, SQUASH,
  type HeadBeat, type HeadGesture,
} from './motion-model';
import { CELL_PX, MIN_CELLS } from './overlay-model';
import { ANCHORS } from './model';
import { restBreath } from './life';

/**
 * Procedural head motion for gesture emotions. Springs settle once and stay put, so a
 * nod ("yes-yes-yes") or a head shake ("no-no-no") can't come from targets alone —
 * they need an oscillator driven by time since the emotion started.
 *
 * Every gesture ramps in from zero and decays back to zero, so a transient enters
 * from whatever pose the face held and leaves it exactly where it was.
 *
 * This module answers with **two** contours, and they are separate on purpose. `headMotion`
 * is a displacement, summed with the gesture layer's and the overlay layer's in face.ts
 * because that is what displacements of one head do. `headSquash` is a scale: it multiplies
 * rather than sums, its identity is 1 rather than 0, and it pivots at the base of the head
 * instead of at the rotation centre. Folding it into `HeadOffset` would have put a fourth
 * term with a different algebra inside a line that reads as a sum — and `HeadOffset` is
 * declared in face/gesture.ts, where the type's whole promise is a movement with no pose.
 *
 * The nod and the shake themselves come from face/gesture.ts, which is where the
 * *parameterised* primitive lives — the one the choreography layer drives directly. Sharing
 * the two curves means a nod played by an act and a nod played by the NODDING emotion are
 * the same movement at different settings, rather than two hand-tuned sines that agree today
 * and drift the first time either is touched. The lifetime here belongs to `envelope`, so
 * these pass an unbounded cycle count and let the transient's own duration end them.
 */

export type { HeadOffset };

/**
 * `amb` is 1 with the head-bob setting on and 0 otherwise. It multiplies only the decorative
 * rocking in an entry, so a mood keeps its held lean while its sway is switched off.
 *
 * `c` is the loop clock, ms: the absolute clock for a persistent emotion and the age for a
 * transient. Endless oscillations read `c`, so the same mood entered again continues its
 * rhythm instead of restarting it; one-shot curves read `tMs`.
 */
type MotionFn = (tMs: number, env: number, amb: number, c: number) => Partial<HeadOffset>;

/** the envelope owns the lifetime of an emotion's motion, so its oscillator never self-ends */
const ENDLESS = Infinity;

const TAU = Math.PI * 2;

const ZERO: HeadOffset = { x: 0, y: 0, rot: 0 };

/** half-sine envelope: 0 → 1 → 0 over the transient's lifetime. `tMs` is never negative here */
function envelope(name: string, tMs: number): number {
  const dur = TRANSIENT[name];
  if (!dur) return Math.min(1, tMs / GESTURE_RAMP_MS); // persistent emotion: ramp in only
  return Math.sin(Math.PI * Math.min(1, tMs / dur));
}

const MOTIONS: Record<string, MotionFn> = {
  // the entries of HEAD_GESTURES in face/motion-model.ts are five shapes over coefficients,
  // installed by the loop below the literal

  // ---- added with the second pass on the catalogue ----
  // A startle is a single impulse, not an oscillation: back hard, then a damped return. The
  // envelope is deliberately ignored here — a half-sine ramp would make the jolt *arrive*
  // slowly, which is the one thing a startle must not do.
  STARTLED: (t) => {
    const p = t / 1000;
    return { y: -13 * Math.exp(-p * 6.5) * Math.cos(p * 11), rot: -0.03 * Math.exp(-p * 6) };
  },
  // two sharp upward jolts, at the two mouth spikes face/drive.ts drives
  HICCUP: (t) => {
    const p = t / 1000;
    const j = Math.exp(-((p - 0.15) ** 2) / 0.003) + 0.8 * Math.exp(-((p - 0.62) ** 2) / 0.003);
    return { y: -9 * j, rot: -0.02 * j };
  },
  // head back and around, slowly, the way a stretch actually goes
  STRETCHING: (t, e) => {
    const p = t / 1000;
    return { y: -7 * e, x: Math.sin(p * 1.4) * 5 * e, rot: Math.sin(p * 1.4) * 0.05 * e };
  },
  // a high-frequency buzz that decays: current going through, then stopping
  ZAPPED: (t, e) => {
    const p = t / 1000;
    return {
      x: Math.sin(p * 62) * 4 * e,
      y: Math.sin(p * 71) * 3 * e,
      rot: Math.sin(p * 55) * 0.035 * e,
    };
  },
  // stepped, snapping into place: a machine finding its centre
  BOOTING: (t, e) => {
    const p = Math.min(1, t / 1600);
    const step = Math.floor((t / 1000) * 9) % 3;
    return { x: (step - 1) * 5 * (1 - p) * e, rot: (step - 1) * 0.03 * (1 - p) * e };
  },
  // the visual of tapping a foot — a small, patient, entirely unamused beat
  IMPATIENT: (_t, e, a, c) => ({ y: -Math.abs(Math.sin((c / 1000) * TAU * 0.75)) * 2.2 * e * a }),
  // head dipped, deferring
  SHY: (_t, e) => ({ y: 5 * e, rot: 0.02 * e }),
  // a shiver that never quite settles
  ANGRY: (_t, e, _a, c) => ({ x: Math.sin((c / 1000) * TAU * 7) * 0.9 * e, rot: Math.sin((c / 1000) * TAU * 5) * 0.008 * e }),
  // the head hangs a little lower every few seconds
  OFFLINE: (t, e) => ({ y: Math.min(6, (t / 1000) * 1.6) * e, rot: 0.02 * e }),
  // one slow rock, the tempo of whatever it is humming
  SINGING: (_t, e, a, c) => ({
    rot: Math.sin((c / 1000) * TAU * 0.55) * 0.045 * e * a,
    x: Math.sin((c / 1000) * TAU * 0.55) * 3 * e * a,
  }),
  // small, unsteady, wanting to be somewhere else
  EMBARRASSED: (_t, e, a, c) => ({
    x: Math.sin((c / 1000) * TAU * 2.6) * 3 * e * a,
    rot: Math.sin((c / 1000) * TAU * 1.9) * 0.02 * e * a,
  }),
  // a slouch, and with the sway on it keeps sliding
  BORED: (_t, e, a, c) => ({ y: 3 * e, rot: (0.03 + Math.sin((c / 1000) * TAU * 0.1) * 0.02 * a) * e }),
  // shrinking away from being seen
  MORTIFIED: (_t, e, _a, c) => ({ y: 5 * e, x: -3 * e, rot: -0.03 * e + Math.sin((c / 1000) * TAU * 4) * 0.006 * e }),
  // fast and directionless
  PANICKED: (_t, e, _a, c) => ({
    x: Math.sin((c / 1000) * TAU * 3.1) * 4 * e,
    y: Math.sin((c / 1000) * TAU * 4.3) * 2.5 * e,
  }),
  // one sharp intake, then a slow melt as it lands
  OFFENDED: (t, e) => {
    const p = t / 1000;
    return { y: (-5 * Math.exp(-p * 4) + Math.min(4, p * 1.4)) * e };
  },

  // ---- the expression pass ----
  // the wind-up: head drawing back and up, and it does not come down here — SNEEZING does that
  PRESNEEZE: (t, e) => {
    const p = Math.min(1, t / 1400);
    return { y: -9 * p * e, rot: -0.028 * p * e };
  },
  // the slow arrival: the head lifts as it lands, over the whole transient
  DAWNING: (t, e) => {
    const p = Math.min(1, t / 2000);
    return { y: -5 * p * e, rot: 0.01 * Math.sin(p * 3) * e };
  },
  // a bounce that will not settle
  ECSTATIC: (_t, e, _a, c) => ({
    y: -Math.abs(Math.sin((c / 1000) * TAU * 2.6)) * 6 * e,
    rot: Math.sin((c / 1000) * TAU * 1.3) * 0.03 * e,
  }),
  // dread has one movement and it is holding still badly: a slow sway with a tremor in it
  WORRIED: (_t, e, a, c) => {
    const p = c / 1000;
    return { x: Math.sin(p * 0.42) * 2.4 * e * a + Math.sin(p * 21) * 0.5 * e, rot: -0.012 * e };
  },

  // ---- the reference pass ----
  //
  // Six curves the table next door cannot hold, taken off the same forty-animation reference
  // as the new entries in face/motion-model.ts and under the same rule: degrees and Hz copied
  // literally, translations authored in our px. Each is here rather than in the table for the
  // reason the table's own note gives — a ramp, a decay or a snap is a curve, not six numbers.

  // Rage does not tremble, it *grinds*: the head travels 35 units upward across the first
  // 1.4 s and snaps back, with the face rolling at 1.3 Hz over the top of it. ±3.5 deg, not
  // the reference's ±8: on top of the tipped lids more roll turns the eyes into parallelograms.
  // ANGRY above is the tremor version; this one is the build.
  FURIOUS: (t, e, _a, c) => {
    const build = Math.min(1, t / 1400);
    const p = c / 1000;
    return {
      y: -9 * build * e,
      rot: Math.sin(p * TAU * 1.3) * 0.06 * e,
      x: Math.sin(p * 47) * 1.2 * e,
    };
  },
  // The knock-out keels the head right over: the reference's face layer rolls 0 → 17.9 deg
  // across the clip and never comes back inside it.
  HIT: (t, e) => {
    const p = Math.min(1, t / 1600);
    return { rot: 0.312 * p * e, y: 4 * p * e };
  },
  // Hand to the mouth: one quick recoil that lands slightly back from where it started —
  // the reference's control null jumps 100 units in 0.17 s and then holds high.
  //
  // The recoil ignores the envelope, for the reason STARTLED gives: a 300 ms ramp over a
  // 330 ms decay cancels the impulse outright. Measured before the fix, the whole movement
  // peaked at 2.4 px — a third of a cell, i.e. a still face. The *settle* it decays into
  // keeps the ramp, because that part is a pose.
  SURPRISED: (t, e) => {
    const p = t / 1000;
    return { y: -11 * Math.exp(-p * 3) + 4 * e, rot: -0.02 * e };
  },
  // The top coming off: a hard recoil that settles higher than it started, with a ring in it.
  // The judder the reference plays at 0.06 s steps is the squash beat's, not this one's.
  // Impulse outside the envelope, settle inside it — same split as SURPRISED above.
  MINDBLOWN: (t, e) => {
    const p = t / 1000;
    return {
      y: -14 * Math.exp(-p * 2.2) + 5 * e,
      rot: Math.sin(p * TAU * 4) * 0.05 * Math.exp(-p * 1.5),
    };
  },
  // Freezing solid: a 7.1 Hz shiver that dies out, because the reference's position track
  // stops dead two thirds of the way in and stays stopped. The stillness is the emotion.
  COLD: (t, e) => {
    const p = t / 1000;
    const k = Math.exp(-p * 1.2);
    return { x: Math.sin(p * TAU * 7.1) * 8 * k * e, rot: Math.sin(p * TAU * 5.5) * 0.05 * k * e };
  },
};

/** A table entry as a motion, silent while it is `ambient` and the head-bob setting is off. */
function motionFor(name: string, g: HeadGesture): MotionFn {
  const fn = waveFor(name, g);
  return 'ambient' in g && g.ambient ? (t, e, a, c) => (a ? fn(t, e, a, c) : ZERO) : fn;
}

/**
 * One of the five shapes from face/motion-model.ts, bound to its coefficients.
 *
 * `name` is only needed by `windupKick`, which reads its own duration out of `TRANSIENT`
 * rather than riding the envelope — a sneeze has a shape of its own from start to finish.
 */
function waveFor(name: string, g: HeadGesture): MotionFn {
  switch (g.wave) {
    case 'nod':
    case 'shake': {
      const at = g.wave === 'nod' ? nodAt : shakeAt;
      return (_t, e, _a, c) => {
        const v = at(c / 1000, g.freqHz, ENDLESS);
        const d = v * g.amplitude * e;
        // rot rides the same phase as the displacement, not a second oscillator
        const rot = v * g.rot * e;
        return g.axis === 'y' ? { y: d, rot } : { x: d, rot };
      };
    }
    case 'negAbsSin':
      return (_t, e, _a, c) => {
        const d = -Math.abs(Math.sin((c / 1000) * TAU * g.freqHz)) * g.amplitude * e;
        return g.axis === 'y' ? { y: d } : { x: d };
      };
    case 'hold': {
      const x = 'x' in g ? g.x : 0;
      const y = 'y' in g ? g.y : 0;
      return (_t, e) => ({ x: x * e, y: y * e, rot: g.rot * e });
    }
    case 'windupKick':
      return (t) => {
        const p = Math.min(1, t / (TRANSIENT[name] ?? g.fallbackDurationMs));
        if (p < g.split) {
          return { y: (g.windup.y * p) / g.split, rot: (g.windup.rot * p) / g.split };
        }
        const k = Math.exp(-(p - g.split) * g.kick.decay);
        return { y: g.kick.y * k, rot: g.kick.rot * k };
      };
  }
}

// Plain assignment: for these names the data module is the definition, so a hand-written
// entry of the same name must lose. The opposite — a stale
// literal quietly outranking the table — is the bug this prevents.
for (const name in HEAD_GESTURES) {
  MOTIONS[name] = motionFor(name, HEAD_GESTURES[name as keyof typeof HEAD_GESTURES]);
}

// ---- leaving an emotion ------------------------------------------------------------------

/**
 * The previous emotion keeps playing underneath for `XFADE_MS` after a change, fading out as
 * the new one fades in. Without it every exit is a cut: a sob's heave or a cowering shrink
 * vanished in one frame (measured 7 px and 11 px jumps).
 *
 * Keyed off the arguments, not a frame counter, so a caller with a pinned clock (`?vsheet`)
 * still gets a pure answer once the fade is over.
 */
const XFADE_MS = 420;
let curName = '';
let curStart = NaN;
let prevName = '';
let prevStart = 0;

function track(name: string, startedAt: number): void {
  if (name === curName && startedAt === curStart) return;
  prevName = curName;
  prevStart = curStart;
  curName = name;
  curStart = startedAt;
}

const smooth = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

/** weight of the current emotion, 0..1; 1 when there is nothing to fade from */
function fadeIn(startedAt: number, now: number): number {
  return prevName ? smooth((now - startedAt) / XFADE_MS) : 1;
}

function motionOf(emotion: string, startedAt: number, now: number): HeadOffset {
  const fn = MOTIONS[emotion];
  if (!fn) return ZERO;
  // An age a frame behind the start would feed exp(+large) to the curves above.
  const t = Math.max(0, now - startedAt);
  const c = TRANSIENT[emotion] ? t : now;
  const o = fn(t, envelope(emotion, t), S.headBob ? 1 : 0, c);
  return { x: o.x ?? 0, y: o.y ?? 0, rot: o.rot ?? 0 };
}

/** Offset for the current emotion at `now`, faded in over the one it replaced. */
export function headMotion(asked: string, startedAt: number, now: number): HeadOffset {
  // face/state.ts keeps the name as asked, alias included; the tables are keyed canonically
  const emotion = canonical(asked);
  track(emotion, startedAt);
  const cur = motionOf(emotion, startedAt, now);
  const k = fadeIn(startedAt, now);
  if (k >= 1) return cur;
  const old = motionOf(prevName, prevStart, now);
  return {
    x: old.x + (cur.x - old.x) * k,
    y: old.y + (cur.y - old.y) * k,
    rot: old.rot + (cur.rot - old.rot) * k,
  };
}

// ---- the squash contour -------------------------------------------------------------------

/**
 * A non-uniform scale on the head, `1` meaning no change on that axis.
 *
 * Deliberately **not** `HeadOffset` with a field added: see the note above `HeadBeat` in
 * face/motion-model.ts. Two contours because they compose differently — displacements sum,
 * scales multiply — and because `HeadOffset` belongs to face/gesture.ts, where the type's
 * whole promise is "a movement with no pose in it".
 */
interface HeadScale {
  sx: number;
  sy: number;
}

/** The pivot and the identity, published so face.ts does not have to know the arithmetic. */
export const SQUASH_PIVOT = { x: ANCHORS.headCx, y: SQUASH.pivotY } as const;

const NO_SQUASH: HeadScale = { sx: 1, sy: 1 };

/**
 * Reference percentage → this frame's percentage.
 *
 * Signed, so a swell (`s > 1`) is a squash with the sign flipped rather than a second branch,
 * and clamped, because the gain that lifts the commonest dip over the grid's cell would turn
 * the deepest one into a face being stood on. See `SQUASH` in face/motion-model.ts.
 */
function depth(s: number): number {
  const d = 1 - s;
  if (d === 0) return 0;
  return Math.sign(d)
    * Math.min(SQUASH.maxDepth, Math.max(SQUASH.minDepth, Math.abs(d) * SQUASH.gain));
}

/**
 * This emotion's head scale at `now`, faded in over the one it replaced, times the resting
 * breath when the head-bob setting is off.
 *
 * Takes the clock as an argument and never reads `performance.now()`: `?vsheet` pins it and
 * steps it by hand. The only state is which emotion came before, and its fade is over long
 * before any harness samples.
 *
 * The **hold** takes `envelope()` and the **beat** takes nothing: a hold is a pose and must
 * ramp; a beat is its own envelope (`nodAt` starts and ends at zero), and ramping it as well
 * flattened the first and most legible dip.
 */
export function headSquash(asked: string, startedAt: number, now: number): HeadScale {
  const emotion = canonical(asked);
  track(emotion, startedAt);
  let { sx, sy } = squashOf(emotion, startedAt, now);
  const k = fadeIn(startedAt, now);
  if (k < 1) {
    const old = squashOf(prevName, prevStart, now);
    sx = old.sx + (sx - old.sx) * k;
    sy = old.sy + (sy - old.sy) * k;
  }
  // With the head-bob setting off nothing translates the head, so the breath shows as a slight
  // swell instead; with it on, face.ts already moves the head on the breath and this stays out.
  if (!S.headBob) {
    const asleep = SLEEP.has(emotion);
    const wasAsleep = SLEEP.has(prevName);
    const sk = asleep
      ? (wasAsleep ? 1 : smooth((now - startedAt) / SLEEP_FADE_MS))
      : (wasAsleep ? 1 - smooth((now - startedAt) / SLEEP_FADE_MS) : 0);
    const b = restBreath(now, sk);
    const amp = BREATH_SWELL[0] + (BREATH_SWELL[1] - BREATH_SWELL[0]) * sk;
    sy *= 1 + b * amp;
    sx *= 1 + b * amp * BREATH_SWELL_X;
  }
  return sx === 1 && sy === 1 ? NO_SQUASH : { sx, sy };
}

const SLEEP = new Set(['SLEEPING', 'SNOOZY']);
/** the breath slows and deepens over this long as the face falls asleep, ms */
const SLEEP_FADE_MS = 2500;
/** vertical swell per unit of breath, awake and asleep: ~1 px and ~2.5 px at the eye line */
const BREATH_SWELL: readonly [number, number] = [0.011, 0.024];
/** the swell is mostly upward; a little width keeps it reading as volume, not a stretch */
const BREATH_SWELL_X = 0.35;

function squashOf(emotion: string, startedAt: number, now: number): HeadScale {
  const b: HeadBeat | undefined = HEAD_BEATS[emotion];
  if (!b) return NO_SQUASH;
  const t = Math.max(0, now - startedAt);
  const beat = nodAt(t / 1000, b.hz, b.cycles);
  const held = b.hold === undefined ? 1 : 1 - depth(b.hold) * envelope(emotion, t);
  return {
    sx: (1 - depth(b.sx ?? 1) * beat) * held,
    sy: (1 - depth(b.sy) * beat) * held,
  };
}

/*
 * The grid, reported rather than assumed.
 *
 * A squash moves the eye line by `depth × (pivotY − eyeCy)` px, and at 64 columns anything
 * under `MIN_CELLS` is a flicker rather than a movement — the same floor, and the same class
 * of mistake, as the mood table that shipped four invisible amplitudes in face/gesture.ts.
 *
 * `SQUASH.minDepth` means nothing should ever be under it, so the list this prints is empty
 * today and the line is a count. It prints rather than throwing because the floor is the
 * clamp: a future entry can only fall under it by someone changing `minDepth` or the pivot,
 * and a hard failure on module load is a poor way to be told that a constant moved.
 */
if (import.meta.env.DEV) {
  const lever = SQUASH.pivotY - ANCHORS.eyeCy;
  const under = Object.entries(HEAD_BEATS)
    .map(([name, b]) => [name, (Math.abs(depth(b.sy)) * lever) / CELL_PX] as const)
    .filter(([, cells]) => cells < MIN_CELLS)
    .map(([name, cells]) => `${name} ${cells.toFixed(2)}`);
  console.info(
    `[motion] ${Object.keys(HEAD_BEATS).length} squash beats, `
    + `deepest ${(SQUASH.maxDepth * lever / CELL_PX).toFixed(2)} cells`
    + (under.length ? `; under the ${MIN_CELLS}-cell floor: ${under.join(', ')}` : ''),
  );
}
