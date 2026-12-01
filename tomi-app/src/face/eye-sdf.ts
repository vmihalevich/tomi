/**
 * The eye as one smooth outline.
 *
 * Every pose is a signed distance field — a rounded box, lids, a cheek squint and a resting sag
 * joined to it by a smooth max, and the happy (∩) and resting (∪) arches as thick round-capped arcs blended in —
 * traced once with marching squares and filled. Clip cutters were the alternative and they are
 * what produced square lid corners and cusps where a disc met the body. Blending fields instead
 * of switching shapes is also what lets the springs morph one pose into the next continuously.
 *
 * No allocation per frame: the field, the edge links and the loop buffer are preallocated at
 * the largest grid the eye can ask for.
 */

import { EYE_STYLE, EYE_LINE } from './model';

/** cells per axis are chosen so a cell is about this many logical px */
const CELL = 1.6;
const GMAX = 90;
const NODES = (GMAX + 1) * (GMAX + 1);
const EDGES = 2 * GMAX * (GMAX + 1);

const F = new Float32Array(NODES);
const EX = new Float32Array(EDGES);
const EY = new Float32Array(EDGES);
const L0 = new Int32Array(EDGES);
const L1 = new Int32Array(EDGES);
const SEEN = new Uint8Array(EDGES);
const LOOP = new Float32Array(EDGES * 2);

/** the pose being traced, as scalars so the field function allocates nothing */
export const EYE = {
  w: 84,
  h: 84,
  r: 22,
  /** upper / lower lid coverage, 0..1 */
  lt: 0,
  lb: 0,
  /** upper lid angle, radians */
  la: 0,
  /** ∩ arch weight and ∪ arch weight, 0..1 */
  up: 0,
  dn: 0,
  /** hollow centre, 0..1 */
  ring: 0,
  /** arch thickness multiplier, 1 = the house thickness */
  at: 1,
  /** out: the vertical middle of what is painted, where a blink closes to */
  midY: 0,
};

let hw = 0;
let hh = 0;
let rr = 0;
let yT = 0;
let yB = 0;
let lc = 1;
let ls = 0;
let fillet = 8;
let bulge = 0;
let dome = 0;
let wUp = 0;
let wDn = 0;
// the smile squint: a lower lid curving up, as a cheek pushes it; middle height and lift at the ends
let sqY = 0;
let sqC = 0;
let sqOn = false;
// the resting sag, the squint's mirror: an upper lid coming down and curving like a closed lid
let sgY = 0;
let sgC = 0;
let sgOn = false;
// a wider fillet where the sag meets the sides, or a lowered lid leaves two ears standing
let sgK = 8;
let ringW = 0;
let ringH = 0;
let ringY = 0;
// arch geometry: centre y, centreline radius, half thickness, end-point offsets
let aCy = 0;
let aR = 0;
let aT = 0;
let aSin = 0;
let aCos = 0;
let bCy = 0;
// each arch as it is drawn: the settled one above, flattened or bowed while it blends in
let uCy = 0;
let uR = 0;
let uSin = 0;
let uCos = 0;
let dCy = 0;
let dR = 0;
let dSin = 0;
let dCos = 0;

/** polynomial smooth max: an intersection whose crease becomes a fillet of about `k` */
function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

