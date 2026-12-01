/**
 * The robo pack's paintings: a blast, horns, a heap, a battery, a party blowout, and words.
 *
 * Same material as the rest of the layer — plain canvas 2D, round-capped strokes at the
 * brow's weight, filled roundRects, one path per idea, no allocation in a frame. If a shape in
 * this file looks unlike its neighbours in overlay-art.ts, overlay-props.ts or overlay-sky.ts,
 * that is a bug rather than a style.
 *
 * ## Colour
 *
 * `col` and `acc` arrive as **finished** rgba strings — the catalogue composes them with
 * `C(d.main, .95)` before the call — so nothing here re-derives a colour from an RGB. Grading
 * goes through `globalAlpha`, and every element grades against the `a` it was given. The one
 * colour that is not the theme's is `HOLLOW`, the frame's own dark (the same near-black
 * `drawGloom` fills with): the dark between two coils of a heap is an absence, not a mark.
 *
 * ## The grid
 *
 * 480 logical px over 64 columns is 7.5 px a cell, and a stroke under about 8 px does not
 * read as thin — it is absent. Every stroke below is 6 px at the very least (a frost spike's
 * weight, and only for texture that has a solid shape under it) and most are 9-13. The five
 * words are the sharpest case and have their own note on `WORD_GLYPHS`.
 */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** the frame's own ground — a socket, a tooth gap, a seam; see the note above */
const HOLLOW = 'rgba(6,10,14,.96)';
/** the inflated core inside a letter — see the note on `WORD_GLYPHS` */
const WORD_CORE = 'rgba(255,255,255,.9)';

/** smoothstep, for the beats that have to arrive rather than switch */
const ease = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p));

// ---- 🤯 the blast --------------------------------------------------------------------

/**
 * The cap of the mushroom, baked.
 *
 * Eleven lobes on a flattened ring plus one in the middle: their union is a lumpy cloud, and
 * a lumpy cloud is what separates an explosion from a circle at 64 columns. Baked at module
 * load because the *shape* never changes — only its boil does, and that is a per-frame
 * multiplier on the radius rather than a new set of numbers.
 */
const LOBES = 11;
const lobeX = new Float32Array(LOBES);
const lobeY = new Float32Array(LOBES);
const lobeR = new Float32Array(LOBES);

(function bakeBlast(): void {
  for (let i = 0; i < LOBES; i++) {
    const an = (i / LOBES) * TAU;
    /*
     * Wide and flat, and much flatter than a first pass had it.
     *
     * A cap on a ring of 0.86 × 0.44 with 0.4 lobes is 1.7 r tall, and there are only about
     * a hundred logical pixels between the top of the frame and the brow line — so at any
     * radius wide enough to read as an explosion the top third of it was off the frame. The
     * cap is 1.28 r **wide** for every 0.64 r tall now, which is both what fits and what a
     * mushroom cloud actually looks like.
     */
    lobeX[i] = Math.cos(an) * 1.28;
    lobeY[i] = Math.sin(an) * 0.3;
    // the radii alternate a little, which is what stops the union reading as one smooth blob
    lobeR[i] = 0.26 + 0.08 * ((i * 7) % 5) / 4;
  }
})();

/** debris chunks: a direction and a launch offset each, so they never fly in step */
const CHUNKS = 6;
const chunkA = new Float32Array(CHUNKS);
const chunkP = new Float32Array(CHUNKS);

(function bakeChunks(): void {
  for (let i = 0; i < CHUNKS; i++) {
    // fanned wide and shallow rather than up. Straight up is where the frame ends: there are
    // barely a hundred pixels over the brow line and anything thrown into them is thrown out
    // of the picture
    chunkA[i] = (-172 + i * 33) * DEG;
    chunkP[i] = (i * 0.37) % 1;
  }
})();

/**
 * The top of the head coming off. `(x, y)` is where it tears; the cloud boils above it.
 *
 * The tear is drawn in `col` and the cloud in `acc`, with a `col` core inside it — two
 * colours in one element, so the cloud has an inside at grid resolution instead of being one
 * accent-coloured slab.
 *
 * `r` sets the scale: the cap is 3.2 r wide and 1.3 r tall, and it is **clamped** to whatever
 * fits above `y` (see the first line of the body). At r 46 with the tear at y 44 the cap
 * spans about twenty cells across and seven down.
 */
