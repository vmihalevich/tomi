import type { Spring } from '@/core/spring';
import { SPRING } from '@/core/spring-model';
import { canonical } from './emotion-families';
import { MOUTH_STYLE } from './model';

// a driven mouth rests on the house line weight (model.ts MOUTH_STYLE), never a hairline under it
const LINE = MOUTH_STYLE.line;

/**
 * Per-emotion procedural drives: the emotions whose life is in movement rather than in a pose.
 *
 * A spring settles once and stays there, so anything that has to keep moving — a gaze
 * sweeping a page, a mouth panting, a stare that trembles — cannot be expressed as a target.
 * `motion.ts` already does this for the *head*; this does it for the deliberate gaze and the
 * mouth, and it is a table for the same reason motion.ts is one: the alternative is a
 * lengthening chain of `else if (emo === ...)` inside the render loop, which is where five of
 * these lived before.
 *
 * ## The one-writer rule
 *
 * `core/loop.ts` still drives the gaze of PARTY, VIBING, CODING and EYEROLL, and
 * the mouth of EATING, COUGHING and SINGING (plus the speaking mouth, which is not an
 * emotion at all). Those names are listed in `LOOP_OWNED` below and this table must not
 * contain them: two writers to one spring target is exactly the failure the priority chain
 * exists to prevent, and the fact that it would be a *mechanical* variable rather than the
 * emotion itself does not make it better. The check is asserted in development, not left to
 * a reviewer's memory.
 *
 * The drives here run from `stepFace`, which the loop calls after its own block, so an
 * accidental overlap would silently resolve in this module's favour — worth being loud about.
 */

interface GazeSprings {
  gbx: Spring;
  gby: Spring;
}

/**
 * `t` is seconds since the emotion was entered, `a` seconds on the absolute clock. Ramps read
 * `t`; endless oscillations read `a`, so re-entering the same mood continues the loop rather
 * than restarting it.
 */
/** `rest` is the mouth pose the emotion set, for drives that move around it rather than replace it */
type DriveFn = (
  t: number, g: GazeSprings, m: Record<string, Spring>, a: number, rest: Readonly<Record<string, number>>,
) => void;

/** Names whose gaze or mouth `core/loop.ts` already drives — see the note above. */
const LOOP_OWNED = [
  'PARTY', 'VIBING', 'CODING', 'EYEROLL', 'EATING', 'COUGHING', 'SINGING',
];

const TAU = Math.PI * 2;

const smooth = (x: number): number => {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c * c * (3 - 2 * c);
};

/**
 * Aim a spring so its position, not its target, follows `f` (with derivatives `f1`, `f2`): the
 * spring's own equation solved for the target. A plain target faster than the spring's ~2.7 Hz
 * comes out at a third of its size.
 */
function track(sp: Spring, f: number, f1: number, f2: number): void {
  const [lo, hi] = SPRING.rateClamp;
  const w = SPRING.omega * Math.min(hi, Math.max(lo, sp.rate));
  sp.t = f + (2 * sp.zeta * f1) / w + f2 / (w * w);
}

/**
 * Amplitudes stay inside the ±11 / ±6 the renderer maps the gaze into; anything larger is
 * not a look, it is the eye leaving the socket.
 */
