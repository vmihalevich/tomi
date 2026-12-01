import { MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import { bar, caption, ease, font, rnd, rndInt, smooth, label } from './draw';
import { t, type TKey } from '@/i18n';
import { sceneFace, sceneExpression, sceneChoreo } from './face-link';
import { noteSceneDone, setSceneProgress } from './signals';
import type { Scene } from './registry';

/**
 * Tomi drawing something.
 *
 * The first of the three activities the owner named — drawing, listening to music, thinking
 * about something — and the reason none of them existed yet is that the scene list had
 * thirty things to *look at* and nothing Tomi was visibly *doing*. Every other scene is an
 * instrument the person operates; this one is Tomi's, and the person is the audience.
 *
 * How it works, and why not with a particle system: the picture is a short list of strokes,
 * and the drawing is the pen walking along them at a hand's speed. So the scene has a real
 * beginning, a middle you can watch, and an end — which is exactly what the idle layer needs
 * out of an activity, because "it finished" and "you closed it" have to be different events.
 *
 * Everything is generated from a seed, so a session's drawings differ but a drawing is
 * coherent: the subject decides the strokes, and the wobble on the pen comes off the same
 * generator, which is what keeps a straight line from looking like it was drawn by a machine
 * that can draw a straight line.
 *
 * Costs: no model call, no network, no audio, no per-frame allocation. The stroke pool is
 * fixed and rewritten in place on every new subject.
 */

// ---- the pen and paper -----------------------------------------------------------------

/**
 * Paper, in content coordinates.
 *
 * Wider than the first pass: at 296 the sheet sat in the middle of ninety pixels of dead
 * margin on either side, which made the subject of the scene look like a thumbnail of
 * itself. The builders draw around x 240 and stay inside ±150, so the sheet can take the
 * width without any of them being reframed.
 */
const PX = 58;
const PY = 28;
const PW = 364;
const PH = 196;

/** how far the pen travels per second, in paper units */
const PEN_SPEED = 118;
/** the pause between finishing one stroke and starting the next */
const LIFT_MS = 190;

interface Stroke {
  /** point count actually used in `xs`/`ys` */
  n: number;
  xs: Float32Array;
  ys: Float32Array;
  /** 0 outline · 1 detail · 2 accent — decides the ink and the width */
  ink: number;
  closed: boolean;
  /** cached total length, so the walk does not re-measure every frame */
  len: number;
}

const MAX_STROKES = 26;
const MAX_PTS = 46;
const STROKES: Stroke[] = Array.from({ length: MAX_STROKES }, () => ({
  n: 0,
  xs: new Float32Array(MAX_PTS),
  ys: new Float32Array(MAX_PTS),
  ink: 0,
  closed: false,
  len: 0,
}));

const SK = {
  count: 0,
  /** which stroke the pen is on; equal to `count` once the picture is finished */
  at: 0,
  /** 0..1 along the current stroke */
  t: 0,
  liftUntil: 0,
  subject: 0,
  seed: 1,
  /** total ink length of the picture, for the progress bar */
  total: 0,
  drawn: 0,
  /** set once, when the last stroke lands */
  finishedAt: 0,
  /** the little flourishes: a look up at the paper, a step back to admire it */
  nextGlance: 0,
  glanced: 0,
  /** pen position on screen, eased so the nib does not teleport between strokes */
  px: PX + PW / 2,
  py: PY + PH / 2,
};

// ---- the subjects ----------------------------------------------------------------------

/**
 * What Tomi draws.
 *
 * Six subjects, written as builders rather than as coordinate dumps so each one can be a
 * *different* house every time without being a different kind of thing. The alternative —
 * one fixed vector per subject — is a scene that is genuinely finished the second time you
 * see it.
 *
 * Builders run once, on entry. They may allocate nothing: `push` writes into the pool.
 */
type Rnd = () => number;

let bn = 0;
let bInk = 0;
let bClosed = false;

/** Begin a stroke. */
function s0(ink: number, closed = false): void {
  bn = 0;
  bInk = ink;
  bClosed = closed;
}

/** Add a point. Silently ignored once the pool is full — a subject that overruns it loses
 *  its last detail rather than throwing out of a draw path. */
function p(x: number, y: number): void {
  if (bn >= MAX_PTS || SK.count >= MAX_STROKES) return;
  const st = STROKES[SK.count];
  st.xs[bn] = x;
  st.ys[bn] = y;
  bn++;
}

/** Add an arc as points, so the whole picture is one kind of geometry to walk along. */
function arc(cx: number, cy: number, r: number, a0: number, a1: number, steps = 14): void {
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    p(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
}

/** Close the stroke off and take the next slot. */
function s1(): void {
  if (SK.count >= MAX_STROKES || bn < 2) {
    bn = 0;
    return;
  }
  const st = STROKES[SK.count];
  st.n = bn;
  st.ink = bInk;
  st.closed = bClosed;
  let len = 0;
  for (let i = 1; i < bn; i++) {
    len += Math.hypot(st.xs[i] - st.xs[i - 1], st.ys[i] - st.ys[i - 1]);
  }
  if (bClosed) len += Math.hypot(st.xs[0] - st.xs[bn - 1], st.ys[0] - st.ys[bn - 1]);
  st.len = Math.max(1, len);
  SK.count++;
  bn = 0;
}

function buildHouse(r: Rnd): void {
  const w = 96 + r() * 44;
  const h = 62 + r() * 26;
  const x = 240 - w / 2 + (r() - 0.5) * 26;
  const y = 172;
  s0(0, true);
  p(x, y);
  p(x + w, y);
  p(x + w, y - h);
  p(x, y - h);
  s1();
  // the roof, with an overhang, because a roof flush with the walls reads as a box
  const eave = 8 + r() * 8;
  const peak = 26 + r() * 24;
  s0(0);
  p(x - eave, y - h);
  p(x + w / 2, y - h - peak);
  p(x + w + eave, y - h);
  s1();
  // door
  const dw = 18 + r() * 8;
  const dx = x + 14 + r() * (w - dw - 28);
  s0(1);
  p(dx, y);
  p(dx, y - 34);
  p(dx + dw, y - 34);
  p(dx + dw, y);
  s1();
  // windows
  const wins = 1 + rndInt(3);
  for (let i = 0; i < wins; i++) {
    const ww = 15 + r() * 6;
    const wx = x + 10 + ((w - 24) * (i + 0.5)) / wins - ww / 2;
    const wy = y - h + 14 + r() * 8;
    s0(1, true);
    p(wx, wy);
    p(wx + ww, wy);
    p(wx + ww, wy + ww);
    p(wx, wy + ww);
    s1();
  }
  // chimney and smoke: the one detail that makes a drawn house look lived in
  const cx = x + w * (0.62 + r() * 0.2);
  s0(1);
  p(cx, y - h - 12);
  p(cx, y - h - peak * 0.55 - 16);
  p(cx + 11, y - h - peak * 0.55 - 16);
  p(cx + 11, y - h - 6);
  s1();
  s0(2);
  let sy = y - h - peak * 0.55 - 20;
  let sx = cx + 5;
  for (let i = 0; i < 8; i++) {
    sx += (i % 2 ? -1 : 1) * (7 + r() * 5);
    sy -= 7 + r() * 4;
    p(sx, sy);
  }
  s1();
  // ground
  s0(0);
  p(x - 40 - r() * 30, y);
  p(x + w + 40 + r() * 30, y);
  s1();
}

function buildCat(r: Rnd): void {
  const cx = 240 + (r() - 0.5) * 30;
  const cy = 150;
  const br = 40 + r() * 10;
  // body
  s0(0);
  arc(cx, cy, br, -2.6, 1.0, 20);
  s1();
  // head
  const hr = 24 + r() * 5;
  const hx = cx + br * 0.5;
  const hy = cy - br * 0.75;
  s0(0, true);
  arc(hx, hy, hr, 0, Math.PI * 2, 22);
  s1();
  // ears
  for (const k of [-1, 1]) {
    s0(0);
    p(hx + k * hr * 0.62, hy - hr * 0.72);
    p(hx + k * hr * 0.95, hy - hr * 1.7);
    p(hx + k * hr * 1.12, hy - hr * 0.42);
    s1();
  }
  // eyes and nose
  for (const k of [-1, 1]) {
    s0(1);
    arc(hx + k * hr * 0.38, hy - 3, 4.4, 0, Math.PI * 2, 8);
    s1();
  }
  s0(2);
  p(hx - 4, hy + 8);
  p(hx, hy + 11);
  p(hx + 4, hy + 8);
  s1();
  // whiskers
  for (const k of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      s0(2);
      p(hx + k * 6, hy + 9 + i * 4);
      p(hx + k * (hr + 16 + r() * 8), hy + 4 + i * 9);
      s1();
    }
  }
  // tail: a curl, which is the whole silhouette
  s0(0);
  const t0 = cx - br * 0.9;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    p(t0 - t * 46, cy + 10 - Math.sin(t * 3.1) * (30 + r() * 6));
  }
  s1();
  // legs
  for (let i = 0; i < 2; i++) {
    s0(1);
    p(cx - 8 + i * 34, cy + br * 0.4);
    p(cx - 8 + i * 34, cy + br * 0.42 + 16);
    s1();
  }
  s0(0);
  p(cx - br - 26, cy + br * 0.42 + 16);
  p(cx + br + 26, cy + br * 0.42 + 16);
  s1();
}

