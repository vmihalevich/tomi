/**
 * Where the eyes go and for how long, as decisions over a clock and a random source passed in.
 * No DOM, so `scripts/check-alive.mjs` can watch minutes of it in a moment.
 *
 * Eyes rest on something, then jump to something else; between the jumps they only tremble.
 * What they rest on depends on the situation:
 *
 *   listen   the person writes: the eyes read along the input and come up to the person
 *   attend   the person speaks aloud: on the person, with rare short breaks
 *   wait     the model is asked: still, because the waiting beats aim the eyes themselves
 *   talk     on the person, away while a longer thought is being put together, back for the end
 *   after    just finished: on the person, longer after a question
 *   feel     an emotion holds the face: small moves around its own aim
 *   idle     alone: from place to place in the room, always back to the person
 */

type Rand = () => number;
export type GazeMode = 'listen' | 'attend' | 'wait' | 'talk' | 'after' | 'feel' | 'idle';
export type GazeCue = 'aside' | 'person' | 'clause';
interface Point { x: number; y: number }

export const LOOK = {
  /** face px; the eyes reach no further than this */
  xMax: 11,
  yMax: 6,
  /** a big jump lands a little short and is corrected this much later, as real eyes do */
  bigPx: 9,
  undershoot: 0.86,
  correctMs: [110, 210] as const,
  /** a reply at least this long is thought up: it opens with a look away */
  thoughtChars: 60,
  openAside: 0.7,
  clauseAside: 0.3,
  asideMs: [380, 850] as const,
  afterMs: 2600,
  afterAskMs: 8000,
  /** share of an emotion's own aim that eye contact takes back */
  contact: 0.7,
} as const;

/** Things in the room, always in the same direction, so a glance at the window is a glance at the window. */
const PLACES = {
  person: { x: 0, y: 0, w: 3, dwell: [1800, 4200] },
  window: { x: -9.5, y: -2.6, w: 1, dwell: [1800, 5200] },
  input: { x: 1.5, y: 4.6, w: 1, dwell: [900, 2200] },
  shelf: { x: 8.5, y: -4, w: 0.8, dwell: [900, 2600] },
  door: { x: 10, y: 1.2, w: 0.6, dwell: [700, 1800] },
  floor: { x: -5.5, y: 5, w: 0.6, dwell: [1200, 3000] },
} as const satisfies Record<string, Point & { w: number; dwell: readonly [number, number] }>;
export type Place = keyof typeof PLACES;
const PLACE_IDS = Object.keys(PLACES) as Place[];

export interface GazeCtx {
  mode: GazeMode;
  /** the emotion's own aim, already added to whatever this module returns */
  bias: Point;
  /** a face whose content is looking away (shy, guilty) keeps doing so */
  averted: boolean;
  /** which way the input lies from the face */
  inputX: number;
  /** left alone for long: looks further and rests longer */
  alone: boolean;
  /** rain or snow outside: the window is worth watching */
  weather: boolean;
}

export interface GazeState {
  mode: GazeMode | '';
  since: number;
  target: Point;
  until: number;
  /** a pending correction of a big jump */
  fix: { at: number; to: Point } | null;
  /** fixations left at the current spot */
  stay: number;
  place: Place;
  before: Place;
  away: boolean;
  side: 1 | -1;
}

export const createGaze = (): GazeState => ({
  mode: '', since: 0, target: { x: 0, y: 0 }, until: 0, fix: null, stay: 0, place: 'person', before: 'person', away: false, side: 1,
});

const between = (r: Rand, [lo, hi]: readonly [number, number]): number => lo + r() * (hi - lo);
const clamp = (v: number, lim: number): number => Math.max(-lim, Math.min(lim, v));
const near = (r: Rand, p: Point, dx: number, dy: number): Point => ({ x: p.x + (r() * 2 - 1) * dx, y: p.y + (r() * 2 - 1) * dy });

function jump(s: GazeState, to: Point, now: number, r: Rand): void {
  const t = { x: clamp(to.x, LOOK.xMax), y: clamp(to.y, LOOK.yMax) };
  const from = s.target;
  if (Math.hypot(t.x - from.x, t.y - from.y) > LOOK.bigPx) {
    s.target = { x: from.x + (t.x - from.x) * LOOK.undershoot, y: from.y + (t.y - from.y) * LOOK.undershoot };
    s.fix = { at: now + between(r, LOOK.correctMs), to: t };
  } else {
    s.target = t;
    s.fix = null;
  }
}

/** What brings the eyes back to the person from wherever the emotion aims them. */
export const contact = (c: GazeCtx): Point =>
  c.averted ? { x: 0, y: 0 } : { x: -c.bias.x * LOOK.contact, y: -c.bias.y * LOOK.contact };

