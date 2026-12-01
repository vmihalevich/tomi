import { CELL_PX, MIN_CELLS } from './overlay-model';

/**
 * Head motion as a primitive, rather than as a list of emotions that happen to move.
 *
 * `face/motion.ts` already gives the *head* a per-emotion oscillator, and that is right for
 * an emotion whose whole content is a movement (SNEEZING, STARTLED). It is the wrong shape
 * for "nod twice, calmly, now", which is what the choreography layer actually wants to say:
 * an act is a timeline of instructions, not a mood, and it cannot express one by asking for
 * an emotion — asking for NODDING would overwrite the face's expression, and the whole
 * point of "agree while looking amused" is that the expression stays.
 *
 * So a gesture here is a **transient displacement with no pose at all**. It is read at draw
 * time and added to whatever the springs produced, exactly like an overlay's `FaceBias` and
 * for exactly the same reason: the face keeps one owner (`src/behaviour`), and a gesture
 * must not be able to leak into an expression. Nothing in this module touches a spring.
 *
 * ## What a gesture is made of
 *
 *  - **a kind** — `nod`, `shake` or `tilt`;
 *  - **an amplitude, a speed and a count** — the three numbers a caller usually wants;
 *  - **a mood** — a named bundle of the dozen smaller numbers that make the same nod read as
 *    eager, measured, tense, amused or frightened. That is a table (`MOODS`) rather than a
 *    set of arguments because "agreeing calmly" and "agreeing in a mild panic" differ in
 *    seven quantities at once, and a caller asked to supply seven will supply none.
 *
 * ## The maths, and why motion.ts imports it
 *
 * `nodAt`/`shakeAt` are pure: displacement at a time, given amplitude, frequency and cycle
 * count. `face/motion.ts` drives NODDING, AGREEING, NOPE and NAH through the same two
 * functions, so there is exactly one definition in the project of what a nod looks like. A
 * nod played by an act and a nod played by an emotion are then provably the same movement at
 * different settings, instead of two curves that drifted apart.
 */

export interface HeadOffset {
  x: number;
  y: number;
  rot: number;
}

type GestureKind = 'nod' | 'shake' | 'tilt';

/**
 * The colourings the acts ask for by name.
 *
 * These are the owner's own list of moods for agreement and denial, plus the two the face
 * needed anyway. Each is a multiplier set, so it composes with an explicit `amp`/`speed`
 * instead of overriding them.
 */
type GestureMood =
  /** the default: no colouring at all */
  | 'plain'
  /** big, fast, and it overshoots — "да!! точно!!" */
  | 'eager'
  /** small, slow, deliberate — the measured yes */
  | 'calm'
  /** clipped and quick, with a tremor: the reluctant "да-да…" */
  | 'tense'
  /** rides a laugh — a bounce on top of the beat */
  | 'amused'
  /** draws back while it moves, and cannot quite commit */
  | 'coy'
  /** heavy, late, and it sags on the way out */
  | 'weary'
  /** fast, wide, and it decays hard — the frightened "нет-нет-нет" */
  | 'frantic';

export interface Mood {
  /** amplitude multiplier */
  a: number;
  /** frequency multiplier */
  f: number;
  /** seconds to ramp in; a startle-shaped gesture has almost none */
  rise: number;
  /** seconds to fade out after the last cycle */
  fall: number;
  /** counter-roll, radians per unit of amplitude — a real head rotates as it turns */
  roll: number;
  /** constant lean while the gesture runs, px: negative is back/up */
  lean: number;
  /** high-frequency tremor amplitude, px */
  jit: number;
  /** a bounce at twice the beat, as a fraction of amplitude */
  bounce: number;
}

/*
 * The grid cell and the visibility floor both come from `face/overlay-model.ts`; a second copy
 * here would be a number free to disagree with the overlay layer's.
 *
 * The reasoning that chose them stays in view, because it is the governing fact of this
 * display. A mood authored at 0.52 is 4.7 px against a 7.5 px cell and shipped invisible,
 * taking three acts with it (`nod_rattled`, `no_rattled` and `boil_over`'s INDIGNANT beat) —
 * they read as still faces. The arithmetic was right and the picture was not, which is the
 * whole class of defect here. And the floor is 1.15 cells rather than 1.0 because a dip
 * peaking at exactly one cell spends nearly all of its arc inside that cell and crosses the
 * boundary for a frame or two: it flickers rather than travels. The assertion further down is
 * what stops a mood being authored under the floor again.
 */