function buildFlower(r: Rnd): void {
  const cx = 240 + (r() - 0.5) * 40;
  const base = 208;
  const top = 96 + r() * 20;
  // stem
  s0(0);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    p(cx + Math.sin(t * 2.2) * (10 + r() * 3) * (1 - t), base - t * (base - top));
  }
  s1();
  // leaves
  for (const k of [-1, 1]) {
    const ly = base - (0.3 + r() * 0.3) * (base - top);
    s0(1, true);
    p(cx, ly);
    p(cx + k * 22, ly - 14 - r() * 8);
    p(cx + k * 34, ly + 2);
    p(cx + k * 14, ly + 10);
    s1();
  }
  // petals
  const petals = 5 + rndInt(4);
  const pr = 26 + r() * 10;
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2 + r() * 0.2;
    s0(1, true);
    arc(cx + Math.cos(a) * pr * 0.72, top + Math.sin(a) * pr * 0.72, pr * 0.44, 0, Math.PI * 2, 10);
    s1();
  }
  s0(2, true);
  arc(cx, top, 13 + r() * 4, 0, Math.PI * 2, 14);
  s1();
}

function buildRocket(r: Rnd): void {
  const cx = 240 + (r() - 0.5) * 30;
  const h = 108 + r() * 26;
  const w = 27 + r() * 8;
  const y = 190;
  s0(0);
  p(cx - w, y);
  p(cx - w, y - h * 0.62);
  p(cx, y - h);
  p(cx + w, y - h * 0.62);
  p(cx + w, y);
  s1();
  // fins
  for (const k of [-1, 1]) {
    s0(0);
    p(cx + k * w, y - 20);
    p(cx + k * (w + 20 + r() * 10), y + 12);
    p(cx + k * w, y);
    s1();
  }
  s0(1, true);
  arc(cx, y - h * 0.56, 13 + r() * 4, 0, Math.PI * 2, 14);
  s1();
  s0(1);
  p(cx - w, y - 28);
  p(cx + w, y - 28);
  s1();
  // exhaust
  s0(2);
  for (let i = 0; i <= 10; i++) {
    p(cx - 14 + (i % 2) * 28 + (r() - 0.5) * 6, y + 6 + i * 5);
  }
  s1();
  // three stars, because a rocket needs somewhere to be going
  for (let i = 0; i < 3; i++) {
    const sx = 120 + r() * 240;
    const sy = 40 + r() * 60;
    s0(2);
    p(sx - 6, sy);
    p(sx + 6, sy);
    s1();
    s0(2);
    p(sx, sy - 6);
    p(sx, sy + 6);
    s1();
  }
}

