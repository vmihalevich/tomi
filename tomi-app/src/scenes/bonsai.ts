import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { caption, font, smooth, label } from './draw';
import { t } from '@/i18n';
import { paintSky } from './sky-art';
import { dayFraction } from './weather-source';
import { sceneExpression } from './face-link';
import { noteSceneMoment, setSceneProgress } from './signals';
import type { Scene } from './registry';

/**
 * A tree that grows while you watch it, and is still growing when you come back.
 *
 * The nine ambient screens were all the same kind of thing: a loop. Stars, rain, fire, snow,
 * fish, matrix, lava, a bouncing logo — every one of them looks identical after four seconds
 * and after four hours, which is fine for a screensaver and is the reason none of them is a
 * reason to open the app. This one has a state that only moves forwards, it is saved, and it
 * is the only scene in the list you can be *further along in* than you were yesterday.
 *
 * The tree is generated once from a stored seed, so it is the same tree every time — a
 * bonsai that reshuffled its branches on reload would not be yours. What grows is how much of
 * it is drawn.
 */

const KEY = 'tomi.bonsai';

/** seconds of watching per level of depth; six levels is a full tree */
const SECS_PER_LEVEL = 75;
const MAX_DEPTH = 6;
/** growth past the last branch level goes into blossom instead */
const MAX_GROWTH = MAX_DEPTH + 3;
const WATER_COOLDOWN = 20_000;

interface Saved {
  seed: number;
  growth: number;
}

const BON = {
  seed: 1,
  growth: 0,
  /** last depth the milestone fired at, so it fires once per level and not once per frame */
  notedDepth: -1,
  wateredAt: -Infinity,
  savedAt: 0,
  /** the falling drops of a watering, pooled */
  drops: Array.from({ length: 14 }, () => ({ x: 0, y: 0, v: 0, life: 0 })),
};

function load(): void {
  let s: Saved | null = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Saved>;
      if (typeof p.seed === 'number' && typeof p.growth === 'number') {
        s = { seed: p.seed, growth: p.growth };
      }
    }
  } catch {
    /* private mode, or a hand-edited value: plant a new one */
  }
  // A new plant starts as a small tree rather than as nothing.
  //
  // At growth 0 the only segment is the trunk, drawn at its fractional length — about two
  // pixels — so a freshly planted bonsai was an empty pot for the first minute, which reads
  // as a broken scene rather than as a seed. One level up from that is still a bare stick in
  // a pot: at 2.2 the first fork is in and the crown has started, which is a plant, and
  // there are still seven levels of growth left to earn.
  if (!s) s = { seed: (Math.random() * 2 ** 31) | 0 || 1, growth: 2.2 };
  BON.seed = s.seed;
  BON.growth = Math.max(0, Math.min(MAX_GROWTH, s.growth));
  BON.notedDepth = Math.floor(BON.growth);
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ seed: BON.seed, growth: BON.growth }));
  } catch {
    /* it still grows for the rest of the session */
  }
}

// ---- the tree --------------------------------------------------------------------------

/** mulberry32: four lines, deterministic, and enough randomness for a plant. */
function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth: number;
  w: number;
  /** sway phase, so no two twigs move together */
  ph: number;
}

/** 190 at the widest (see `build`), rounded up. */
const POOL = 220;
const ROOT_W = 9;
const SEGS: Seg[] = Array.from({ length: POOL }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0, depth: 0, w: 0, ph: 0 }));
let segCount = 0;
/** which seed SEGS currently holds, so the tree is built once and not per frame */
let builtFor = 0;

interface Node {
  x: number;
  y: number;
  ang: number;
  len: number;
  w: number;
  depth: number;
}
/** the build stack, preallocated: generation happens on entry, but never with a new array */
const STACK: Node[] = Array.from({ length: POOL }, () => ({ x: 0, y: 0, ang: 0, len: 0, w: 0, depth: 0 }));