/**
 * The mood table.
 *
 * The multipliers below are unchanged except for `tense`, and the reason nothing else had to
 * move is that the fix went into the **base amplitudes** (`KIND`) instead. With a 9 px nod
 * against a 7.5 px cell the whole table had about one cell of dynamic range to divide between
 * eight moods, and four of them (`tense` 0.62, `coy` 0.87, `calm` 0.94, `weary` 1.08 cells)
 * were at or under the quantisation floor. No set of eight multipliers can be eight visible
 * amplitudes inside one cell; the range had to open. See `KIND`.
 *
 * `tense` is the one row that also changed: 0.52 was 4.7 px, and it is the smallest mood by
 * design — "clipped and quick" — so it had to stay the smallest *and* clear the cell, which
 * 0.68 of a 13 px nod does at 1.18 cells. Its character never was its size: `f` 1.75 (second
 * fastest), `jit` (the only tremor besides `frantic`'s) and the shortest `rise`/`fall` in the
 * table are what make it read as rattled, and all three are untouched.
 *
 * Peak displacement per mood, in cells, at the defaults — the numbers a new mood has to be
 * checked against, and the reason the assertion at the foot of this file exists:
 *
 *   mood      nod px / cells    shake px / cells
 *   tense      8.8  1.18         9.5  1.27
 *   coy        9.4  1.25        10.1  1.35
 *   calm      10.1  1.35        10.9  1.46
 *   weary     11.7  1.56        12.6  1.68
 *   plain     13.0  1.73        14.0  1.87
 *   amused    15.0  1.99        16.1  2.15
 *   frantic   17.6  2.34        18.9  2.52
 *   eager     20.2  2.69        21.7  2.89
 *
 * `as const satisfies` rather than annotated: an annotation would widen every entry to
 * `number`, while `satisfies` keeps the literals *and* still fails the build if a row is
 * malformed.
 */
export const MOODS = {
  plain: { a: 1, f: 1, rise: 0.12, fall: 0.22, roll: 0.0022, lean: 0, jit: 0, bounce: 0 },
  eager: { a: 1.55, f: 1.45, rise: 0.06, fall: 0.3, roll: 0.004, lean: -2, jit: 0, bounce: 0.22 },
  calm: { a: 0.78, f: 0.62, rise: 0.26, fall: 0.4, roll: 0.0016, lean: 0, jit: 0, bounce: 0 },
  tense: { a: 0.68, f: 1.75, rise: 0.04, fall: 0.16, roll: 0.0012, lean: 1.5, jit: 0.7, bounce: 0 },
  amused: { a: 1.15, f: 1.2, rise: 0.1, fall: 0.34, roll: 0.0032, lean: -1, jit: 0, bounce: 0.45 },
  coy: { a: 0.72, f: 0.85, rise: 0.2, fall: 0.44, roll: 0.006, lean: 2.5, jit: 0, bounce: 0 },
  weary: { a: 0.9, f: 0.48, rise: 0.34, fall: 0.6, roll: 0.0018, lean: 3, jit: 0, bounce: 0 },
  frantic: { a: 1.35, f: 2.3, rise: 0.03, fall: 0.14, roll: 0.0036, lean: -1.5, jit: 0.5, bounce: 0 },
} as const satisfies Record<GestureMood, Mood>;

/**
 * Per-kind defaults, so `nod()` with no arguments is already the right nod.
 *
 * The nod was 9 px and the shake 10, and both are 13/14 now. That is not taste, it is the
 * cell: a mood multiplies these, the smallest multiplier in the table is 0.68, and 0.68 x 9
 * is 6.1 px against a 7.5 px cell. **The base amplitude has to be large enough that the
 * table's smallest mood still clears the grid**, or the mood table is not a set of eight
 * amplitudes, it is a set of eight numbers four of which round to nothing.
 *
 * 13 px is the smallest base that satisfies that with the ordering intact (0.68 x 13 = 8.8 px
 * = 1.18 cells), which is why it is 13 and not 20. `tilt` is in radians and rotation is not
 * quantised the same way — a 0.09 rad roll moves the outer edge of the head by 8 px on its own
 * — so it is unchanged.
 *
 * The same form as `MOODS`, and one piece of data with it: a mood is a set of multipliers and
 * means nothing without the base it multiplies.
 */