function box(x: number, y: number, bx: number, by: number, r: number): number {
  const qx = Math.abs(x) - bx + r;
  const qy = Math.abs(y) - by + r;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * Distance to a round-capped arc whose centreline circle sits at (0, cy). `py` is measured so
 * that positive points toward the arc's middle — the caller flips it for the ∪ arch.
 */
function arc(x: number, py: number, r: number, sn: number, cs: number): number {
  const ax = Math.abs(x);
  if (cs * ax > sn * py) {
    const dx = ax - sn * r;
    const dy = py - cs * r;
    return Math.sqrt(dx * dx + dy * dy) - aT;
  }
  return Math.abs(Math.sqrt(ax * ax + py * py) - r) - aT;
}

function field(x: number, y: number): number {
  let d = box(x, y, hw, hh, rr);
  if (yT > -hh + 0.5) {
    const yl = -ls * x + lc * y;
    const u = Math.min(1, Math.abs(x) / hw);
    d = smax(d, yT - dome * (1 - u * u) - yl, fillet);
  }
  if (yB < hh - 0.5) {
    const u = Math.min(1, Math.abs(x) / hw);
    d = smax(d, y - (yB - bulge * (1 - u * u)), fillet);
  }
  if (sqOn) {
    const k = sqC / (hw * hw);
    const g = 2 * k * x;
    d = smax(d, (y - sqY - k * x * x) / Math.sqrt(1 + g * g), fillet);
  }
  if (sgOn) {
    const k = sgC / (hw * hw);
    const g = 2 * k * x;
    d = smax(d, (sgY - k * x * x - y) / Math.sqrt(1 + g * g), sgK);
  }
  if (ringW > 0.5 && ringH > 0.5) d = smax(d, -box(x, y - ringY, ringW, ringH, Math.min(ringW, ringH)), 6);
  if (wUp > 0) d += (arc(x, uCy - y, uR, uSin, uCos) - d) * wUp;
  if (wDn > 0) d += (arc(x, y - dCy, dR, dSin, dCos) - d) * wDn;
  return d;
}

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Prepare the field from `EYE`. Returns the height of what is visible, for the blink squash. */
export function prepareEye(): number {
  const e = EYE;
  hw = e.w / 2;
  hh = e.h / 2;
  wUp = ease(e.up * 2 - 1);
  wDn = ease(e.dn * 2 - 1);
  // set with no arch too: the hold below probes squint and sag at the arch's legs.
  // Thick enough to read as an eye rather than a brow; lids thin it, so a sleepy ∪ is a line
  aT = Math.max(EYE_STYLE.arcMin, Math.min(e.w, e.h) * EYE_STYLE.arcK * e.at * (1 - 0.6 * Math.min(1, e.lt)));
  // half-aperture, rad: a soft arch, not a semicircle and not a chevron; a low wide eye gives
  // a flatter, calmer arch and a tall one a rounder, fuller one
  const ap = Math.min(1.4, Math.max(0.85, 1.15 * Math.sqrt(e.h / e.w)));
  aSin = Math.sin(ap);
  aCos = Math.cos(ap);
  aR = Math.max(4, (hw * 0.98 - aT) / aSin);
  const rise = aR * (1 - aCos);
  // the ∩ sits high in the eye, the ∪ low, each centred on the band it replaces
  aCy = -hh * 0.42 + aR - rise / 2 + aT * 0.2;
  bCy = hh * 0.36 - aR + rise / 2;
  shapeBand(1);
  // An arch is blended in linearly, and a linear blend of two shapes that do not overlap thins
  // both toward nothing: a lowered lid holds the band away from a ∩, a squint or sag stops short
  // of an arch's legs. Where that would paint under the house stroke, lids, squint and sag let
  // go just far enough that it does not, so a pose that already holds the line is untouched.
  // A squint or sag pinching the band against a lid, or each other, is held the same way.
  const upBlend = wUp > 0 && wUp < 1;
  const dnBlend = wDn > 0 && wDn < 1;
  const blending = upBlend || dnBlend;
  if (blending || (sqOn && wUp < 1) || (sgOn && wDn < 1)) {
    // Measured down the middle, half way along each leg and just short of each cap, where a
    // vertical run through the slope is the stroke over cos; and across the caps, where a
    // horizontal one is at least the cap's own width.
    const ap = Math.asin(aSin);
    // near the caps even with no arch coming in: a full sag or squint under a lid otherwise
    // tapers into horns under the line there
    const sins = [0, Math.sin(ap / 2), (0.9 * (aR - aT) * aSin) / aR];
    // a quarter px of slack: an arch at its floor is exactly the line and must not trip this
    const min = EYE_LINE - 0.25;
    // the hole is left out: its rim is held by construction, and letting go of the lids
    // cannot widen it, only pop the whole eye open looking for room
    const ok = (): boolean => {
      const hole = ringH;
      ringH = 0;
      const pass =
        sins.every((sn) => {
          const k = Math.sqrt(1 - sn * sn);
          return run(aR * sn, false) * k >= min && (sn === 0 || run(-aR * sn, false) * k >= min);
        }) &&
        (!upBlend || run(aCy - aR * aCos, true) >= min) &&
        (!dnBlend || run(bCy + aR * aCos, true) >= min);
      ringH = hole;
      return pass;
    };
    if (!ok()) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 7; i++) {
        const m = (lo + hi) / 2;
        shapeBand(m);
        if (ok()) lo = m;
        else hi = m;
      }
      shapeBand(lo);
    }
  }
  const bot = sqOn ? Math.min(yB, sqY + sqC * 0.5) : yB;
  const top = sgOn ? Math.max(yT, sgY - sgC * 0.5) : yT;
  const sBand = Math.max(1, bot - top);
  const archH = aR * (1 - aCos) + 2 * aT;
  const wa = Math.max(wUp, wDn);
  const archMid = wUp >= wDn ? aCy - aR + (archH - 2 * aT) / 2 : bCy + aR - (archH - 2 * aT) / 2;
  e.midY = (top + bot) / 2 + (archMid - (top + bot) / 2) * wa;
  return Math.max(1, sBand + (archH - sBand) * wa);
}