function buildMug(r: Rnd): void {
  const cx = 236 + (r() - 0.5) * 24;
  const w = 62 + r() * 16;
  const h = 66 + r() * 14;
  const y = 190;
  s0(0);
  p(cx - w / 2, y - h);
  p(cx - w / 2 + 5, y);
  p(cx + w / 2 - 5, y);
  p(cx + w / 2, y - h);
  s1();
  s0(1);
  arc(cx, y - h, w / 2, 0, Math.PI, 16);
  s1();
  // handle
  s0(0);
  arc(cx + w / 2 + 12, y - h * 0.55, 20 + r() * 6, -1.9, 1.9, 14);
  s1();
  // saucer
  s0(1);
  p(cx - w * 0.8, y + 6);
  p(cx + w * 0.8, y + 6);
  s1();
  // steam
  for (let i = 0; i < 3; i++) {
    s0(2);
    const sx = cx - 18 + i * 18;
    for (let j = 0; j <= 9; j++) {
      p(sx + Math.sin(j * 0.9 + i) * (7 + r() * 3), y - h - 8 - j * 7);
    }
    s1();
  }
}

function buildFace(r: Rnd): void {
  // Tomi drawing Tomi. The one subject that is allowed to be recognisable rather than
  // generated, because the joke only works if you can tell who it is.
  const cx = 240;
  const cy = 128;
  const ew = 30 + r() * 6;
  const eh = 34 + r() * 6;
  s0(0, true);
  arc(cx, cy, 84 + r() * 10, 0, Math.PI * 2, 26);
  s1();
  for (const k of [-1, 1]) {
    s0(0, true);
    const ex = cx + k * 34;
    p(ex - ew / 2, cy - 18 - eh / 2);
    p(ex + ew / 2, cy - 18 - eh / 2);
    p(ex + ew / 2, cy - 18 + eh / 2);
    p(ex - ew / 2, cy - 18 + eh / 2);
    s1();
    s0(1, true);
    arc(ex + k * 4, cy - 20, 8 + r() * 3, 0, Math.PI * 2, 10);
    s1();
    // brow
    s0(2);
    p(ex - ew / 2 - 2, cy - 18 - eh / 2 - 9 - r() * 4);
    p(ex + ew / 2 + 2, cy - 18 - eh / 2 - 12 - r() * 4);
    s1();
  }
  s0(0);
  arc(cx, cy + 22, 24 + r() * 8, 0.35, Math.PI - 0.35, 14);
  s1();
}

