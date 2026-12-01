import { MAIN, ACC } from '@/settings/store';
import { C, GOLD, DROP } from '@/config/themes';
import { drawHeart } from './shapes';
import { getFx } from './state';
import { EYE_DX } from './emotion-data';
import type { FxType } from './types';

interface Particle {
  t: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  s: number;
  life: number;
  age: number;
  rot?: number;
  ch?: string;
  col?: string;
  /** the `font` shorthand for this particle, built once — `s` never changes after spawn */
  font?: string;
  /**
   * Which effect asked for it. Stamped by `spawnFx`, not by the row: a row says what a
   * particle *is* (`tear` is spawned by both `tears` and `sweat`), and the ceiling needs to
   * know which of them is still the face's current opinion.
   */
  fx?: FxType;
}

let parts: Particle[] = [];
let lastSpawn = 0;

/** ms between spawns, per effect; an effect missing here (`sparkle`) spawns nothing */
const FX_IV: Partial<Record<FxType, number>> = {
  hearts: 420,
  tears: 320,
  zzz: 900,
  sweat: 1500,
  dots: 520,
  flake: 420,
  notes: 380,
  code: 430,
  pew: 240,
  quest: 1500,
  steam: 260,
  confetti: 90,
  bubbles: 320,
  zap: 130,
  bits: 200,
  heartbreak: 780,
  coins: 250,
  petals: 430,
  embers: 170,
  // one drop at a time, and a long wait: two drops of drool at once is a different animal
  drool: 2300,
  ping: 950,
  bang: 850,
  // a sneeze is not a stream of droplets, it is a lot of them very fast
  spray: 45,
  excl: 260,
  music: 480,
  germs: 300,
  // one burst of rays at a time; they are large and long-lived, and two overlapping bursts
  // are a solid gold disc rather than light
  rays: 1000,
  panic: 190,
  // fast enough that the two columns overlap into one continuous fall: a waterfall with gaps
  // in it is heavy rain, which is what `tears` already means
  flood: 110,
};

const R = Math.random;

/**
 * Where a particle may live: beside the head, never over the eyes, brows or mouth. Eyes reach
 * `240 ± (EYE_DX + 45)`; this starts a little past that and runs `spread` further out.
 */
const side = (): number => (R() < 0.5 ? -1 : 1);
const beside = (sd: number, spread: number): number => 240 + sd * (EYE_DX + 54 + R() * spread);

/** light and water rather than objects: never scaled, they fade instead (a 200 ms spark just ends) */
const FADES = new Set(['rays', 'ping', 'flood', 'zap']);

/**
 * How an object leaves, by what it is, so the exits are not one template. Unlisted ones shrink
 * where they are. `fall` has no exit of its own: those live until they are off the frame.
 */
const EXIT: Record<string, 'pop' | 'float' | 'fall'> = {
  quest: 'pop', excl: 'pop', bubble: 'pop',
  heart: 'float', zzz: 'float', note: 'float', code: 'float',
  tear: 'fall', coin: 'fall',
};
/** seconds an exit takes, and the share of it a pop spends swelling */
const OUT_S = 0.35;
const POP_S = 0.14;

/** the two halves of a breaking heart — hoisted, because `[-1, 1]` inside the draw allocates */
const HALVES = [-1, 1] as const;