/**
 * Everything but the arches: box, lids, squint, sag and hole. `hold` scales what keeps the band
 * away from an arch that is taking over: both lids, the squint and the sag.
 */
function shapeBand(hold: number): void {
  const e = EYE;
  // never a sharp corner, however small the catalogue's radius
  rr = Math.min(Math.max(e.r, 0.3 * Math.min(e.w, e.h), 3), hw, hh);
  yT = -hh + e.h * e.lt * hold;
  yB = hh - e.h * e.lb * hold;
  // lids never meet: a shut eye is a soft slit at the house stroke, never a thread
  const minBand = Math.max(EYE_LINE, e.h * 0.12);
  if (yB - yT < minBand) {
    const mid = Math.min(hh - minBand / 2, Math.max(-hh + minBand / 2, (yT + yB) / 2));
    yT = mid - minBand / 2;
    yB = mid + minBand / 2;
  }
  lc = Math.cos(e.la);
  ls = Math.sin(e.la);
  const band = Math.max(0, yB - yT);
  fillet = Math.max(3, Math.min(14, band * 0.45));
  // the lower lid curves up in the middle, the way a cheek pushes it
  bulge = Math.min(band * 0.2, e.h * e.lb * hold * 0.25);
  // and the upper lid domes: a straight cut across a rounded box is a pair of sunglasses
  const lt = e.lt * hold;
  dome = Math.min(band * 0.18, e.h * (0.06 * ease(lt / 0.08) + lt * 0.2));

  // the first half of `up` squints the eye from below, the second half becomes the ∩ arch:
  // a half-happy eye is then a smiling eye, not a box half-dissolved into an arc
  const sq = Math.min(1, e.up * 2) * hold;
  sqOn = sq > 0.01;
  // the ends lift too, or the squint is a bridge standing on the box's lower corners
  // under a lowered lid the squint stops short of it, or the two together erase the eye, and
  // flattens as it does, or the band left between them pinches into a bone
  const sqFree = hh - sq * e.h * 0.7;
  sqY = Math.max(sqFree, Math.min(hh, yT + Math.max(minBand, e.h * 0.22)));
  // `dn` does the same from above: first the upper lid sags into a curve, then the ∪ arch
  const dq = Math.min(1, e.dn * 2) * hold;
  sgOn = dq > 0.01;
  const sgFree = -hh + dq * e.h * 0.7;
  sgY = Math.min(sgFree, Math.max(-hh, yB - Math.max(minBand, e.h * 0.22)));
  // each stops short of the opposite lid but not of the other, and a face passing from ∩ to ∪
  // has both at once
  if (sqOn && sgOn && sqY - sgY < minBand) {
    const mid = Math.min(hh - minBand / 2, Math.max(-hh + minBand / 2, (sqY + sgY) / 2));
    sqY = mid + minBand / 2;
    sgY = mid - minBand / 2;
  }
  const room = hh > sqFree ? (hh - sqY) / (hh - sqFree) : 1;
  sqC = sq * e.h * 0.25 * room * room;
  const roomT = sgFree > -hh ? (sgY + hh) / (sgFree + hh) : 1;
  // the curve comes in late: a lid that bends as soon as it moves leaves the box's top corners
  // standing above it like ears for the first frames of the drop
  sgC = dq * dq * dq * e.h * 0.25 * roomT * roomT;
  // together they bend the band opposite ways and pinch its middle into a bone; the nearer
  // they are to equal strength, the more they share one curve and the band one thickness
  if (sqOn && sgOn) {
    const p = Math.min(sq, dq) / Math.max(sq, dq);
    const net = sqC - sgC;
    sqC += (net - sqC) * p;
    sgC += (-net - sgC) * p;
  }
  sgK = Math.max(fillet, e.h * 0.2);
  // and the far side domes, so a squinted or sagging eye is a soft bean, not a box with a bite out
  rr += (Math.min(hw, hh) - rr) * Math.max(sq, dq);

  ringW = e.ring > 0.02 ? hw * 0.6 * e.ring : 0;
  ringH = 0;
  ringY = 0;
  if (ringW > 0) {
    // the hole leaves a full stroke of rim above and below it where the lid, squint or sag
    // comes closest; with no room for that it closes rather than thinning the rim to a thread
    const lid = (yT + Math.abs(ls) * ringW) / lc;
    const lo = Math.max(-hh * 0.6 * e.ring, Math.max(lid, sgOn ? sgY : -hh) + EYE_LINE);
    const hi = Math.min(hh * 0.6 * e.ring, Math.min(yB - bulge, sqOn ? sqY : hh) - EYE_LINE);
    ringH = Math.max(0, (hi - lo) / 2);
    ringY = (lo + hi) / 2;
  }
  bendArches();
}