const SUBJECTS: readonly { name: TKey; build: (r: Rnd) => void }[] = [
  { name: 'scSkHouse', build: buildHouse },
  { name: 'scSkCat', build: buildCat },
  { name: 'scSkFlower', build: buildFlower },
  { name: 'scSkRocket', build: buildRocket },
  { name: 'scSkTea', build: buildMug },
  { name: 'scSkSelf', build: buildFace },
];

// ---- generation ------------------------------------------------------------------------

/** mulberry32 again — the same four lines the bonsai uses, and for the same reason. */
function rngFrom(seed: number): Rnd {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The last subject, so a new drawing is never the same subject twice running. */
let lastSubject = -1;

function newDrawing(): void {
  SK.count = 0;
  SK.at = 0;
  SK.t = 0;
  SK.drawn = 0;
  SK.finishedAt = 0;
  SK.glanced = 0;
  SK.liftUntil = 0;
  bn = 0;

  let s = rndInt(SUBJECTS.length);
  if (s === lastSubject) s = (s + 1 + rndInt(SUBJECTS.length - 1)) % SUBJECTS.length;
  lastSubject = s;
  SK.subject = s;
  SK.seed = (Math.random() * 2 ** 31) | 0 || 1;
  SUBJECTS[s].build(rngFrom(SK.seed));

  let total = 0;
  for (let i = 0; i < SK.count; i++) total += STROKES[i].len;
  SK.total = Math.max(1, total);
  SK.nextGlance = performance.now() + rnd(3500, 7000);
  SK.px = STROKES[0]?.xs[0] ?? PX + PW / 2;
  SK.py = STROKES[0]?.ys[0] ?? PY + PH / 2;
}

// ---- the walk --------------------------------------------------------------------------

/** Point `t` (0..1) along a stroke, written into `outX`/`outY` — no allocation per frame. */
let outX = 0;
let outY = 0;

function along(st: Stroke, t: number): void {
  const want = st.len * (t < 0 ? 0 : t > 1 ? 1 : t);
  let acc = 0;
  const last = st.closed ? st.n : st.n - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % st.n;
    const dx = st.xs[j] - st.xs[i];
    const dy = st.ys[j] - st.ys[i];
    const seg = Math.hypot(dx, dy);
    if (acc + seg >= want || i === last - 1) {
      const k = seg > 0 ? Math.min(1, (want - acc) / seg) : 1;
      outX = st.xs[i] + dx * k;
      outY = st.ys[i] + dy * k;
      return;
    }
    acc += seg;
  }
  outX = st.xs[0];
  outY = st.ys[0];
}