const SPAWN: Partial<Record<FxType, () => Particle>> = {
  // Sizes below are floors for a phone, where the 480 px frame is drawn ~0.75x: a glyph has to
  // be a quarter of an eye's height (~22 px) to read as a glyph rather than a speck.
  hearts: () => {
    const sd = side();
    return { t: 'heart', x: beside(sd, 30), y: 196, vx: sd * (4 + R() * 8), vy: -30 - R() * 16, s: 24 + R() * 6, life: 1.8, age: 0 };
  },
  // from the outer corner of the eye, down the cheek and off — not through the mouth
  tears: () => {
    const sd = side();
    return { t: 'tear', x: 240 + sd * (EYE_DX + 26 + R() * 8), y: 150, vx: sd * (2 + R() * 4), vy: 60, s: 8 + R() * 2, life: 1.6, age: 0 };
  },
  zzz: () => ({ t: 'zzz', x: 364, y: 46, vx: 13, vy: -19, s: 24 + R() * 8, life: 2.2, age: 0 }),
  sweat: () => ({ t: 'tear', x: 240 - EYE_DX - 60, y: 52, vx: -3, vy: 30, s: 9, life: 2, age: 0 }),
  // a rising diagonal of separate beads: spaced closer than their size they merge into a blob
  dots: () => ({ t: 'dot', x: 356, y: 58, vx: 22, vy: -16, s: 5.5, life: 1.4, age: 0 }),
  flake: () => ({ t: 'flake', x: beside(side(), 90), y: 14, vx: (R() - 0.5) * 8, vy: 26 + R() * 18, s: 14 + R() * 6, life: 2.6, age: 0 }),
  notes: () => ({ t: 'note', x: 350 + R() * 26, y: 160, vx: 16 + R() * 14, vy: -26 - R() * 16, s: 24 + R() * 8, life: 1.9, age: 0, ch: R() < 0.5 ? '♪' : '♫' }),
  code: () => ({ t: 'code', x: beside(side(), 40), y: 196, vx: (R() - 0.5) * 10, vy: -22 - R() * 12, s: 15 + R() * 4, life: 1.7, age: 0, ch: ['</>', '{;}', '101', '0x1'][(R() * 4) | 0] }),
  pew: () => ({ t: 'pew', x: 330, y: 132 + (R() - 0.5) * 24, vx: 340, vy: 0, s: 14, life: 0.55, age: 0 }),
  quest: () => ({ t: 'quest', x: 368 + R() * 14, y: 52, vx: 4 + R() * 6, vy: -17, s: 34 + R() * 6, life: 1.4, age: 0 }),
  // clear of the eye's outer edge (eyes run to EYE_DX + 45) and drifting outward, so a puff is
  // never read as a lump on the eye
  steam: () => {
    const sd = side();
    return { t: 'steam', x: 240 + sd * (EYE_DX + 64 + R() * 8), y: 88 + R() * 10, vx: sd * (6 + R() * 10), vy: -46 - R() * 22, s: 7 + R() * 5, life: 0.9, age: 0 };
  },
  confetti: () => ({ t: 'confetti', x: beside(side(), 110), y: -10, vx: (R() - 0.5) * 26, vy: 56 + R() * 60, s: 7 + R() * 4, life: 3.2, age: 0, rot: R() * 6, col: ['#ff4d6b', '#ffd24d', '#45ff70', '#4dd2ff', '#ff4dff'][(R() * 5) | 0] }),
  // rising outlined bubbles, from the mouth. Hollow on purpose: `steam` is the opaque one,
  // and two effects that both mean "something is coming out of the mouth" have to look apart
  // from a corner of the mouth and away sideways, so they never rise across the eyes
  bubbles: () => {
    const sd = side();
    return { t: 'bubble', x: 240 + sd * (46 + R() * 14), y: 192, vx: sd * (30 + R() * 16), vy: -22 - R() * 16, s: 6 + R() * 4, life: 1.4, age: 0 };
  },
  // an electric fork beside the head; `rot` seeds its zigzag as well as aiming it
  zap: () => ({ t: 'zap', x: 240 + (R() < 0.5 ? -1 : 1) * (EYE_DX + 62), y: 66 + R() * 92, vx: 0, vy: 0, s: 24 + R() * 10, life: 0.2, age: 0, rot: R() * 6 }),
  // pixel debris shedding off a face that is coming apart
  // off the sides of the head only: chips falling across the eyes read as dirt on the glass
  bits: () => ({ t: 'bit', x: beside(side(), 46), y: 24 + R() * 140, vx: (R() - 0.5) * 22, vy: 42 + R() * 92, s: 9 + R() * 4, life: 0.9, age: 0 }),
  heartbreak: () => ({ t: 'brk', x: beside(side(), 20), y: 140, vx: (R() - 0.5) * 10, vy: -6, s: 26 + R() * 6, life: 2.2, age: 0 }),
  coins: () => ({ t: 'coin', x: beside(side(), 90), y: -12, vx: (R() - 0.5) * 16, vy: 66 + R() * 46, s: 8 + R() * 4, life: 3, age: 0, rot: R() * 6 }),
  petals: () => ({ t: 'petal', x: beside(side(), 100), y: -10, vx: (R() - 0.5) * 10, vy: 20 + R() * 16, s: 7 + R() * 4, life: 3.4, age: 0, rot: R() * 6 }),
  embers: () => ({ t: 'ember', x: 240 + (R() < 0.5 ? -1 : 1) * (EYE_DX + 62 + R() * 14), y: 150, vx: (R() - 0.5) * 11, vy: -50 - R() * 34, s: 3.5 + R() * 2.5, life: 1.2, age: 0 }),
  drool: () => ({ t: 'drool', x: 240 + (R() < 0.5 ? -1 : 1) * 13, y: 190, vx: 0, vy: 5, s: 5 + R() * 2, life: 2.4, age: 0 }),
  // a machine listening: a signal arc leaving the top of the head. Only the upper arc is
  // drawn — a full ring, however faint, read as a stray outline hovering over the eyes
  ping: () => ({ t: 'ping', x: 240, y: 80, vx: 0, vy: 0, s: 14, life: 1.1, age: 0 }),
  bang: () => ({ t: 'bang', x: beside(side(), 40), y: 60 + R() * 90, vx: 0, vy: 0, s: 15 + R() * 13, life: 0.32, age: 0, rot: R() * 6 }),
  /*
   * A cone leaving the mouth, thrown forward and down.
   *
   * `vy` starts *upward* on some of them because a sneeze goes out before it falls, and a
   * spray that only falls is a dribble. The droplets are 3–8 px and that is a floor rather
   * than a taste: at the default 64 columns one cell is 7.5 logical px, so anything under
   * ~3 px cannot light a cell above the grid's own background and the whole effect
   * disappears — which is exactly what the first pass at 1.8 px did.
   */
  spray: () => ({ t: 'spray', x: 240 + (R() - 0.5) * 26, y: 198, vx: (R() - 0.5) * 210, vy: -26 + R() * 140, s: 3 + R() * 4.6, life: 0.66, age: 0 }),
  // Out to one side of the head, not above it: an exclamation is aimed away from the face.
  // `s` doubles as the count seed — one bar or two, decided at spawn so it cannot flicker.
  excl: () => ({ t: 'excl', x: beside(side(), 30), y: 52 + R() * 36, vx: 0, vy: -22, s: 22 + R() * 12, life: 0.85, age: 0, rot: R() < 0.6 ? 1 : 2 }),
  // notes on a stave, so it reads as music being *made* — `notes` is music being heard
  music: () => ({ t: 'music', x: 350 + R() * 24, y: 166, vx: 15 + R() * 12, vy: -25 - R() * 12, s: 19 + R() * 7, life: 2, age: 0, rot: R() * 6 }),
  germs: () => ({ t: 'germ', x: beside(side(), 50), y: 146 + R() * 58, vx: 0, vy: -17 - R() * 13, s: 8 + R() * 5, life: 2, age: 0, rot: R() * 6 }),
  // one long-lived burst centred behind the head; `s` is the inner radius, and it clears the
  // eyes on purpose (see the draw) — rays over the face read as damage, not as light
  rays: () => ({ t: 'rays', x: 240, y: 140, vx: 0, vy: 0, s: 134, life: 1.5, age: 0, rot: R() * 6 }),
  // the flying tick-marks of panic, at one temple at a time. `side` is drawn once and used
  // three times — position, velocity and which way the marks point have to agree
  panic: () => {
    const sd = side();
    return { t: 'panic', x: 240 + sd * (EYE_DX + 62), y: 70 + R() * 48, vx: sd * 22, vy: -26, s: 18 + R() * 8, life: 0.62, age: 0, rot: sd };
  },
  /*
   * A column of water leaving one eye, alternating sides.
   *
   * `s` is the slab's half-width and 9 is a floor rather than a taste: at 64 columns a cell is
   * 7.5 logical px, so an 18 px column is two and a half cells wide and survives the
   * downsample as a column. The first thing this project ever measured about the grid was a
   * two-pixel exclamation mark that averaged away into nothing — see the note on `excl`.
   *
   * It starts just under the eye and is given no upward velocity at all: a waterfall is not
   * thrown, it falls.
   */
  flood: () => ({ t: 'flood', x: 240 + (R() < 0.5 ? -1 : 1) * EYE_DX, y: 184, vx: 0, vy: 108, s: 9, life: 1.15, age: 0 }),
};