const DRIVES: Record<string, DriveFn> = {
  // up and to one side, then a slow settle back as the memory arrives
  THINKING: (t, g) => {
    const e = Math.min(1, t / 1.1);
    g.gbx.t = -7 * e + Math.sin(t * 1.3) * 1.6;
    g.gby.t = -9 * e;
  },
  // attention leaves, comes back guiltily, leaves again
  DISTRACTED: (_t, g, _m, a) => {
    const p = (a * 0.32) % 1;
    g.gbx.t = p < 0.62 ? 10 * Math.sin(Math.PI * (p / 0.62)) : 0;
    g.gby.t = p < 0.62 ? -2 : 0;
  },
  // stepped, blank, machine-patient
  BUFFERING: (_t, g, _m, a) => {
    // -1 0 1 0: a ping-pong, so the cycle boundary is one step like every other
    const i = Math.floor((a * 1.5) % 4);
    g.gbx.t = (i === 3 ? 0 : i - 1) * 2.4;
    g.gby.t = 1;
  },
  // a sweep with a return flyback, like a scanning beam
  SCANNING: (_t, g, _m, a) => {
    const p = (a * 0.7) % 1;
    g.gbx.t = p < 0.82 ? -9 + (p / 0.82) * 18 : 9 - ((p - 0.82) / 0.18) * 18;
    g.gby.t = 0;
  },

  // ---- social: impatience and the slump ----
  // the visual equivalent of tapping a finger: a flick to the side on a steady beat
  IMPATIENT: (_t, g, _m, a) => {
    const p = (a * 0.75) % 1;
    g.gbx.t = p < 0.22 ? -9 : p < 0.34 ? -4 : 0;
    g.gby.t = p < 0.22 ? -3 : 0;
  },
  BORED: (_t, g, _m, a) => {
    g.gbx.t = Math.sin(a * 0.17) * 5;
    g.gby.t = 3 + Math.sin(a * 0.11) * 1.5;
  },
  TIRED: (t, g, _m, a) => {
    g.gby.t = 3 + Math.min(3, t * 0.5);
    g.gbx.t = Math.sin(a * 0.13) * 3;
  },

  // ---- arousal: darting, trembling, buzzing ----
  // three incommensurate frequencies read as "unpredictable" where one reads as "a wobble"
  PANICKED: (_t, g, _m, a) => {
    g.gbx.t = Math.sin(a * 7.3) * 6 + Math.sin(a * 11.9) * 3;
    g.gby.t = Math.sin(a * 9.1) * 3 - 1;
  },
  ZAPPED: (t, g) => {
    g.gbx.t = Math.sin(t * 34) * 4;
    g.gby.t = Math.sin(t * 41) * 3;
  },

  // ---- unwell: the world moving when it should not ----
  DIZZY: (_t, g, _m, a) => {
    // a slow lissajous: the horizon will not stay put
    g.gbx.t = Math.sin(a * 0.8) * 8;
    g.gby.t = Math.sin(a * 0.53 + 1.1) * 4.5;
  },
  NAUSEOUS: (_t, g, _m, a) => {
    g.gby.t = 4 + Math.sin(a * 0.7) * 2.5;
    g.gbx.t = Math.sin(a * 0.45) * 4;
  },
  OFFLINE: (t, g, _m, a) => {
    // the gaze sinks, catches itself, sinks further
    const sag = Math.min(5, t * 1.2);
    g.gby.t = sag + Math.sin(a * 0.9) * 1.4;
    g.gbx.t = Math.sin(a * 0.3) * 2;
  },

  // ---- the mouth ----
  // "ha-ha": the grin opens on every other beat of the head bounce (face/motion-model.ts,
  // 2.4 Hz negAbsSin on the same clock), widest as the head tips up
  LAUGHING: (_t, _g, m, a, rest) => {
    // never down to 18, where `mouth.ts` would trade the grin for a stroked line
    const lo = rest.mOpen >= 18 ? Math.max(19, rest.mOpen - 3) : rest.mOpen - 4;
    const A = 6;
    const w = TAU * 2.4;
    const s = Math.sin(a * w);
    const c = Math.cos(a * w);
    track(m.mOpen, lo + A + A * s, A * w * c, -A * w * w * s);
    // the grin widens as it opens, or the peak of each "ha" reads as a tongue
    const B = A * 1.4;
    track(m.mW, rest.mW + B * s, B * w * c, -B * w * w * s);
  },
  // "hee-hee": the shut smile deepens on each 3 Hz head bob instead of opening
  GIGGLING: (_t, _g, m, a, rest) => {
    const w = TAU * 3;
    const s = Math.sin(a * w);
    const c = Math.cos(a * w);
    track(m.mCurve, rest.mCurve + 2.5 + 2.5 * s, 2.5 * w * c, -2.5 * w * w * s);
    track(m.mW, rest.mW - 2 + 2 * s, 2 * w * c, -2 * w * w * s);
  },
  HUNGRY: (_t, _g, m, a) => {
    m.mOpen.t = LINE + 1.5 + 1.5 * Math.sin(a * TAU * 0.5);
  },
  // one wide yaw and a long slow close, over the transient
  STRETCHING: (t, _g, m) => {
    const p = Math.min(1, t / 2.4);
    m.mOpen.t = LINE + 16 * Math.sin(Math.PI * Math.min(1, p * 1.25));
  },
  // the yawn: the mouth stretches far past the face, holds, then shuts before the
  // transient hands the face back (YAWNING lasts 2.6 s, see TRANSIENT in face/emotions.ts)
  YAWNING: (t, _g, m, _a, rest) => {
    const open = smooth(t / 0.8);
    const shut = smooth((t - 1.7) / 0.7);
    const k = open * (1 - shut);
    // a soft oval, under twice as wide as it is deep: wider, the ends of the opening flatten
    // into the tips of a lens
    m.mOpen.t = LINE + 48 * k;
    m.mW.t = 30 + 84 * k;
    // the jaw drops as it opens, so the top lip stays clear of the eyes
    m.mY.t = rest.mY + 14 * k;
  },
  HICCUP: (t, _g, m) => {
    // two sharp jolts and done
    const j = Math.exp(-((t - 0.15) ** 2) / 0.004) + Math.exp(-((t - 0.62) ** 2) / 0.004);
    m.mOpen.t = LINE + 12 * Math.min(1, j);
  },
  BOOTING: (t, g) => {
    // stepped, then it finds you
    const p = Math.min(1, t / 1.6);
    g.gbx.t = (1 - p) * (Math.floor((t * 9) % 3) - 1) * 7;
    g.gby.t = (1 - p) * -4;
  },

  /**
   * The penny dropping slowly. The springs are already easing in at `snap` 0.45; this makes
   * the *mouth* keep opening after the eyes have arrived, which is the order the real thing
   * happens in and the reason it reads as understanding rather than as surprise.
   */
  DAWNING: (t, _g, m) => {
    const p = Math.min(1, t / 1.9);
    m.mOpen.t = LINE + 10 * p;
    m.mRound.t = 0.6 * p;
  },
  /** the pre-sneeze gasp: the mouth opens further and further and then it is SNEEZING's problem */
  PRESNEEZE: (t, _g, m) => {
    const p = Math.min(1, t / 1.3);
    m.mOpen.t = 12 + 16 * p;
  },
};