/**
 * The pen's own wobble.
 *
 * A hand-drawn line is not a wobbly line, it is a line whose *error* drifts slowly — which
 * is why this is two slow sines off the stroke's index rather than noise. Noise reads as a
 * bad signal; drift reads as a hand.
 */
const wobble = (i: number, t: number, now: number): number =>
  Math.sin(t * 9 + i * 2.3 + now / 900) * 1.3 + Math.sin(t * 3.1 + i) * 0.8;

/** Draws a stroke up to `t`, wobble included. Called once per stroke per frame. */
function inkStroke(c: CanvasRenderingContext2D, st: Stroke, i: number, t: number, now: number): void {
  if (st.n < 2) return;
  const last = st.closed ? st.n : st.n - 1;
  const upTo = st.len * t;
  c.beginPath();
  let acc = 0;
  let moved = false;
  for (let k = 0; k < last; k++) {
    const a = k;
    const b = (k + 1) % st.n;
    const dx = st.xs[b] - st.xs[a];
    const dy = st.ys[b] - st.ys[a];
    const seg = Math.hypot(dx, dy);
    const w0 = wobble(i, acc / st.len, now);
    const ax = st.xs[a] + w0 * 0.5;
    const ay = st.ys[a] + w0 * 0.4;
    if (!moved) {
      c.moveTo(ax, ay);
      moved = true;
    }
    if (acc + seg <= upTo) {
      const w1 = wobble(i, (acc + seg) / st.len, now);
      c.lineTo(st.xs[b] + w1 * 0.5, st.ys[b] + w1 * 0.4);
    } else {
      const f = seg > 0 ? (upTo - acc) / seg : 0;
      if (f <= 0) break;
      const w1 = wobble(i, t, now);
      c.lineTo(st.xs[a] + dx * f + w1 * 0.5, st.ys[a] + dy * f + w1 * 0.4);
      break;
    }
    acc += seg;
  }
  c.stroke();
}

// ---- the scene -------------------------------------------------------------------------

const INK = [0.92, 0.6, 0.4];
const WIDTH = [2.6, 1.9, 1.4];