export function drawBlast(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  phase: number,
  col: string,
  a: number,
  acc: string,
): void {
  /*
   * The cap reaches 1.16 r above the tear — 0.52 of offset, 0.3 of ring, 0.34 of lobe — and
   * the frame stops at y 0. A caller that asks for more gets the biggest cloud that fits
   * rather than a cloud with its top third outside the picture.
   *
   * The clamp is here rather than in the catalogue on purpose: the ratio is this drawing's
   * business and nobody registering an element should have to know it, and the first live
   * placement of this painter (a tear at y 44 with r 76) would have lost forty-five pixels of
   * cap off the top of the frame — silently, because a shape drawn at a negative y raises
   * nothing.
   */
  const rr = Math.min(r, (y + 10) / 1.16);
  const boil = Math.sin(phase * 5.2);
  const cy = y - rr * 0.52;

  c.save();

  // the smoke: four puffs drifting off the *ends* of the cap rather than off the top of it,
  // for the same reason the debris fans sideways — there is no frame above the cap to drift
  // into. In the cloud's own colour at half strength, so they read as the cloud thinning out;
  // in the theme's they read as four dark blobs sitting next to it
  c.globalAlpha = a * 0.72;
  c.fillStyle = acc;
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const t = (phase * 0.5 + i * 0.25) % 1;
    const side = i < 2 ? -1 : 1;
    const px = x + side * (rr * 1.05 + t * rr * 0.75);
    const py = cy - rr * 0.16 - t * rr * 0.34 + Math.sin(phase * 2.2 + i * 2) * rr * 0.06;
    const k = rr * (0.2 + t * 0.16);
    c.moveTo(px + k, py);
    c.arc(px, py, k, 0, TAU);
  }
  c.fill();

  /*
   * The tear, and it is a **line** rather than a palisade.
   *
   * This is the half of the element that makes it 🤯 rather than a firework: something says
   * the crown came off. Two shapes were tried for it and the montage settled it. A row of
   * filled triangles standing on the cut is a saw blade when it is drawn over the cloud and a
   * row of teeth hanging out of it when it is drawn under — either way the eye reads objects,
   * not damage. One thick zigzag across the crown reads as a break in a surface, which is what
   * a break in a surface looks like, and it costs one stroke.
   */
  c.globalAlpha = a;
  c.strokeStyle = col;
  c.lineWidth = 11;
  c.lineJoin = 'round';
  c.beginPath();
  const span = rr * 1.2;
  const step = (span * 2) / 7;
  c.moveTo(x - span, y + rr * 0.3);
  for (let i = 1; i <= 7; i++) {
    const up = i % 2 ? -1 : 1;
    c.lineTo(x - span + step * i, y + rr * 0.3 + up * rr * (0.14 + 0.05 * Math.sin(phase * 5 + i)));
  }
  c.stroke();

  // the cap: every lobe in one path, one fill
  c.fillStyle = acc;
  c.beginPath();
  for (let i = 0; i < LOBES; i++) {
    const k = lobeR[i] * (1 + 0.08 * Math.sin(phase * 4.1 + i * 1.7));
    const lx = x + lobeX[i] * rr;
    const ly = cy + lobeY[i] * rr;
    c.moveTo(lx + k * rr, ly);
    c.arc(lx, ly, k * rr, 0, TAU);
  }
  c.moveTo(x + rr * 1.1, cy);
  c.ellipse(x, cy, rr * 1.1, rr * 0.34, 0, 0, TAU);
  c.fill();

  // the core, in the other colour: a bright band lying along the cap rather than a ring of
  // specks in it. Three wide lobes read as an inside; four small ones read as dirt
  c.fillStyle = col;
  c.beginPath();
  for (let i = 0; i < 3; i++) {
    const lx = x + (i - 1) * rr * 0.6;
    const ly = cy + Math.sin(phase * 2.6 + i * 2.1) * rr * 0.05;
    const k = rr * (0.28 + 0.03 * boil - (i === 1 ? 0 : 0.05));
    c.moveTo(lx + k, ly);
    c.ellipse(lx, ly, k, k * 0.72, 0, 0, TAU);
  }
  c.fill();

  // the debris: chunks thrown clear, each on its own loop
  c.fillStyle = col;
  c.beginPath();
  for (let i = 0; i < CHUNKS; i++) {
    const t = (phase * 0.72 + chunkP[i]) % 1;
    const d = rr * (0.95 + t * 0.9);
    const px = x + Math.cos(chunkA[i]) * d;
    const py = y - rr * 0.25 + Math.sin(chunkA[i]) * d * 0.45 + t * t * rr * 0.5;
    const s = rr * 0.15 * (1 - t * 0.4);
    c.moveTo(px - s, py);
    c.lineTo(px, py - s);
    c.lineTo(px + s, py);
    c.lineTo(px, py + s);
    c.closePath();
  }
  c.fill();

  c.restore();
}