function build(seed: number): void {
  const rnd = rngFrom(seed);
  segCount = 0;
  let sp = 0;
  const push = (x: number, y: number, ang: number, len: number, w: number, depth: number): void => {
    if (sp >= POOL) return;
    const n = STACK[sp++];
    n.x = x;
    n.y = y;
    n.ang = ang;
    n.len = len;
    n.w = w;
    n.depth = depth;
  };

  push(240, 216, -Math.PI / 2, 46, ROOT_W, 0);

  while (sp > 0 && segCount < POOL) {
    // copied out, not read through `n`: the first `push` below writes to the slot `n` was
    // just popped from, so a second read of `n.ang` would be reading the child
    const n = STACK[--sp];
    const { x, y, ang, len, w, depth } = n;
    const x1 = x + Math.cos(ang) * len;
    const y1 = y + Math.sin(ang) * len;

    const s = SEGS[segCount++];
    s.x0 = x;
    s.y0 = y;
    s.x1 = x1;
    s.y1 = y1;
    s.depth = depth;
    s.w = w;
    s.ph = rnd() * 6.283;

    if (depth >= MAX_DEPTH) continue;
    // Two branches, and a third only at the trunk.
    //
    // The count is what keeps the whole tree inside POOL: three-way forks two levels deep
    // would need 283 segments, and the pool would cut the walk off mid-depth-first — some
    // branches complete, others missing entirely, which reads as damage rather than as a
    // small tree. Three at the root only tops out at 190.
    const kids = depth === 0 && rnd() < 0.5 ? 3 : 2;
    for (let k = 0; k < kids; k++) {
      const spread = 0.34 + rnd() * 0.26;
      const off = (k - (kids - 1) / 2) * spread + (rnd() - 0.5) * 0.16;
      push(x1, y1, ang + off, len * (0.7 + rnd() * 0.12), Math.max(1.2, w * 0.66), depth + 1);
    }
  }
  builtFor = seed;
}

// ---- watering --------------------------------------------------------------------------

function water(now: number): boolean {
  if (now - BON.wateredAt < WATER_COOLDOWN) return false;
  BON.wateredAt = now;
  BON.growth = Math.min(MAX_GROWTH, BON.growth + 0.35);
  const rnd = rngFrom((now | 0) || 1);
  for (const d of BON.drops) {
    d.x = 200 + rnd() * 80;
    d.y = -10 - rnd() * 40;
    d.v = 120 + rnd() * 90;
    d.life = 1;
  }
  noteSceneMoment('feed');
  sceneExpression(['up', 'calm'], { holdMs: 2200 });
  save();
  return true;
}

// ---- the scene -------------------------------------------------------------------------

/** Without a location there is no sunrise, so the plain clock stands in — see skyBand. */
function clockFraction(): number {
  const d = new Date();
  return (d.getHours() + d.getMinutes() / 60) / 24;
}