/**
 * A blending arch is bent, its caps fixed, to bring its crown toward the band's middle down
 * x = 0. Two shapes blended keep their thickness while their middles lie within about the
 * blended half-thickness of each other and notch past it, so only that excess is closed;
 * sliding the whole arch instead drops its legs below the band as slivers.
 */
function bendArches(): void {
  uCy = aCy;
  uR = aR;
  uSin = aSin;
  uCos = aCos;
  dCy = bCy;
  dR = aR;
  dSin = aSin;
  dCos = aCos;
  const up = wUp > 0 && wUp < 1;
  const dn = wDn > 0 && wDn < 1;
  if (!up && !dn) return;
  const u = wUp;
  const v = wDn;
  wUp = 0;
  wDn = 0;
  bandSpan();
  wUp = u;
  wDn = v;
  if (spanTop > spanBot) return;
  const mid = (spanTop + spanBot) / 2;
  const bandHalf = (spanBot - spanTop) / 2;
  // a lone arch is left alone below weight 0.12: SIGHING, SNOOZY and DREAMY settle on a ∩ that
  // far in, under a lowered lid, and are drawn as the catalogue has them
  const both = up && dn;
  const excess = (w: number, off: number): number =>
    (1 - w) * (both ? 1 : ease((w - 0.12) / 0.13)) * Math.sign(off) * Math.max(0, Math.abs(off) - (1 - w) * bandHalf - w * aT);
  const half = aR * aSin;
  const rise = aR * (1 - aCos);
  // between a nearly flat stroke, still a finite radius, and the roundest arch the catalogue draws
  const bend = (drop: number): number => 2 * Math.atan(Math.min(half * 0.84, Math.max(half * 0.1, rise - drop)) / half);
  if (up) {
    const ap = bend(excess(u, mid - (aCy - aR)));
    uSin = Math.sin(ap);
    uCos = Math.cos(ap);
    uR = half / uSin;
    uCy = aCy - aR * aCos + uR * uCos;
  }
  if (dn) {
    const ap = bend(excess(v, bCy + aR - mid));
    dSin = Math.sin(ap);
    dCos = Math.cos(ap);
    dR = half / dSin;
    dCy = bCy + aR * aCos - dR * dCos;
  }
}

let spanTop = 0;
let spanBot = 0;

/** the extent of what the field paints down x = 0; top past bottom for nothing */
function bandSpan(): void {
  const end = hh + 3;
  spanTop = Infinity;
  spanBot = -Infinity;
  let prev = field(0, -end);
  for (let y = 1 - end; y <= end; y++) {
    const v = field(0, y);
    if (prev < 0 !== v < 0) {
      const cut = y - 1 + prev / (prev - v);
      spanTop = Math.min(spanTop, cut);
      spanBot = Math.max(spanBot, cut);
    }
    prev = v;
  }
}

/** field margin `run` counts as paint, px */
const SURE = 0.5;

/**
 * The thinnest run of paint down the vertical x = `at`, or `across` the horizontal y = `at`.
 * Nothing painted down a vertical is 0, a crown that has gone; across, it is legs not there yet.
 *
 * Counted where the field is under -SURE and widened back by 2·SURE: two fields blended half
 * and half can cancel into a flat sheet at ±0, which reads here as paint and traces as a crack.
 */
function run(at: number, across: boolean): number {
  const end = (across ? hw : hh) + 3;
  let best = Infinity;
  let start = 0;
  let prev = (across ? field(-end, at) : field(at, -end)) + SURE;
  for (let u = 1 - end; u <= end; u++) {
    const v = (across ? field(u, at) : field(at, u)) + SURE;
    if (prev < 0 !== v < 0) {
      const cut = u - 1 + prev / (prev - v);
      if (v < 0) start = cut;
      else best = Math.min(best, cut - start + 2 * SURE);
    }
    prev = v;
  }
  return best === Infinity && !across ? 0 : best;
}