// ---- 😈 the horns --------------------------------------------------------------------

/**
 * Two horns off the crown. `(x, y)` is the crown's centre, `w` the span between the tips,
 * `h` how tall they stand.
 *
 * A filled wedge each, not a stroke: a horn is a solid, and its silhouette is the whole
 * gesture. The base is `w * 0.2` wide — at the size this is registered at that is about five
 * cells, and a horn narrower than three is a scratch.
 *
 * They twitch rather than sway. The pack's devil holds still and its horns do not, which is
 * the tell that something is wearing them.
 */
export function drawHorns(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  phase: number,
  col: string,
  a: number,
): void {
  const bw = w * 0.2;
  const twitch = Math.sin(phase * 2.6) * h * 0.06;

  c.save();
  c.globalAlpha = a;
  c.fillStyle = col;
  c.beginPath();
  for (let s = -1; s <= 1; s += 2) {
    const bx = x + s * w * 0.3;
    const tx = bx + s * (h * 0.46 + twitch * s);
    const ty = y - h;
    c.moveTo(bx + s * bw * 0.5, y + 4);
    c.quadraticCurveTo(bx + s * bw * 1.6, y - h * 0.5, tx, ty);
    c.quadraticCurveTo(bx + s * bw * 0.1, y - h * 0.56, bx - s * bw * 0.5, y + 4);
    c.closePath();
  }
  c.fill();

  // two growth rings near the base, and only near the base. Spread up the whole horn they
  // banded it into a striped wedge that reads as a fin; kept to the bottom third they say
  // "horn" and leave the point clean, which is the half of the silhouette that carries it
  c.globalAlpha = a * 0.5;
  c.strokeStyle = HOLLOW;
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.beginPath();
  for (let s = -1; s <= 1; s += 2) {
    const bx = x + s * w * 0.3;
    for (let i = 1; i <= 2; i++) {
      const t = i * 0.16;
      c.moveTo(bx - s * bw * 0.42 + s * h * 0.3 * t, y - h * 0.95 * t);
      c.lineTo(bx + s * bw * 0.56 + s * h * 0.3 * t, y - h * 0.82 * t);
    }
  }
  c.stroke();

  c.restore();
}

// ---- 💩 the heap ---------------------------------------------------------------------

/**
 * Three tiers: centre offset, half-width and half-height, all as fractions of `s`.
 *
 * The widths step hard — 0.52, 0.33, 0.18 rather than an even taper. An even taper of three
 * ellipses is a cone, and a cone with a curl on it is a Christmas tree, which is what the
 * first montage of this element showed. A heap is a wide flat base with something much
 * smaller balanced on it.
 */
const TIER_Y = [0.31, 0.04, -0.2] as const;
const TIER_W = [0.52, 0.33, 0.18] as const;
const TIER_H = [0.15, 0.13, 0.115] as const;

/**
 * A heap, in three tiers. `(x, y)` is its centre and `s` its total height.
 *
 * No word on it. The pack writes one across this sticker; the product's face does not swear,
 * and that call is the owner's and is recorded in the brief rather than here.
 *
 * The seams between the tiers are `HOLLOW` arcs rather than a change of fill: three ellipses
 * in one colour are one blob at 64 columns, and two cells of dark between them are three
 * coils. Same trick as the tooth gaps above, for the same reason.
 */