if (import.meta.env.DEV) {
  const clash = LOOP_OWNED.filter((n) => n in DRIVES);
  if (clash.length) {
    throw new Error(`face/drive.ts: core/loop.ts already drives ${clash.join(', ')}`);
  }
}

const hasDrive = (emotion: string): boolean => canonical(emotion) in DRIVES;

/** the drives above that move the mouth; every other one moves only the gaze */
const MOUTH_DRIVES = new Set(['LAUGHING', 'GIGGLING', 'HUNGRY', 'STRETCHING', 'YAWNING', 'HICCUP', 'DAWNING', 'PRESNEEZE']);
export const drivesMouth = (emotion: string): boolean => MOUTH_DRIVES.has(canonical(emotion));
export const drivesGaze = (emotion: string): boolean => hasDrive(emotion) && !drivesMouth(emotion);

/** Apply this frame's drive, if the current emotion has one. `tMs` is its age, `nowMs` the clock. */
export function stepDrive(
  asked: string,
  tMs: number,
  nowMs: number,
  gaze: GazeSprings,
  mouth: Record<string, Spring>,
  rest: Readonly<Record<string, number>>,
): void {
  // face/state.ts keeps the name as asked, alias included; the table is keyed canonically
  DRIVES[canonical(asked)]?.(tMs / 1000, gaze, mouth, nowMs / 1000, rest);
}