function aside(s: GazeState, now: number, r: Rand): void {
  if (r() < 0.3) s.side = s.side === 1 ? -1 : 1;
  jump(s, { x: s.side * (6 + r() * 3), y: r() < 0.7 ? -2 - r() * 2.5 : 2 + r() * 2 }, now, r);
  s.away = true;
  s.until = now + between(r, LOOK.asideMs);
}

function meet(s: GazeState, now: number, r: Rand, dwell: readonly [number, number]): void {
  jump(s, near(r, { x: 0, y: 0 }, 0.9, 0.6), now, r);
  s.away = false;
  s.until = now + between(r, dwell);
}

function nextPlace(s: GazeState, c: GazeCtx, r: Rand): Place {
  // from anywhere else the person is the likely next stop
  const weight = (p: Place): number =>
    p === s.place ? 0
      : p === 'person' ? (s.before === 'person' ? 2 : 5)
        : PLACES[p].w * (p === s.before ? 0.3 : 1) * (p === 'window' && c.weather ? 3 : 1) * (p === 'input' && c.alone ? 0.4 : 1);
  let x = r() * PLACE_IDS.reduce((n, p) => n + weight(p), 0);
  for (const p of PLACE_IDS) if ((x -= weight(p)) < 0) return p;
  return 'person';
}

function idle(s: GazeState, c: GazeCtx, now: number, r: Rand): void {
  if (s.stay > 0) {
    s.stay--;
  } else {
    const to = nextPlace(s, c, r);
    s.before = s.place;
    s.place = to;
    s.stay = Math.floor(r() * 3);
  }
  const p = PLACES[s.place];
  jump(s, near(r, { x: p.x * (c.alone ? 1 : 0.85), y: p.y }, 1.3, 0.8), now, r);
  s.until = now + (between(r, p.dwell) / (s.stay ? 1.6 : 1)) * (c.alone ? 1.4 : 1);
}

function enter(s: GazeState, c: GazeCtx, now: number, r: Rand): void {
  s.since = now;
  s.fix = null;
  s.stay = 0;
  s.away = false;
  switch (c.mode) {
    case 'wait':
      jump(s, { x: 0, y: 0 }, now, r);
      s.until = Infinity;
      return;
    case 'listen':
      // first up at the person: noticed; the reading starts after
      meet(s, now, r, [350, 700]);
      return;
    case 'idle':
      s.place = 'person';
      meet(s, now, r, PLACES.person.dwell);
      return;
    case 'feel':
      jump(s, near(r, { x: 0, y: 0 }, 1.5, 1), now, r);
      s.until = now + 1500 + r() * 2500;
      return;
    default:
      meet(s, now, r, [1200, 2600]);
  }
}

const TOGETHER: ReadonlySet<GazeMode> = new Set(['listen', 'attend', 'talk', 'after']);

/** One look: the offset to add to the emotion's own aim, which may itself be moving. */
export function stepGaze(s: GazeState, c: GazeCtx, now: number, r: Rand): Point {
  const t = step(s, c, now, r);
  if (!TOGETHER.has(c.mode)) return t;
  const k = contact(c);
  return { x: clamp(t.x + k.x, LOOK.xMax), y: clamp(t.y + k.y, LOOK.yMax) };
}

function step(s: GazeState, c: GazeCtx, now: number, r: Rand): Point {
  if (c.mode !== s.mode) {
    s.mode = c.mode;
    enter(s, c, now, r);
    return s.target;
  }
  if (s.fix && now >= s.fix.at) {
    s.target = s.fix.to;
    s.fix = null;
  }
  if (now < s.until) return s.target;
  switch (c.mode) {
    case 'listen':
      if (s.away) meet(s, now, r, [450, 1000]);
      else {
        // reading: a run along the line, then back up
        s.away = true;
        jump(s, near(r, { x: c.inputX, y: 5 }, 2.5, 0.4), now, r);
        s.until = now + 900 + r() * 1600;
      }
      break;
    case 'attend':
      if (!s.away && r() < 0.2) aside(s, now, r);
      else meet(s, now, r, [1600, 3600]);
      break;
    case 'talk':
    case 'after':
      meet(s, now, r, [1200, 2800]);
      break;
    case 'feel':
      jump(s, near(r, { x: 0, y: 0 }, 3, 1.6), now, r);
      s.until = now + 1800 + r() * 3000;
      break;
    case 'idle':
      idle(s, c, now, r);
      break;
    case 'wait':
      break;
  }
  return s.target;
}

/** Something in what is being said moves the eyes: a pause for a word, a clause, the end. */
export function cueGaze(s: GazeState, cue: GazeCue, now: number, r: Rand): void {
  if (cue === 'person') meet(s, now, r, [1200, 2600]);
  else if (cue === 'aside' || (!s.away && r() < LOOK.clauseAside)) aside(s, now, r);
}