export function drawPoop(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  phase: number,
  col: string,
  a: number,
): void {
  c.save();
  c.globalAlpha = a;
  c.fillStyle = col;
  c.lineCap = 'round';
  c.lineJoin = 'round';

  c.beginPath();
  for (let i = 0; i < 3; i++) {
    // each tier settles at its own rate: a heap is soft, and softness is the tiers not
    // breathing in step
    const k = 1 + 0.035 * Math.sin(phase * 1.6 + i * 1.9);
    c.moveTo(x + s * TIER_W[i] * k, y + s * TIER_Y[i]);
    c.ellipse(x, y + s * TIER_Y[i], s * TIER_W[i] * k, s * TIER_H[i], 0, 0, TAU);
  }
  c.fill();

  // the curl on top, and it has to be thick: this is the one line that says which way up
  c.strokeStyle = col;
  c.lineWidth = Math.max(9, s * 0.11);
  c.beginPath();
  c.moveTo(x - s * 0.07, y - s * 0.31);
  c.quadraticCurveTo(x + s * 0.13, y - s * 0.42, x + s * 0.03, y - s * 0.46);
  c.stroke();

  // the seams. Full strength and 9 px: they are the only thing between three coils and one
  // blob once the grid has flattened the fill, so they are structure rather than shading
  c.globalAlpha = a * 0.92;
  c.strokeStyle = HOLLOW;
  c.lineWidth = 9;
  c.beginPath();
  for (let i = 0; i < 2; i++) {
    const sy = y + s * (TIER_Y[i] + TIER_Y[i + 1]) * 0.5 - s * 0.01;
    const sw = s * TIER_W[i + 1] * 1.18;
    c.moveTo(x - sw, sy);
    c.quadraticCurveTo(x, sy + s * 0.08, x + sw, sy);
  }
  c.stroke();

  // two wisps rising off it, faint. They are the element's only travel, and without them a
  // heap on a 60 fps display is a still image
  c.globalAlpha = a * 0.3;
  c.strokeStyle = col;
  c.lineWidth = 6;
  c.beginPath();
  for (let i = 0; i < 2; i++) {
    const t = (phase * 0.4 + i * 0.5) % 1;
    const wx = x + (i ? 1 : -1) * s * 0.26;
    const wy = y - s * 0.48 - t * s * 0.4;
    c.moveTo(wx, wy);
    c.quadraticCurveTo(wx + Math.sin(phase * 2 + i * 2) * s * 0.12, wy - s * 0.14, wx, wy - s * 0.26);
  }
  c.stroke();

  c.restore();
}

// ---- 😴 the battery ------------------------------------------------------------------

/**
 * A battery with a charge in it. `(x, y)` is its centre, `w`/`h` the cell's body, `level`
 * 0..1 the charge.
 *
 * **Low is `acc`, healthy is `col`, and the bolt is always the other one.** The pack's dead
 * battery is red on a display with no red in it unless the theme brought one, so "the alarm
 * colour" is spelled `acc` for the same reason the spew's green is. Swapping the bolt to the
 * unused colour guarantees it is visible against the shell whichever way round that lands.
 *
 * The bar has a floor of 12 px. A charge of 3 % is arithmetically a 2 px sliver and visually
 * an empty battery, and an empty battery and a nearly-empty one have to be different
 * pictures — otherwise the parameter does not exist.
 */