/**
 * How many particles may be alive at once, across every effect.
 *
 * There was no ceiling at all. The population was bounded only by arithmetic — an effect
 * settles at `life / interval`, with the interval rounded up to a whole frame — and that
 * number is wildly uneven across the catalogue, because `FX_IV` was tuned for how each effect
 * *reads* and nobody added the two tables together. The steady states, at 60 Hz:
 *
 *     confetti   90 ms / 3.2 s  -> 32        spray  45 ms / 0.66 s -> 13
 *     flood     110 ms / 1.15 s -> 10        coins 250 ms / 2.4 s  -> 10
 *     petals    430 ms / 3.4 s  ->  8
 *
 * and the other twenty-four under 7. So one effect is a 2.4× outlier and the rest are already
 * modest. 22 leaves twenty-eight of the twenty-nine untouched — `spray`, the densest of them, settles
 * at 13 with nine to spare — and pulls confetti to 22, a little over two thirds of what it was.
 *
 * It thins rather than truncates, which is why the ceiling *refuses* a spawn instead of
 * dropping the oldest particle. Dropping the oldest would shorten every piece's life to
 * `22 × 100 ms` = 2.2 s, and a confetti piece falls 56–116 px/s from y −10: at 2.2 s the slow
 * half would blink out around y 115, halfway down a 270 px frame. Refusing keeps the full
 * 3.2 s fall and only lets a new piece in as an old one leaves, so the effect is the same
 * effect with fewer pieces in it.
 *
 * The other half of the job is the one no per-effect interval could do: `parts` is shared, so
 * an emotion changing mid-confetti used to put the old effect's 32 *plus* the new one's own
 * population on screen together. That is what `dropStale` is for.
 */