const sketch: Scene = {
  id: 'sketch',
  kind: 'app',
  enter() {
    newDrawing();
    sceneFace('FOCUSED', { holdMs: 4000, keep: true });
  },
  exit() {
    SK.finishedAt = 0;
  },
  // Drawing is the definition of mid-something, and it is also the whole reason the
  // twenty-second self-opened window is safe: a picture in progress keeps its screen, a
  // finished one does not.
  hold: () => SK.at < SK.count,
  tap(x, y) {
    if (x < -20 || x > 500 || y < -20 || y > 290) return;
    if (SK.at < SK.count) {
      // asking for something else mid-drawing: it starts a new one rather than refusing,
      // because a companion that will not put the pen down is not charming
      newDrawing();
      sceneExpression(['think', 'work'], { holdMs: 1600 });
      return;
    }
    newDrawing();
    sceneFace('INSPIRED', { holdMs: 2000 });
  },
  draw({ c, now, dt }) {
    const done = SK.at >= SK.count;

    if (!done && now >= SK.liftUntil) {
      const st = STROKES[SK.at];
      SK.t += (PEN_SPEED * dt) / st.len;
      if (SK.t >= 1) {
        SK.drawn += st.len;
        SK.at++;
        SK.t = 0;
        SK.liftUntil = now + LIFT_MS;
        if (SK.at >= SK.count) {
          SK.finishedAt = now;
          noteSceneDone();
          // A whole act, not a face: finishing a drawing is a performance, and if the
          // catalogue has nothing to play the expression pool still has an opinion.
          if (!sceneChoreo('stage_bow')) {
            sceneExpression(['up', 'work', 'play'], { holdMs: 3000 });
          }
        }
      }
    }

    setSceneProgress(done ? 1 : (SK.drawn + (STROKES[SK.at]?.len ?? 0) * SK.t) / SK.total);

    // Every few seconds the artist looks up from the paper. Rate-limited and only while the
    // pen is moving: a face that changed on every stroke would be a twitch, not a look.
    if (!done && now > SK.nextGlance) {
      SK.nextGlance = now + rnd(4500, 9000);
      SK.glanced++;
      const tags = SK.glanced % 3 === 0 ? ['think', 'idle'] : ['work', 'think'];
      sceneExpression(tags, { holdMs: 2000, keep: true });
    }

    // ---- paper ----
    c.fillStyle = C(MAIN, 0.05);
    c.beginPath();
    c.roundRect(PX, PY, PW, PH, 4);
    c.fill();
    c.strokeStyle = C(MAIN, 0.22);
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(PX, PY, PW, PH, 4);
    c.stroke();
    // the dog-eared corner, so the paper reads as paper and not as a panel
    c.strokeStyle = C(MAIN, 0.22);
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(PX + PW - 14, PY + PH);
    c.lineTo(PX + PW, PY + PH - 14);
    c.stroke();

    // ---- the drawing ----
    c.lineJoin = 'round';
    c.lineCap = 'round';
    for (let i = 0; i < SK.count; i++) {
      const st = STROKES[i];
      const t = i < SK.at ? 1 : i === SK.at && now >= SK.liftUntil ? SK.t : i === SK.at ? 0 : -1;
      if (t < 0) continue;
      c.strokeStyle = st.ink === 2 ? C(ACC, 0.75) : C(MAIN, INK[st.ink]);
      c.lineWidth = WIDTH[st.ink];
      inkStroke(c, st, i, t, now);
    }

    // ---- the nib ----
    if (!done) {
      const st = STROKES[SK.at];
      if (now < SK.liftUntil) {
        // between strokes the pen glides to where the next one begins, lifted off the paper
        along(STROKES[Math.min(SK.at, SK.count - 1)], 0);
      } else {
        along(st, SK.t);
      }
      const k = ease(dt, 22);
      SK.px += (outX - SK.px) * k;
      SK.py += (outY - SK.py) * k;

      const lifted = now < SK.liftUntil;
      c.strokeStyle = C(MAIN, lifted ? 0.35 : 0.8);
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(SK.px + 11, SK.py - 22);
      c.lineTo(SK.px, SK.py);
      c.stroke();
      c.fillStyle = lifted ? C(MAIN, 0.4) : C(ACC, 1);
      c.beginPath();
      c.arc(SK.px, SK.py, 2.6, 0, 7);
      c.fill();
    }

    // ---- the frame around a finished one ----
    if (done && SK.finishedAt) {
      const age = Math.min(1, (now - SK.finishedAt) / 700);
      const g = smooth(age);
      c.strokeStyle = C(ACC, 0.25 + 0.25 * g * (0.7 + 0.3 * Math.sin(now / 620)));
      c.lineWidth = 3;
      c.beginPath();
      c.roundRect(PX - 6 * g, PY - 6 * g, PW + 12 * g, PH + 12 * g, 6);
      c.stroke();
    }

    // ---- the label and the progress ----
    // The label row sits above the frame that a finished drawing grows, not under it: at
    // y 16 with the sheet at y 24 the celebratory border was drawn straight through both
    // captions the moment the picture was done.
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    font(c, 600, 13);
    c.fillStyle = C(MAIN, 0.6);
    label(c, t(SUBJECTS[SK.subject].name), PX, 13);
    if (!done) {
      const fr = (SK.drawn + (STROKES[SK.at]?.len ?? 0) * SK.t) / SK.total;
      c.textAlign = 'right';
      c.fillStyle = C(MAIN, 0.5);
      label(c, `${(fr * 100) | 0}%`, PX + PW, 13);
      // with a track behind it: a bare 13% fill and no track reads as a stray mark rather
      // than as a bar that is 13% along
      bar(c, PX, 236, PW, 4, fr, MAIN, C(ACC, 0.6));
    } else {
      c.textAlign = 'right';
      c.fillStyle = GOLD;
      label(c, t('scSkDone'), PX + PW, 13);
    }

    caption(c, t(done ? 'scSkAgain' : 'scSkDrawing'), C(MAIN, 0.55), 258, 12);
  },
};

export const SKETCH_APPS = [sketch];