export function drawBattery(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  level: number,
  phase: number,
  col: string,
  a: number,
  acc: string,
): void {
  const lv = level < 0 ? 0 : level > 1 ? 1 : level;
  const low = lv <= 0.3;
  const shell = low ? acc : col;
  const spark = low ? col : acc;
  const hw = w / 2;
  const hh = h / 2;
  // a dying cell blinks; a healthy one does not, and that is the whole read at a glance
  const blink = low ? 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(phase * 4.2)) : 1;

  c.save();
  c.globalAlpha = a * blink;
  c.strokeStyle = shell;
  c.fillStyle = shell;
  c.lineJoin = 'round';
  c.lineCap = 'round';

  // the shell
  c.lineWidth = 10;
  c.beginPath();
  c.roundRect(x - hw, y - hh, w, h, h * 0.24);
  c.stroke();

  // the terminal
  c.beginPath();
  c.roundRect(x + hw + 3, y - h * 0.17, w * 0.07, h * 0.34, 5);
  c.fill();

  // the charge
  if (lv > 0.001) {
    const inner = w - 30;
    const bw = Math.max(12, inner * lv);
    c.beginPath();
    c.roundRect(x - hw + 15, y - hh + 15, bw, h - 30, 5);
    c.fill();
  }

  // the bolt, pulsing: the battery's only motion when the charge is full
  c.globalAlpha = a * (0.72 + 0.28 * (0.5 + 0.5 * Math.sin(phase * 2.4)));
  c.fillStyle = spark;
  const bh = h * 0.38;
  const bwd = w * 0.11;
  c.beginPath();
  c.moveTo(x + bwd * 0.5, y - bh);
  c.lineTo(x - bwd, y + bh * 0.16);
  c.lineTo(x - bwd * 0.1, y + bh * 0.16);
  c.lineTo(x - bwd * 0.5, y + bh);
  c.lineTo(x + bwd, y - bh * 0.2);
  c.lineTo(x + bwd * 0.1, y - bh * 0.2);
  c.closePath();
  c.fill();

  c.restore();
}

// ---- 🥳 the blowout ------------------------------------------------------------------

const COIL_N = 20;
const coilX = new Float32Array(COIL_N + 1);
const coilY = new Float32Array(COIL_N + 1);
const coilNx = new Float32Array(COIL_N + 1);
const coilNy = new Float32Array(COIL_N + 1);

/**
 * The paper horn, unrolling. `(x, y)` is the mouthpiece, `s` the tube's length.
 *
 * The whole element is one centreline whose **curvature is the animation**: at `u` 1 it is
 * straight and at `u` 0 it coils into a spiral, and because the arc length is constant the
 * paper is conserved — it rolls up rather than shrinking, which is what a blowout does and
 * what a scaling sprite conspicuously does not.
 *
 * Drawn as a filled ribbon between two offset edges — one fill for the tube, one for the
 * spots — rather than twenty strokes of varying width. The taper stops at a 9 px waist: a
 * paper horn really does taper to a point, and a point is nothing at all here.
 */
export function drawPartyHorn(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  phase: number,
  col: string,
  a: number,
  acc: string,
): void {
  // the blow: out fast, held, drawn back slowly, once every 2 s
  const t = (phase / 2) % 1;
  const u = t < 0.18 ? ease(t / 0.18) : t < 0.56 ? 1 : 1 - ease((t - 0.56) / 0.44);

  const step = s / COIL_N;
  let ang = -14 * DEG;
  let px = x;
  let py = y;
  for (let i = 0; i <= COIL_N; i++) {
    coilX[i] = px;
    coilY[i] = py;
    // the normal, for the ribbon's two edges
    coilNx[i] = -Math.sin(ang);
    coilNy[i] = Math.cos(ang);
    const p = i / COIL_N;
    /*
     * Curvature grows along the tube, so the tail curls tighter than the throat — a circle
     * of constant curvature lies exactly on top of itself after one turn and reads as a ring.
     *
     * 0.32 and not the 0.62 the first pass used, and the reason is the grid rather than
     * taste: the coil's radius is one step over the turn per step, so at 0.62 the last
     * quarter of the tube wound at a **6 px** radius. That is under a cell, so the rolled-up
     * horn collapsed into a dot and the element measured 37 lit cells against 55 unrolled.
     * At 0.32 the tightest radius is about twelve pixels — a loop with a hole in it — and the
     * whole tube still makes one and a quarter turns, which is what a blowout does.
     */
    ang += (1 - u) * 0.32 * (0.35 + 1.65 * p);
    px += Math.cos(ang) * step;
    py += Math.sin(ang) * step;
  }

  c.save();
  c.globalAlpha = a;
  c.fillStyle = col;
  c.beginPath();
  for (let i = 0; i <= COIL_N; i++) {
    const hwd = Math.max(4.6, s * (0.085 - 0.045 * (i / COIL_N)));
    const ex = coilX[i] + coilNx[i] * hwd;
    const ey = coilY[i] + coilNy[i] * hwd;
    if (i === 0) c.moveTo(ex, ey);
    else c.lineTo(ex, ey);
  }
  for (let i = COIL_N; i >= 0; i--) {
    const hwd = Math.max(4.6, s * (0.085 - 0.045 * (i / COIL_N)));
    c.lineTo(coilX[i] - coilNx[i] * hwd, coilY[i] - coilNy[i] * hwd);
  }
  c.closePath();
  c.fill();

  // the spots, and the mouthpiece: the accent's whole job here
  c.fillStyle = acc;
  c.beginPath();
  for (let i = 2; i < COIL_N; i += 3) {
    const r = Math.max(4.5, s * (0.05 - 0.022 * (i / COIL_N)));
    c.moveTo(coilX[i] + r, coilY[i]);
    c.arc(coilX[i], coilY[i], r, 0, TAU);
  }
  c.fill();

  c.beginPath();
  c.ellipse(x, y, s * 0.055, s * 0.1, -14 * DEG, 0, TAU);
  c.fill();

  c.restore();
}