export const KIND = {
  // px down, cycles per second, cycles
  nod: { amp: 13, speed: 1.9, count: 2 },
  shake: { amp: 14, speed: 2.3, count: 2 },
  // a tilt is not an oscillation: one cycle, and `speed` is how long the hold lasts
  tilt: { amp: 0.09, speed: 0.5, count: 1 },
} as const satisfies Record<GestureKind, { amp: number; speed: number; count: number }>;

const TAU = Math.PI * 2;

/**
 * A nod's vertical displacement, px, positive down.
 *
 * `(1 − cos)/2` rather than `sin`, because a nod is a **dip**: it goes down from rest,
 * comes back to rest, and never rises above it. A sine spends half its time throwing the
 * head backwards, which reads as disagreement — that was the first version of this and it
 * was the reason a nod looked like a shrug.
 */
export function nodAt(t: number, freq: number, cycles: number): number {
  const p = t * freq;
  if (p >= cycles) return 0;
  return 0.5 - 0.5 * Math.cos(TAU * p);
}

/**
 * A shake's horizontal displacement, ±1.
 *
 * A sine is right here: a shake is symmetric by nature, and starting at zero means it leaves
 * from wherever the head was rather than snapping to one side first.
 */
export function shakeAt(t: number, freq: number, cycles: number): number {
  const p = t * freq;
  if (p >= cycles) return 0;
  return Math.sin(TAU * p);
}

const smooth = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

// ---- the live gesture ----------------------------------------------------------------

/**
 * Exactly one gesture at a time, and no queue.
 *
 * A queue would be the wrong primitive: two gestures that overlap are one gesture with a
 * different count, and a caller that wants "nod, then shake" is describing a two-step act —
 * which is precisely what the choreography layer is for. A second `play` therefore replaces
 * the first, and it replaces it from the *current* displacement so nothing snaps.
 */
let live = false;
let kind: GestureKind = 'nod';
let mood: Mood = MOODS.plain;
let amp = 0;
let freq = 0;
let cycles = 0;
let dir = 1;
let startedAt = 0;
let endsAt = 0;

/** the one object `offset()` ever returns — the draw path must not allocate */
const OUT: HeadOffset = { x: 0, y: 0, rot: 0 };
const ZERO: HeadOffset = { x: 0, y: 0, rot: 0 };

export interface GestureOpts {
  kind: GestureKind;
  /** peak displacement — px for nod/shake, radians for tilt. Defaults per kind */
  amp?: number;
  /** cycles per second (nod/shake); for a tilt, how long the hold lasts in seconds */
  speed?: number;
  /** how many full cycles before it fades. Fractional is allowed and useful: 1.5 ends turned */
  count?: number;
  /** which way it starts — a shake to the left, a tilt to the right */
  dir?: -1 | 1;
  mood?: GestureMood;
}

/**
 * Start a gesture. Answers with its total duration in ms, so an act can schedule the next
 * beat without duplicating the envelope arithmetic.
 *
 * `now` is optional and defaults to the wall clock; pass it when the caller already has the
 * frame's timestamp, which is every caller inside the loop.
 */
export function playGesture(o: GestureOpts, now: number = performance.now()): number {
  holdCarry(now);
  const k = KIND[o.kind];
  kind = o.kind;
  mood = MOODS[o.mood ?? 'plain'];
  amp = (o.amp ?? k.amp) * mood.a;
  cycles = Math.max(0.25, o.count ?? k.count);
  dir = o.dir ?? 1;
  // a tilt has no beat: `speed` is its hold, so the "frequency" is one cycle over rise +
  // hold + fall and the mood's own `f` must not shorten it into a twitch
  freq = kind === 'tilt' ? 1 / Math.max(0.15, o.speed ?? k.speed) : (o.speed ?? k.speed) * mood.f;
  startedAt = now;
  const body = cycles / freq;
  endsAt = now + (mood.rise + body + mood.fall) * 1000;
  live = true;
  return endsAt - now;
}

/**
 * Interrupting a gesture hands its offset over instead of dropping it: whatever the head was
 * doing fades out over `CARRY_MS` under the new gesture, so a nod cut short by a shake does
 * not jump.
 */
const CARRY_MS = 200;
const carry = { x: 0, y: 0, rot: 0, at: -Infinity };