const MAX_PARTS = 22;

/**
 * Make room at the ceiling by dropping the oldest leftover from a previous effect.
 *
 * Without it the ceiling would silence a new effect for as long as the old one's tail takes
 * to die — up to 3.2 s of an emotion whose particles are the whole point of it. `parts` is
 * append-only and compacted in order, so index 0 is the oldest.
 */
function dropStale(fx: FxType): boolean {
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].fx !== fx) {
      parts.splice(i, 1);
      return true;
    }
  }
  return false;
}

export function spawnFx(now: number): void {
  const fx = getFx();
  const iv = fx && FX_IV[fx];
  const make = fx && SPAWN[fx];
  if (!fx || !iv || !make || now - lastSpawn < iv) return;
  // `lastSpawn` is deliberately left alone on a refusal, so the next frame tries again and the
  // population sits *at* the ceiling rather than dropping to one spawn per interval below it
  if (parts.length >= MAX_PARTS && !dropStale(fx)) return;
  lastSpawn = now;
  const p: Particle = make();
  p.fx = fx;
  parts.push(p);
}

export function drawParts(c: CanvasRenderingContext2D, dt: number, now: number): void {
  // Age and compact in place. `filter` allocated a fresh array on every frame — including
  // every frame where there are no particles at all — and hid the `age` mutation inside a
  // predicate, which reads as a pure test and is not one.
  let kept = 0;
  const cur = getFx();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    // the last emotion's pieces take their exit now rather than drifting through the next face
    if (p.fx !== cur && p.life - p.age > OUT_S && EXIT[p.t] !== 'fall') p.life = p.age + OUT_S;
    if ((p.age += dt) < p.life && p.y - p.s * 2 < 280) parts[kept++] = p;
  }
  parts.length = kept;

  for (const p of parts) {
    if (p.t === 'tear') p.vy += 150 * dt; // gravity
    // a bead of drool hangs, stretches, then lets go — a constant fall is a tear
    else if (p.t === 'drool') p.vy += 34 * dt;
    else if (p.t === 'coin') p.vy += 60 * dt;
    else if (p.t === 'brk') p.vy += 46 * dt; // the halves are given up on, not thrown
    else if (p.t === 'spray') p.vy += 300 * dt; // droplets, so heavier than a tear
    if (p.t === 'confetti') p.vx = Math.sin(now / 320 + p.y * 0.06) * 24; // flutter
    else if (p.t === 'petal') p.vx = Math.sin(now / 620 + p.y * 0.04) * 15;
    // a mote of something unpleasant does not travel in a straight line
    else if (p.t === 'germ') p.vx = Math.sin(now / 240 + p.y * 0.09) * 11;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const left = Math.max(0, 1 - p.age / p.life);
    const rem = p.life - p.age;
    const exit = EXIT[p.t];
    // floating out: it lets go and rises faster as it shrinks
    if (exit === 'float' && rem < OUT_S) p.y -= 70 * dt;
    /*
     * Objects arrive and leave by size, never by alpha: a heart or a tear at 30 % opacity is a
     * grey smudge on the glass, and that is all a viewer sees of it. Light and water (`FADES`)
     * keep fading. `a` is therefore 1 for everything else bar the last frames of a pop.
     */
    const fades = FADES.has(p.t);
    const grow = Math.min(1, p.age / 0.1);
    // a pop swells and is gone within a few frames: the one exit allowed to use alpha
    const pop = exit === 'pop' && rem < POP_S ? 1 - rem / POP_S : 0;
    const a = fades ? left : 1 - pop;
    let k = fades ? 1 : Math.min(grow, rem / OUT_S);
    if (exit === 'fall') k = grow;
    else if (exit === 'pop') k = pop > 0 ? 1 + 0.35 * pop : grow;
    if (k < 0.03) continue;
    if (k !== 1) {
      c.save();
      c.translate(p.x, p.y);
      c.scale(k, k);
      c.translate(-p.x, -p.y);
    }

    switch (p.t) {
      case 'heart':
        drawHeart(c, p.x, p.y, p.s * (1 + 0.1 * Math.sin(now / 120)), C(ACC, a));
        break;
      case 'tear':
        c.globalAlpha = a;
        c.fillStyle = DROP;
        c.beginPath();
        c.ellipse(p.x, p.y, p.s * 0.62, p.s, 0, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'zzz':
        glyph(c, 'z', p, a, C(MAIN, 1), true);
        break;
      case 'dot':
        c.globalAlpha = a;
        c.fillStyle = C(MAIN, 1);
        c.beginPath();
        c.arc(p.x, p.y, p.s, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'flake':
        // a soft flake, not the ❄ glyph: six points are a star, and nothing on this face is sharp
        c.globalAlpha = a;
        c.fillStyle = DROP;
        c.beginPath();
        c.arc(p.x, p.y, p.s * 0.4, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'note':
        glyph(c, p.ch ?? '♪', p, a, C(ACC, 1), true);
        break;
      case 'code':
        glyph(c, p.ch ?? '', p, a, C(MAIN, 1), true);
        break;
      case 'pew':
        c.globalAlpha = a;
        c.strokeStyle = GOLD;
        c.lineWidth = 3;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(p.x + p.s, p.y);
        c.stroke();
        c.globalAlpha = 1;
        break;
      case 'quest':
        drawQuestion(c, p.x, p.y, p.s, C(ACC, a));
        break;
      case 'steam': {
        // a cartoon puff in the face's own light, swelling as it rises
        const r = p.s * (0.8 + p.age * 0.9);
        c.fillStyle = C(MAIN, 1);
        c.beginPath();
        c.arc(p.x - r * 0.55, p.y + r * 0.2, r * 0.55, 0, 7);
        c.moveTo(p.x + r * 1.1, p.y + r * 0.2);
        c.arc(p.x + r * 0.55, p.y + r * 0.2, r * 0.55, 0, 7);
        c.moveTo(p.x + r * 0.7, p.y - r * 0.2);
        c.arc(p.x, p.y - r * 0.2, r * 0.7, 0, 7);
        c.fill();
        break;
      }
      case 'confetti': {
        c.globalAlpha = a;
        c.fillStyle = p.col ?? '#fff';
        c.save();
        c.translate(p.x, p.y);
        c.rotate((p.rot ?? 0) + p.age * 4);
        c.beginPath();
        c.roundRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.66, p.s * 0.33);
        c.fill();
        c.restore();
        c.globalAlpha = 1;
        break;
      }
      case 'bubble':
        c.globalAlpha = a;
        c.strokeStyle = DROP;
        c.lineWidth = 3.5;
        c.beginPath();
        c.arc(p.x, p.y, p.s * (1 + p.age * 0.5), 0, 7);
        c.stroke();
        c.globalAlpha = 1;
        break;
      case 'zap': {
        // The fork is derived from `rot` rather than re-rolled per frame: a bolt that
        // rewires itself every 16 ms is static noise, and this one has to look like one
        // discharge lasting 200 ms.
        const dir = p.rot ?? 0;
        const out = p.x > 240 ? 1 : -1;
        // full strength for its 200 ms: a white bolt fading through grey reads as a scratch
        c.strokeStyle = GOLD;
        c.lineWidth = 5;
        c.lineJoin = 'round';
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(p.x, p.y);
        for (let i = 1; i <= 4; i++) {
          const f = i / 4;
          c.lineTo(
            p.x + out * p.s * f,
            p.y + ((i & 1 ? 1 : -1) * 0.3 + Math.sin(dir + i * 2.4) * 0.12) * p.s,
          );
        }
        c.stroke();
        c.globalAlpha = 1;
        break;
      }
      case 'bit':
        c.fillStyle = C(MAIN, 1);
        c.beginPath();
        c.roundRect(p.x, p.y, p.s * 1.6, p.s, p.s * 0.35);
        c.fill();
        break;
      case 'brk': {
        // one heart, cut down the middle, the halves drifting apart. Clipped rather than
        // drawn as two bespoke paths, so it is provably the same heart `hearts` spawns
        const sep = 1.5 + p.age * 7;
        for (const side of HALVES) {
          c.save();
          c.beginPath();
          c.rect(p.x + (side < 0 ? -p.s : 0) + side * sep, p.y - p.s, p.s, p.s * 2);
          c.clip();
          drawHeart(c, p.x + side * sep, p.y, p.s, C(ACC, a));
          c.restore();
        }
        break;
      }
      case 'coin': {
        // the width breathes with the spin, which is the whole reason it reads as a disc
        const w = Math.max(1, Math.abs(Math.cos((p.rot ?? 0) + p.age * 7))) * p.s;
        c.globalAlpha = a;
        c.fillStyle = GOLD;
        c.beginPath();
        c.ellipse(p.x, p.y, w, p.s, 0, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      }
      case 'petal':
        c.globalAlpha = a;
        c.fillStyle = C(ACC, 1);
        c.save();
        c.translate(p.x, p.y);
        c.rotate((p.rot ?? 0) + p.age * 1.6);
        c.beginPath();
        c.ellipse(0, 0, p.s, p.s * 0.5, 0, 0, 7);
        c.fill();
        c.restore();
        c.globalAlpha = 1;
        break;
      case 'ember':
        // gold at the base, red as it cools and rises
        c.globalAlpha = a;
        c.fillStyle = p.age < p.life * 0.45 ? GOLD : '#ff6a4d';
        c.beginPath();
        c.arc(p.x, p.y, p.s, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'drool':
        c.globalAlpha = Math.min(1, a * 1.6);
        c.fillStyle = DROP;
        c.beginPath();
        // it stretches while it hangs: taller than wide, and more so the longer it holds on
        c.ellipse(p.x, p.y, p.s * 0.5, p.s * (0.8 + p.age * 0.5), 0, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'ping': {
        // fades in over the first 0.12 s so a fresh arc does not pop on at full strength
        c.globalAlpha = Math.sqrt(a) * Math.min(1, p.age / 0.12);
        c.strokeStyle = C(MAIN, 1);
        c.lineWidth = 5 - 2.5 * (1 - a);
        c.lineCap = 'round';
        c.beginPath();
        c.arc(p.x, p.y, p.s + p.age * 46, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
        c.stroke();
        c.lineCap = 'butt';
        c.globalAlpha = 1;
        break;
      }
      case 'spray':
        c.globalAlpha = a;
        c.fillStyle = DROP;
        c.beginPath();
        // stretched along the direction of travel, which is what turns a dot into a droplet
        c.ellipse(p.x, p.y, p.s * 0.8, p.s * 1.5, Math.atan2(p.vy, p.vx) - Math.PI / 2, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        break;
      case 'excl': {
        /*
         * Drawn, not typed.
         *
         * This was `fillText('!')` and it was invisible: a monospace bang is a two-pixel
         * stem, and two pixels is a quarter of a cell at 64 columns, so it averaged away
         * into the grid's own background. Same measurement `drawMoney` and `drawSquiggle`
         * were built around — a glyph collapses where a thick tapered bar survives.
         *
         * `rot` carries the count (one bar or two), chosen at spawn so it cannot flicker.
         */
        const n = p.rot ?? 1;
        const bw = p.s * 0.3;
        c.globalAlpha = a;
        c.fillStyle = GOLD;
        c.strokeStyle = GOLD;
        c.lineJoin = 'round';
        c.lineWidth = bw * 0.4;
        for (let i = 0; i < n; i++) {
          const ox = p.x + (i - (n - 1) / 2) * p.s * 0.62;
          // tapered stem: wider at the top, which is what makes it a bang and not a domino;
          // stroked with round joins so its corners are soft
          const tw = bw * 0.8;
          c.beginPath();
          c.moveTo(ox - tw / 2, p.y - p.s * 0.45);
          c.lineTo(ox + tw / 2, p.y - p.s * 0.45);
          c.lineTo(ox + tw * 0.3, p.y + p.s * 0.1);
          c.lineTo(ox - tw * 0.3, p.y + p.s * 0.1);
          c.closePath();
          c.fill();
          c.stroke();
          c.beginPath();
          c.arc(ox, p.y + p.s * 0.4, bw * 0.52, 0, 7);
          c.fill();
        }
        c.globalAlpha = 1;
        break;
      }
      case 'music': {
        /*
         * Two beamed notes: filled heads, thick stems, one thick beam.
         *
         * The first version drew a three-line stave at 1.6 px, which is a fifth of a cell —
         * it downsampled to nothing at all. Everything here is either a fill or a stroke
         * wider than 3 px, and the beam is what carries the shape at low resolution: a pair
         * of heads alone reads as two dots, and two dots is already what `dots` means.
         */
        c.save();
        c.translate(p.x, p.y);
        c.rotate(Math.sin((p.rot ?? 0) + p.age * 2) * 0.12);
        c.globalAlpha = a;
        const hr = p.s * 0.3;
        const sx = p.s * 0.5;
        const stem = p.s * 0.95;
        c.fillStyle = C(ACC, 1);
        for (const sgn of HALVES) {
          c.beginPath();
          c.ellipse(sgn * sx, 0, hr, hr * 0.76, -0.32, 0, 7);
          c.fill();
          c.beginPath();
          c.roundRect(sgn * sx + hr * 0.62, -stem, Math.max(3, p.s * 0.13), stem, 1.5);
          c.fill();
        }
        // the beam across the two stems
        c.beginPath();
        c.roundRect(-sx + hr * 0.62, -stem, sx * 2, Math.max(3.4, p.s * 0.17), 1.7);
        c.fill();
        c.restore();
        c.globalAlpha = 1;
        break;
      }
      case 'germ': {
        // a lobed blob rather than a circle: at this size a circle is a dot, and a dot is
        // already what `dots` means. Four lobes is the fewest that still reads as organic
        const r = p.s * (0.7 + 0.3 * a);
        c.globalAlpha = a;
        c.fillStyle = '#9dd06b';
        c.beginPath();
        for (let i = 0; i <= 16; i++) {
          const an = (i / 16) * Math.PI * 2;
          const rr = r * (1 + 0.32 * Math.sin(an * 4 + (p.rot ?? 0) + p.age * 3));
          const px = p.x + Math.cos(an) * rr;
          const py = p.y + Math.sin(an) * rr;
          if (i) c.lineTo(px, py);
          else c.moveTo(px, py);
        }
        c.closePath();
        c.fill();
        c.globalAlpha = 1;
        break;
      }
      case 'rays': {
        /*
         * Light swelling out from behind the head: two soft rings, not spokes — a fan of
         * spokes is a star, and the face has nothing star-like.
         *
         * `p.s` is the inner radius and it is 134 for a reason: the far corner of an eye sits
         * about 126 px from the face's centre, so anything smaller draws across the eyes.
         */
        const r0 = p.s + p.age * 30;
        c.strokeStyle = GOLD;
        c.lineWidth = 6;
        for (let i = 0; i < 2; i++) {
          c.globalAlpha = a * (i ? 0.35 : 0.7);
          c.beginPath();
          c.arc(p.x, p.y, r0 + i * 22, 0, 7);
          c.stroke();
        }
        c.globalAlpha = 1;
        break;
      }
      case 'panic': {
        // two chevrons pointing away from the head, the near one shorter — the shorthand
        // every comic uses for "this one is not coping"
        const d = p.rot ?? 1;
        c.globalAlpha = a;
        c.strokeStyle = C(MAIN, 1);
        c.lineWidth = 5;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        for (let i = 0; i < 2; i++) {
          const ox = p.x + d * i * p.s * 0.52;
          const h = p.s * (0.52 - i * 0.14);
          c.moveTo(ox - d * p.s * 0.26, -h + p.y);
          c.lineTo(ox + d * p.s * 0.26, p.y);
          c.lineTo(ox - d * p.s * 0.26, h + p.y);
        }
        c.stroke();
        c.globalAlpha = 1;
        break;
      }
      case 'flood': {
        /*
         * A rounded slab that lengthens as it falls.
         *
         * Length grows with age rather than being fixed, so consecutive spawns overlap into
         * one unbroken column instead of a dotted line of identical blocks — the head of the
         * fall is short and the tail is long, which is what water does. The alpha holds most
         * of the way and only lets go at the end, because a column that fades from the moment
         * it leaves the eye reads as steam.
         */
        // grows slower than it falls, so its top only ever moves away from the eye
        const len = 30 + p.age * 90;
        c.globalAlpha = Math.min(1, a * 2) * 0.85;
        c.fillStyle = DROP;
        c.beginPath();
        c.roundRect(p.x - p.s, p.y - len, p.s * 2, len, p.s);
        c.fill();
        c.globalAlpha = 1;
        break;
      }
      case 'bang': {
        // a ring of soft dots flying apart: an impact without the spikes of a star
        const r0 = p.s * (0.4 + p.age * 3.4);
        const dr = Math.max(2, p.s * 0.16);
        c.globalAlpha = a;
        c.fillStyle = GOLD;
        c.beginPath();
        for (let i = 0; i < 6; i++) {
          const an = (p.rot ?? 0) + (i * Math.PI) / 3;
          const x = p.x + Math.cos(an) * r0;
          const y = p.y + Math.sin(an) * r0;
          c.moveTo(x + dr, y);
          c.arc(x, y, dr, 0, 7);
        }
        c.fill();
        c.globalAlpha = 1;
        break;
      }
    }
    if (k !== 1) c.restore();
  }
}

/**
 * A question mark drawn as one thick hook and a dot. A font's "?" is a hairline curve that
 * blurs into a squiggle at phone scale, the same failure `excl` is drawn to avoid.
 */
function drawQuestion(c: CanvasRenderingContext2D, x: number, y: number, s: number, col: string): void {
  const r = s * 0.24;
  const cy = y - s * 0.62;
  c.strokeStyle = col;
  c.fillStyle = col;
  c.lineWidth = s * 0.17;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.arc(x, cy, r, Math.PI * 1.05, Math.PI * 2.35);
  c.lineTo(x, y - s * 0.22);
  c.stroke();
  c.beginPath();
  c.arc(x, y + s * 0.02, s * 0.11, 0, 7);
  c.fill();
}

function glyph(
  c: CanvasRenderingContext2D,
  ch: string,
  p: Particle,
  a: number,
  color: string,
  bold: boolean,
): void {
  c.globalAlpha = a;
  c.fillStyle = color;
  // the font shorthand is re-parsed by the canvas on every assignment, and parsing it is one
  // of the dearer 2D state setters — so build the string once per particle, not once a frame
  p.font ??= `${bold ? '900 ' : ''}${p.s | 0}px system-ui, sans-serif`;
  c.font = p.font;
  c.textAlign = 'center';
  c.fillText(ch, p.x, p.y);
  // a font's hairline strokes vanish at phone scale; the outline gives every glyph a body
  c.strokeStyle = color;
  c.lineWidth = p.s * 0.09;
  c.lineJoin = 'round';
  c.strokeText(ch, p.x, p.y);
  c.globalAlpha = 1;
}

export function clearParts(): void {
  parts = [];
}

export const partCount = (): number => parts.length;