// ---- the words -----------------------------------------------------------------------

export type RoboWord = 'OK' | 'HI' | 'NO' | '+1' | '100';

/**
 * A stroke font of nine glyphs — the only nine these five words need.
 *
 * **Not `fillText`, and the reason is measured rather than aesthetic.** overlay-sky.ts:1160
 * records what happened to the '?' when it was a glyph: a monospace mark at 26-72 px has 3-8
 * px strokes, the grid samples at 7.5 logical px a cell, and the whole mark lit two and a half
 * cells on a live 64-column face. A word is the same problem five times over, so the words are
 * geometry: round-capped polylines and ellipses at **0.30 em**, which at the cap height these
 * are drawn at is a stroke four to five cells wide. That is also, not coincidentally, what
 * makes them look like the pack's — its letters are fat rounded bubbles, and a fat rounded
 * bubble is what a round-capped stroke at a third of the cap height draws.
 *
 * One table, not five drawing functions. The catalogue's own note on `overlays.ts` says it
 * plainly: the second instance of a kind written as its own function has drifted apart in
 * line weight inside a week — and a word is nothing *but* line weight.
 *
 * The box is an em: x and y run -0.5..0.5 about the glyph's centre, cap height 1. Ops are
 * flat number rows so a frame reads them without allocating: `0` is a polyline of x,y pairs,
 * `1` is an ellipse cx,cy,rx,ry.
 */
interface Glyph {
  /** advance width in em, stroke included */
  adv: number;
  ops: readonly (readonly number[])[];
}

const WORD_GLYPHS = {
  O: { adv: 0.9, ops: [[1, 0, 0, 0.3, 0.345]] },
  K: {
    adv: 0.88,
    ops: [
      [0, -0.3, -0.345, -0.3, 0.345],
      [0, -0.26, 0.02, 0.28, -0.345],
      [0, -0.26, -0.02, 0.28, 0.345],
    ],
  },
  H: {
    adv: 0.86,
    ops: [
      [0, -0.28, -0.345, -0.28, 0.345],
      [0, 0.28, -0.345, 0.28, 0.345],
      [0, -0.28, 0, 0.28, 0],
    ],
  },
  // lowercase, because the pack writes "Hi" and not "HI" — and the dot comes free from the
  // round cap on a zero-length stroke
  i: {
    adv: 0.36,
    ops: [
      [0, 0, -0.06, 0, 0.345],
      [0, 0, -0.3, 0.002, -0.3],
    ],
  },
  N: { adv: 0.88, ops: [[0, -0.29, 0.345, -0.29, -0.345, 0.29, 0.345, 0.29, -0.345]] },
  plus: {
    adv: 0.94,
    ops: [
      [0, -0.32, 0, 0.32, 0],
      [0, 0, -0.32, 0, 0.32],
    ],
  },
  one: { adv: 0.62, ops: [[0, -0.2, -0.16, 0.06, -0.345, 0.06, 0.345]] },
} as const satisfies Record<string, Glyph>;