function holdCarry(now: number): void {
  const o = rawOffset(now);
  const c = carryAt(now);
  carry.x = o.x + c * carry.x;
  carry.y = o.y + c * carry.y;
  carry.rot = o.rot + c * carry.rot;
  carry.at = now;
}

/** how much of the carried offset is left at `now`, 0..1 */
function carryAt(now: number): number {
  const p = (now - carry.at) / CARRY_MS;
  return p >= 1 ? 0 : p <= 0 ? 1 : 1 - smooth(p);
}

/**
 * How present the gesture is right now, 0..1.
 */
function gestureAmount(now: number): number {
  if (!live) return 0;
  const t = (now - startedAt) / 1000;
  if (t < 0) return 0;
  const body = cycles / freq;
  if (t < mood.rise) return smooth(t / mood.rise);
  if (t < mood.rise + body) return 1;
  const f = (t - mood.rise - body) / mood.fall;
  return f >= 1 ? 0 : 1 - smooth(f);
}

/**
 * This frame's head displacement, or ZERO when nothing is playing.
 *
 * Reads the wall clock rather than an accumulated phase on purpose: a gesture is a beat
 * somebody asked for at a moment, and it should end when it was going to end even if the tab
 * stalled for 200 ms. That is the opposite of an overlay's gated phase, which must survive
 * being paused — see the note on `OverlayInst.phase`.
 */
export function gestureOffset(now: number): HeadOffset {
  const o = rawOffset(now);
  const c = carryAt(now);
  if (c <= 0) return o;
  OUT.x = o.x + carry.x * c;
  OUT.y = o.y + carry.y * c;
  OUT.rot = o.rot + carry.rot * c;
  return OUT;
}

function rawOffset(now: number): HeadOffset {
  if (!live) return ZERO;
  if (now >= endsAt) {
    live = false;
    return ZERO;
  }
  const t = Math.max(0, (now - startedAt) / 1000);
  const env = gestureAmount(now);
  const body = cycles / freq;
  // clamped into the body, so the fade holds the *last* value of the oscillation rather than
  // continuing it — a shake that keeps swinging while it fades reads as two gestures
  const tb = t < mood.rise ? 0 : Math.min(t - mood.rise, body);

  let x = 0;
  let y = 0;
  let rot = 0;

  if (kind === 'nod') {
    const v = nodAt(tb, freq, cycles);
    y = amp * v * env;
    // the head pitches as it dips; a nod with no rotation is a lift, not a nod
    rot = -mood.roll * amp * v * env * 0.45;
    if (mood.bounce !== 0) y += amp * mood.bounce * Math.abs(Math.sin(TAU * tb * freq * 2)) * env;
  } else if (kind === 'shake') {
    const v = shakeAt(tb, freq, cycles) * dir;
    x = amp * v * env;
    rot = mood.roll * amp * v * env;
    if (mood.bounce !== 0) y -= amp * mood.bounce * 0.4 * Math.abs(Math.sin(TAU * tb * freq * 2)) * env;
  } else {
    // a tilt is the envelope itself: it arrives, holds, and leaves
    rot = amp * dir * env;
    x = -amp * dir * 34 * env;
  }

  y += mood.lean * env;
  if (mood.jit !== 0) {
    // a tremor rides on top and is deliberately not in phase with the beat
    x += Math.sin(t * 47) * mood.jit * env;
    y += Math.sin(t * 61) * mood.jit * 0.7 * env;
  }

  OUT.x = x;
  OUT.y = y;
  OUT.rot = rot;
  return OUT;
}

/*
 * The grid floor, checked rather than trusted.
 *
 * `tense` shipped at 0.62 of a cell and three acts read as still faces for it. The arithmetic
 * in the table looked fine on the page, which is exactly why this is an assertion and not a
 * comment: the next mood added here will be authored the same way, by picking a multiplier
 * that looks small, and the only thing that can catch it before a visual pass is the cell.
 */
if (import.meta.env.DEV) {
  const under = (Object.keys(MOODS) as GestureMood[])
    .flatMap((m) => (['nod', 'shake'] as const).map((k) => {
      const cells = (KIND[k].amp * MOODS[m].a) / CELL_PX;
      return cells < MIN_CELLS ? `${m}/${k} ${cells.toFixed(2)} cells` : '';
    }))
    .filter(Boolean);
  if (under.length) {
    throw new Error(
      `face/gesture.ts: a gesture below ${MIN_CELLS} grid cells is invisible at 64 columns — `
      + under.join(', '),
    );
  }
}
