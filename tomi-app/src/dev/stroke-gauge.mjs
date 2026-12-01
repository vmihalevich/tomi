/**
 * Measuring what a renderer paints, without a browser: a recording 2D context and the gauges
 * read off it. Shared by `speech-probe.mjs` (house stroke weight) and `blend-scan.mjs`.
 */

/**
 * A 2D context that paints nothing and keeps what would have been painted: every fill and
 * stroke, its path mapped through the current transform (rotations aside) into the frame the
 * caller drew in, the width it was stroked at in that frame, and its alpha.
 */
export function recorder() {
  const ops = [];
  const stack = [];
  let loops = [];
  let cur = null;
  let m = [1, 0, 0, 1, 0, 0];
  const mul = (a2, b2, c2, d2, e2, f2) => {
    const [a, b, c, d, e, f] = m;
    m = [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2,
      a * e2 + c * f2 + e, b * e2 + d * f2 + f];
  };
  const add = (x, y) => {
    if (!cur) loops.push((cur = { pts: [], closed: false, last: [x, y] }));
    cur.pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    cur.last = [x, y];
  };
  const conic = (x, y, rx, ry, rot, a0, a1, ccw) => {
    let span = a1 - a0;
    if (ccw && span > 0) span -= Math.PI * 2;
    if (!ccw && span < 0) span += Math.PI * 2;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (let i = 0; i <= 32; i++) {
      const t = a0 + (span * i) / 32;
      const px = rx * Math.cos(t);
      const py = ry * Math.sin(t);
      add(x + px * c - py * s, y + px * s + py * c);
    }
  };
  const bez = (pts) => {
    const [x0, y0] = cur.last;
    const P = [[x0, y0], ...pts];
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      let q = P;
      while (q.length > 1) q = q.slice(1).map((p, j) => [q[j][0] + (p[0] - q[j][0]) * t, q[j][1] + (p[1] - q[j][1]) * t]);
      add(q[0][0], q[0][1]);
    }
  };
  const snap = () => loops.map((l) => ({ pts: l.pts.slice(), closed: l.closed }));
  const ctx = {
    lineWidth: 1, globalAlpha: 1, fillStyle: '', strokeStyle: '',
    save() { stack.push({ m, lineWidth: ctx.lineWidth, globalAlpha: ctx.globalAlpha }); },
    restore() {
      const top = stack.pop();
      m = top.m;
      ctx.lineWidth = top.lineWidth;
      ctx.globalAlpha = top.globalAlpha;
    },
    translate(x, y) { mul(1, 0, 0, 1, x, y); },
    scale(x, y) { mul(x, 0, 0, y, 0, 0); },
    // a rotation keeps every thickness and only tips a band against the scan; left out, a
    // tilted arch is measured upright and its caps stay out of the middle of the scan
    rotate() {},
    transform(a, b, c, d, e, f) { mul(a, b, c, d, e, f); },
    beginPath() { loops = []; cur = null; },
    moveTo(x, y) { cur = null; add(x, y); },
    lineTo: (x, y) => add(x, y),
    closePath() { if (cur) cur.closed = true; cur = null; },
    quadraticCurveTo(cx, cy, x, y) { bez([[cx, cy], [x, y]]); },
    bezierCurveTo(ax, ay, bx, by, x, y) { bez([[ax, ay], [bx, by], [x, y]]); },
    // the corner is cut rather than rounded; only strokes reach for it, and a stroke is
    // measured by its width
    arcTo(x1, y1) { add(x1, y1); },
    ellipse(x, y, rx, ry, rot, a0, a1, ccw) { conic(x, y, rx, ry, rot, a0, a1, ccw); },
    arc(x, y, r, a0, a1, ccw) { conic(x, y, r, r, 0, a0, a1, ccw); },
    rect(x, y, w, h) {
      cur = null;
      for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) add(px, py);
      cur.closed = true;
      cur = null;
    },
    fill() { ops.push({ kind: 'fill', loops: snap(), alpha: ctx.globalAlpha, style: ctx.fillStyle }); },
    stroke() {
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      ops.push({ kind: 'stroke', loops: snap(), width: ctx.lineWidth * k, alpha: ctx.globalAlpha });
    },
    clip() { loops = []; cur = null; },
  };
  // gradients, dashes and anything else a shape reaches for are accepted and ignored
  const proxy = new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : () => {}) });
  return { ctx: proxy, ops };
}

/** x-sorted crossings of the horizontal y = `at` (or vertical, `ax` = 1) with every loop */
function crossings(loops, ax, at) {
  const by = 1 - ax;
  const hits = [];
  for (const l of loops) {
    const n = l.pts.length;
    for (let j = 0; j < n; j++) {
      const p = l.pts[j];
      const q = l.pts[(j + 1) % n];
      if ((p[ax] <= at) !== (q[ax] <= at)) hits.push(p[by] + ((at - p[ax]) / (q[ax] - p[ax])) * (q[by] - p[by]));
    }
  }
  return hits.sort((a, b) => a - b);
}

/**
 * The thinnest chord of a filled shape (even-odd), scanned across the middle `span` of it in
 * both directions. A chord is never shorter than the band it crosses is thick, so this is an
 * upper bound on the true thickness that the round caps at a band's far ends cannot pull down.
 */