type GlyphKey = keyof typeof WORD_GLYPHS;

/**
 * The five words, as glyph rows, plus which colour each is set in.
 *
 * `accent` follows the pack: OK, Hi and +1 are the theme's own colour, NO and 100 the accent.
 * A refusal and a top mark in the other colour is the pack's reading and it costs nothing —
 * and it means two words are never mistaken for each other at a glance in a montage.
 */
const WORDS: Record<RoboWord, { g: readonly GlyphKey[]; accent: boolean }> = {
  OK: { g: ['O', 'K'], accent: false },
  HI: { g: ['H', 'i'], accent: false },
  NO: { g: ['N', 'O'], accent: true },
  '+1': { g: ['plus', 'one'], accent: false },
  // the pack's zeros are round bubbles, so a 0 is an O and there is no ninth glyph
  '100': { g: ['one', 'O', 'O'], accent: true },
};

/** space between glyphs, in em */
const TRACK = 0.1;
/** the frame's own margin: a word wider than this is scaled to fit rather than clipped */
const WORD_MAX_W = 432;

function wordEm(w: RoboWord): number {
  const row = WORDS[w].g;
  let em = TRACK * (row.length - 1);
  for (let i = 0; i < row.length; i++) em += WORD_GLYPHS[row[i]].adv;
  return em;
}

function strokeWord(c: CanvasRenderingContext2D, w: RoboWord, k: number): void {
  const row = WORDS[w].g;
  let pen = -(wordEm(w) / 2) * k;
  c.beginPath();
  for (let n = 0; n < row.length; n++) {
    const g = WORD_GLYPHS[row[n]];
    const cx = pen + (g.adv / 2) * k;
    for (let o = 0; o < g.ops.length; o++) {
      const op = g.ops[o];
      if (op[0] === 1) {
        c.moveTo(cx + (op[1] + op[3]) * k, op[2] * k);
        c.ellipse(cx + op[1] * k, op[2] * k, op[3] * k, op[4] * k, 0, 0, TAU);
      } else {
        c.moveTo(cx + op[1] * k, op[2] * k);
        for (let p = 3; p < op.length; p += 2) c.lineTo(cx + op[p] * k, op[p + 1] * k);
      }
    }
    pen += (g.adv + TRACK) * k;
  }
  c.stroke();
}

/**
 * One of the five words, across the frame. `(x, y)` is its centre and `size` its cap height
 * in logical pixels — so `size` 120 is sixteen grid cells of letter.
 *
 * It breathes rather than sits: the pack's word stickers punch from 85 % to 115 % over their
 * loop, and a static word on a 60 fps face reads as a frozen frame. Kept to ±4 %, because the
 * face underneath is still acting and a word bouncing over it fights for the same attention.
 *
 * A white core is stroked inside the letter at 40 % of its weight. On the grid that lifts the
 * middle of every limb a shade above its edge, which is the whole of what makes the pack's
 * letters look inflated rather than drawn.
 */
export function drawWord(
  c: CanvasRenderingContext2D,
  word: RoboWord,
  x: number,
  y: number,
  size: number,
  phase: number,
  col: string,
  a: number,
  acc: string,
): void {
  const pulse = 1 + 0.04 * Math.sin(phase * 3.2);
  const em = wordEm(word);
  // never off the edge: a caller asking for a size the frame cannot hold gets the biggest one
  // it can, rather than two letters and a guess
  const fit = Math.min(1, WORD_MAX_W / (em * size));
  const k = size * fit * pulse;

  c.save();
  c.translate(x, y);
  c.rotate(Math.sin(phase * 1.7) * 1.4 * DEG);
  c.globalAlpha = a;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = WORDS[word].accent ? acc : col;
  c.lineWidth = k * 0.3;
  strokeWord(c, word, k);

  c.globalAlpha = a * 0.34;
  c.strokeStyle = WORD_CORE;
  c.lineWidth = k * 0.12;
  strokeWord(c, word, k);

  c.restore();
}