const bonsai: Scene = {
  id: 'bonsai',
  kind: 'screen',
  enter() {
    load();
    if (builtFor !== BON.seed) build(BON.seed);
    BON.savedAt = performance.now();
  },
  exit: save,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (!water(performance.now())) {
      // asking again too soon is answered, not ignored
      sceneExpression(['quiet', 'calm'], { holdMs: 1400 });
    }
  },
  draw({ c, now, dt }) {
    if (builtFor !== BON.seed) build(BON.seed);

    // it grows while it is being looked at, which is the entire loop
    if (BON.growth < MAX_GROWTH) BON.growth = Math.min(MAX_GROWTH, BON.growth + dt / SECS_PER_LEVEL);
    // the one scene whose progress survives the session, so it is the one where the number
    // means the most: a rule can tell a sapling from a tree in bloom
    setSceneProgress(BON.growth / MAX_GROWTH);
    if (now - BON.savedAt > 10_000) {
      BON.savedAt = now;
      save();
    }

    const depth = Math.min(MAX_DEPTH, Math.floor(BON.growth));
    const frac = smooth(BON.growth - Math.floor(BON.growth));

    if (depth > BON.notedDepth) {
      BON.notedDepth = depth;
      if (depth > 0) {
        noteSceneMoment('grew');
        sceneExpression(['up', 'calm'], { holdMs: 2400 });
      }
    }

    paintSky(c, dayFraction() ?? clockFraction(), 480, 270);

    // pot
    c.fillStyle = '#6b3a1f';
    c.beginPath();
    c.moveTo(196, 218);
    c.lineTo(284, 218);
    c.lineTo(272, 254);
    c.lineTo(208, 254);
    c.closePath();
    c.fill();
    c.fillStyle = '#4d2915';
    c.beginPath();
    c.roundRect(190, 210, 100, 12, 4);
    c.fill();

    // the branches, one stroke pass per depth: the width is per level, so batching by level
    // is both the cheapest and the only correct grouping
    c.lineCap = 'round';
    const sway = Math.sin(now / 1700) * 0.5;
    for (let d = 0; d <= depth; d++) {
      // the trunk is never partial: level 0 is the plant existing at all
      const tip = d === depth && depth < MAX_DEPTH && d > 0;
      c.lineWidth = Math.max(1.2, ROOT_W * 0.66 ** d);
      c.strokeStyle = d < 2 ? '#7a4a24' : C(MAIN, 0.55 + Math.min(0.35, d * 0.08));
      c.beginPath();
      for (let i = 0; i < segCount; i++) {
        const s = SEGS[i];
        if (s.depth !== d) continue;
        // the whole crown leans on a slow breeze; the deeper the twig, the more it moves
        const k = tip ? frac : 1;
        const wob = sway * d * 0.7 * Math.sin(now / 1300 + s.ph);
        c.moveTo(s.x0, s.y0);
        c.lineTo(s.x0 + (s.x1 - s.x0) * k + wob, s.y0 + (s.y1 - s.y0) * k);
      }
      c.stroke();
    }

    // leaves at the live tips
    c.fillStyle = C(MAIN, 0.85);
    for (let i = 0; i < segCount; i++) {
      const s = SEGS[i];
      if (s.depth !== depth || depth === 0) continue;
      const wob = sway * depth * 0.7 * Math.sin(now / 1300 + s.ph);
      const lx = s.x0 + (s.x1 - s.x0) * frac + wob;
      const ly = s.y0 + (s.y1 - s.y0) * frac;
      c.beginPath();
      c.ellipse(lx, ly, 4.4 * frac + 1, 2.6 * frac + 0.8, s.ph, 0, 7);
      c.fill();
    }

    // blossom, once the branches are done: growth has to keep meaning something
    const blooms = Math.min(14, Math.floor((BON.growth - MAX_DEPTH) * 5));
    if (blooms > 0) {
      let placed = 0;
      for (let i = 0; i < segCount && placed < blooms; i++) {
        const s = SEGS[i];
        if (s.depth !== MAX_DEPTH) continue;
        placed++;
        const wob = sway * MAX_DEPTH * 0.7 * Math.sin(now / 1300 + s.ph);
        c.fillStyle = placed % 3 === 0 ? GOLD : C(ACC, 0.9);
        c.beginPath();
        c.arc(s.x1 + wob, s.y1, 3.4 + Math.sin(now / 700 + s.ph) * 0.6, 0, 7);
        c.fill();
      }
    }

    // watering drops
    for (const d of BON.drops) {
      if (d.life <= 0) continue;
      d.y += d.v * dt;
      if (d.y > 214) {
        d.life = 0;
        continue;
      }
      c.strokeStyle = 'rgba(160,220,255,.8)';
      c.lineWidth = 2.5;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(d.x, d.y);
      c.lineTo(d.x - 1, d.y + 8);
      c.stroke();
    }

    c.textBaseline = 'middle';
    font(c, 600, 13);
    c.textAlign = 'left';
    c.fillStyle = C(MAIN, 0.55);
    label(c, 
      blooms > 0
        ? t('scBnBloom', { n: blooms })
        : t('scBnGrowth', { n: Math.round((BON.growth / MAX_GROWTH) * 100) }),
      20, 24,
    );

    const cool = WATER_COOLDOWN - (now - BON.wateredAt);
    caption(
      c,
      cool > 0 ? t('scBnWatered', { n: Math.ceil(cool / 1000) }) : t('scBnWater'),
      C(MAIN, cool > 0 ? 0.45 : 0.6),
      262,
      12,
    );
  },
};

export const BONSAI_SCREENS = [bonsai];