export function minChord(loops, span) {
  let best = Infinity;
  for (const ax of [0, 1]) {
    const pts = loops.flatMap((l) => l.pts);
    if (pts.length < 3) return Infinity;
    const vs = pts.map((p) => p[ax]);
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    const mid = (lo + hi) / 2;
    const half = ((hi - lo) / 2) * span;
    for (let i = 0; i <= 40; i++) {
      const hits = crossings(loops, ax, mid - half + (2 * half * i) / 40);
      for (let j = 0; j + 1 < hits.length; j += 2) best = Math.min(best, hits[j + 1] - hits[j]);
    }
  }
  return best;
}

/** a fill's own rim: the closed stroke that rounds the same outline straight after it, if any */
const rimOf = (ops, i) => (ops[i + 1]?.kind === 'stroke' && ops[i + 1].loops.some((l) => l.closed) ? ops[i + 1].width : 0);

/**
 * The thinnest thing a list of recorded ops paints: a stroke is its width, a fill its thinnest
 * chord plus the width of the stroke that rounds the same outline straight after it.
 */
export function thinnest(ops, span) {
  let best = Infinity;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.kind === 'fill') {
      best = Math.min(best, minChord(op.loops, span) + rimOf(ops, i));
    } else if (!(i > 0 && ops[i - 1].kind === 'fill' && op.loops.some((l) => l.closed))) {
      best = Math.min(best, op.width);
    }
  }
  return best;
}

/** raster step of `profile`, px: thickness comes out in steps of twice this */
const STEP = 0.25;
const INF = 1e20;

/** Felzenszwalb–Huttenlocher squared distance transform of one row or column, in place */
function edt1(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * Local stroke thickness of a filled shape, column by column: twice the largest distance to
 * the outline inside each column, which is the width across the band wherever the column cuts
 * it, however steep the band runs there. Returns the columns' x and thickness over the middle
 * `span` of the shape, rim included, or null for nothing painted.
 */
export function profile(ops, span) {
  const i = ops.findIndex((op) => op.kind === 'fill');
  if (i < 0) return null;
  const loops = ops[i].loops;
  const pts = loops.flatMap((l) => l.pts);
  if (pts.length < 3) return null;
  const x0 = Math.min(...pts.map((p) => p[0])) - 2;
  const y0 = Math.min(...pts.map((p) => p[1])) - 2;
  const nx = Math.ceil((Math.max(...pts.map((p) => p[0])) + 2 - x0) / STEP);
  const ny = Math.ceil((Math.max(...pts.map((p) => p[1])) + 2 - y0) / STEP);
  const g = new Float64Array(nx * ny).fill(INF);
  for (let r = 0; r < ny; r++) {
    const hits = crossings(loops, 1, y0 + (r + 0.5) * STEP);
    for (let j = 0; j + 1 < hits.length; j += 2) {
      const a = Math.max(0, Math.ceil((hits[j] - x0) / STEP - 0.5));
      const b = Math.min(nx - 1, Math.floor((hits[j + 1] - x0) / STEP - 0.5));
      for (let c = a; c <= b; c++) g[r * nx + c] = 0;
    }
  }
  // distance to the nearest outside cell: transform the outside, read it inside
  for (let k = 0; k < g.length; k++) g[k] = g[k] === 0 ? INF : 0;
  const n = Math.max(nx, ny);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let c = 0; c < nx; c++) {
    for (let r = 0; r < ny; r++) f[r] = g[r * nx + c];
    edt1(f, ny, d, v, z);
    for (let r = 0; r < ny; r++) g[r * nx + c] = d[r];
  }
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) f[c] = g[r * nx + c];
    edt1(f, nx, d, v, z);
    for (let c = 0; c < nx; c++) g[r * nx + c] = d[c];
  }
  const rim = rimOf(ops, i);
  const lo = Math.min(...pts.map((p) => p[0]));
  const hi = Math.max(...pts.map((p) => p[0]));
  const mid = (lo + hi) / 2;
  const half = ((hi - lo) / 2) * span;
  const xs = [];
  const ws = [];
  for (let c = 0; c < nx; c++) {
    const x = x0 + (c + 0.5) * STEP;
    if (Math.abs(x - mid) > half) continue;
    let best = 0;
    for (let r = 0; r < ny; r++) best = Math.max(best, g[r * nx + c]);
    // a cell's distance runs to the nearest outside cell's centre, half a step past the edge
    xs.push(x - mid);
    ws.push(best > 0 ? 2 * Math.sqrt(best) * STEP - STEP + rim : 0);
  }
  return { xs, ws, half: (hi - lo) / 2 };
}

/**
 * The waist at the crown: the thinnest the stroke gets across the middle tenth of the shape,
 * over the median thickness of its middle `span`. A smooth arch is 1, a blob more, a band that
 * pinches where an arch's crown pulls away from the body under it less.
 */
export function crownPinch(ops, span = 0.6) {
  const p = profile(ops, span);
  if (!p || !p.ws.length) return null;
  let crown = Infinity;
  for (let k = 0; k < p.xs.length; k++) if (Math.abs(p.xs[k]) <= p.half * 0.1) crown = Math.min(crown, p.ws[k]);
  const sorted = [...p.ws].sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  return { crown, median, ratio: crown / median };
}

/**
 * Crown over median, the least a blending eye may show: settled eyes stay at 0.94 or above, and
 * where a ∪ and a ∩ cross the blend still bottoms out at 0.83, so this catches any regression.
 */
export const CROWN_PINCH = 0.82;

/** `EYE` of face/eye-sdf.ts after a draw: a ∩ or ∪ part way in, clear of all band and all arch */
export const archBlending = (e) => (e.up > 0.55 && e.up < 0.97) || (e.dn > 0.55 && e.dn < 0.97);