/** Trace the prepared field into the context's current path (beginPath included). */
export function traceEye(c: CanvasRenderingContext2D): void {
  const x0 = -hw - 3;
  const y0 = -hh - 3;
  const gx = Math.min(GMAX, Math.max(12, Math.ceil((hw * 2 + 6) / CELL)));
  const gy = Math.min(GMAX, Math.max(12, Math.ceil((hh * 2 + 6) / CELL)));
  const dx = (hw * 2 + 6) / gx;
  const dy = (hh * 2 + 6) / gy;
  const nx = gx + 1;

  for (let j = 0; j <= gy; j++) {
    const y = y0 + j * dy;
    for (let i = 0; i <= gx; i++) {
      let v = field(x0 + i * dx, y);
      // the border is outside by construction, so every loop closes
      if ((i === 0 || j === 0 || i === gx || j === gy) && v < 0.01) v = 0.01;
      F[j * nx + i] = v;
    }
  }

  const H = gx * (gy + 1);
  const nE = H + nx * gy;
  L0.fill(-1, 0, nE);
  L1.fill(-1, 0, nE);
  SEEN.fill(0, 0, nE);

  // crossings on horizontal edges (i,j)-(i+1,j) and vertical edges (i,j)-(i,j+1)
  for (let j = 0; j <= gy; j++) {
    for (let i = 0; i < gx; i++) {
      const a = F[j * nx + i];
      const b = F[j * nx + i + 1];
      if (a < 0 !== b < 0) {
        const e = j * gx + i;
        EX[e] = x0 + (i + a / (a - b)) * dx;
        EY[e] = y0 + j * dy;
      }
    }
  }
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i <= gx; i++) {
      const a = F[j * nx + i];
      const b = F[(j + 1) * nx + i];
      if (a < 0 !== b < 0) {
        const e = H + j * nx + i;
        EX[e] = x0 + i * dx;
        EY[e] = y0 + (j + a / (a - b)) * dy;
      }
    }
  }

  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      const f0 = F[j * nx + i];
      const f1 = F[j * nx + i + 1];
      const f2 = F[(j + 1) * nx + i + 1];
      const f3 = F[(j + 1) * nx + i];
      const k = (f0 < 0 ? 1 : 0) | (f1 < 0 ? 2 : 0) | (f2 < 0 ? 4 : 0) | (f3 < 0 ? 8 : 0);
      if (k === 0 || k === 15) continue;
      const top = j * gx + i;
      const bot = (j + 1) * gx + i;
      const lef = H + j * nx + i;
      const rig = H + j * nx + i + 1;
      if (k === 5 || k === 10) {
        const centreIn = f0 + f1 + f2 + f3 < 0;
        if ((k === 5) === centreIn) {
          link(top, rig);
          link(bot, lef);
        } else {
          link(top, lef);
          link(bot, rig);
        }
        continue;
      }
      // exactly two crossings outside the saddles: join them
      let a = -1;
      let b = -1;
      if ((f0 < 0) !== (f1 < 0)) a = top;
      if ((f1 < 0) !== (f2 < 0)) {
        if (a < 0) a = rig;
        else b = rig;
      }
      if ((f3 < 0) !== (f2 < 0)) {
        if (a < 0) a = bot;
        else b = bot;
      }
      if ((f0 < 0) !== (f3 < 0)) b = lef;
      link(a, b);
    }
  }

  c.beginPath();
  for (let s = 0; s < nE; s++) {
    if (SEEN[s] || L0[s] < 0) continue;
    let n = 0;
    let prev = -1;
    let cur = s;
    while (cur >= 0 && !SEEN[cur] && n < EDGES) {
      SEEN[cur] = 1;
      LOOP[n * 2] = EX[cur];
      LOOP[n * 2 + 1] = EY[cur];
      n++;
      const nxt = L0[cur] !== prev ? L0[cur] : L1[cur];
      prev = cur;
      cur = nxt;
    }
    if (n < 3) continue;
    // through the edge midpoints with the crossings as controls: C1 everywhere, no facets
    let px = LOOP[(n - 1) * 2];
    let py = LOOP[(n - 1) * 2 + 1];
    c.moveTo((px + LOOP[0]) / 2, (py + LOOP[1]) / 2);
    for (let q = 0; q < n; q++) {
      px = LOOP[q * 2];
      py = LOOP[q * 2 + 1];
      const r = (q + 1) % n;
      c.quadraticCurveTo(px, py, (px + LOOP[r * 2]) / 2, (py + LOOP[r * 2 + 1]) / 2);
    }
    c.closePath();
  }
}

function link(a: number, b: number): void {
  if (L0[a] < 0) L0[a] = b;
  else L1[a] = b;
  if (L0[b] < 0) L0[b] = a;
  else L1[b] = a;
}
