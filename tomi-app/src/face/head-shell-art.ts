/**
 * The fifteen head shells, drawn.
 *
 * A shell is a *body around the face*, never a replacement for it: the eyes, the brows, the
 * mouth, the overlays and the particles keep being drawn on top and keep working. So what is
 * in this file is a frame with a hole in it, and the hole is the only thing that matters
 * about the geometry.
 *
 * ## One table, four primitives — not fifteen drawing functions
 *
 * The wardrobe next door (`overlay-worn.ts`) already learned this: seven hats are seven rows
 * of `HATS` and one `drawHat`, because "if the second member of a family is written as its own
 * drawing function, within a week they have drifted apart in line weight". Fifteen shells is
 * where that goes wrong five times harder, so a shell here is a row of `SPECS` and the
 * silhouette work is done by two body primitives — `panelPath` (a rounded box with independent
 * top/bottom radii, a taper and one of three hems) and `lobesPath` (a ring of overlapping
 * circles) — plus two appendage primitives, `ears` and `spikes`.
 *
 * Fourteen of the fifteen are `panelPath` with different numbers. The four that look least like
 * a box still are one: the drop is a panel with a wobble and a single centred blade, the slime
 * is a panel with a travelling wave along its hem, the ghost is a panel with a scalloped one,
 * the star is a panel wearing eight spikes. Only the cloud needed a second outline, because a
 * cumulus is a union of discs and no rounded box reaches it.
 *
 * **The star is the one that did not fit, and the reason is arithmetic rather than taste.** A
 * real five-point star cannot be drawn around this face at all: the keep-out box is 220 x 175
 * inside a 480 x 270 frame, so a star whose notches clear the box needs an inner radius within
 * 9% of its outer one — which is a decagon, not a star. It is therefore a panel wearing eight
 * spikes, which is a star *badge*: the arms live in the corners and the side margins, the only
 * places with room for them.
 *
 * ## The keep-out box, and why the body is drawn with a hole rather than clipped
 *
 * Nothing opaque may land in x 130..350, y 40..215 — the eyes reach x 344 and span y 53..157,
 * the mouth is below them, and the glow pass will bleed the teal outline of the face *through*
 * any opaque fill laid on top. "Draw the body and cut a window in it" is therefore not a figure
 * of speech: `WIN` is subtracted from every path in this file, and the window is what you see
 * the face through.
 *
 * The subtraction is a **clip**, set once per frame and covering all three passes:
 * `keepOut` clips to the whole frame minus the window, so nothing any pass draws can reach the
 * face however the shapes inside it are arranged.
 *
 * It was first written as a winding subtraction — every subpath clockwise, the window
 * counter-clockwise, one `fill()` — and that is wrong in two ways at once, both of which the
 * sheet caught and neither of which is visible by reading. A lone counter-clockwise window has
 * winding −1, which `nonzero` counts as *inside*, so any pass whose own shapes did not already
 * cover the window filled it solid: five robots, painting the face over with their trim. And
 * where two additive shapes overlap — an ear on a head, a spike on a panel, a cloud's lobe on
 * its own body — the winding is 2, so subtracting 1 leaves 1 and the overlap survived inside
 * the window. A clip has neither failure mode and costs one path a frame.
 *
 * The shapes are still all emitted clockwise (see `triCW`), because that part was never about
 * the window: two additive subpaths of opposite winding cancel each other under `nonzero`, so a
 * mirrored ear drawn the natural way would punch a hole in the head it overlaps.
 *
 * `WIN_R` is 10 and that number is measured, not chosen: the grid is 64 columns, 7.5 logical px
 * a cell, and the cell nearest the keep-out corner spans x 127.5..135, y 37.5..45. For the
 * window to swallow that whole cell its corner radius has to be under 12. At the 20 the corner
 * looked better at, a sliver of body survived in the corner cell and lit it — arithmetically
 * tiny, and a violation all the same.
 *
 * ## Sizes
 *
 * Same grid, same rule as the rest of the layer: **a stroke thinner than about 8 px does not
 * exist**, and an ear 6 px wide is not a small ear, it is a missing one. Every ear here is at
 * least 30 px across, every spike at least 40 px long, and the whiskers are drawn at the brush's
 * own `lineWidth` of 9. The head's working space is roughly y 20..250; ears go *outward* into
 * the side margins rather than up, because there are only 34 px above the window and hats
 * already occupy y 32..46.
 *
 * ## Colour and motion
 *
 * Two colours arrive and no others are invented: a third hue that suits NEON is wrong in half
 * the themes. Body, bevel and trim differ by **alpha and weight**, the way `accTrim` does in
 * `overlay-worn.ts`. The body is deliberately dim (0.44) — the blanket in that file had to come
 * down from 0.88 for exactly this reason, and a shell is a bigger shape than a blanket.
 *
 * `breath` is consumed as a *shape* input only. The hooks in `face.ts` sit inside the transform
 * that already translates the whole face by `breathY()`, so the shell is riding the breath
 * before this file runs; adding a second vertical offset here would give one head two
 * respiration clocks, which is visible without being explicable.
 *
 * No `shadowBlur`, no gradients, no allocation: this runs 60 times a second. Measured on the
 * reference machine at **0.012-0.020 ms a frame** for the heaviest rows (slime, cloud), against
 * a 16.7 ms budget — one clip, one to three fills, and between 60 and 100 path segments.
 */

type Ctx = CanvasRenderingContext2D;

export type ShellId =
  | 'bot_classic'
  | 'bot_visor'
  | 'bot_dome'
  | 'bot_boxy'
  | 'bot_capsule'
  | 'cat'
  | 'bear'
  | 'bunny'
  | 'fox'
  | 'frog'
  | 'droplet'
  | 'slime'
  | 'star'
  | 'ghost'
  | 'cloud';

export interface ShellArt {
  /** behind the face: body, ears, outline */
  back(c: Ctx, s: ShellFrame): void;
  /** in front of the face: whiskers, a glint, a rim — may be absent */
  front?(c: Ctx, s: ShellFrame): void;
}

export interface ShellFrame {
  /** seconds since the shell appeared — for its own animation */
  t: number;
  /**
   * 0..1 — breathing, already computed by the frame; **1 is fully inhaled**.
   *
   * That sense is not a choice: it is `breathK()` raw, the same curve the head and the mouth
   * ride, and matches the sign of `breathY()`. Inverting it here to read more naturally would
   * put a second respiration clock on one face — the bug `face.ts` warns about, and one you
   * see immediately without being able to say what is wrong.
   */
  breath: number;
  /** 0..1 — how asleep the face is; ears may fall */
  sleep: number;
  /** the theme's main colour */
  col: string;
  /** the theme's accent colour */
  acc: string;
  /** 0..1 — fades in when the setting changes */
  a: number;
}

const TAU = Math.PI * 2;

/** module constant: a two-element array allocated 60 times a second is 60 allocations for nothing */
const SIDES: readonly (-1 | 1)[] = [-1, 1];

// ---- the window the face is seen through -----------------------------------------------

const WIN_X = 124;
const WIN_Y = 34;
const WIN_W = 232;
const WIN_H = 187;
/** see the header: 10 is the largest radius that leaves the corner grid cell fully clear */
const WIN_R = 10;

/**
 * The window, traced counter-clockwise so that a clip built from it is *frame minus window*.
 *
 * Written out with `arc` rather than as a negative-width `roundRect`: the direction a
 * `roundRect` takes with a negative extent is a corner of the spec nothing else in this
 * codebase leans on, and the whole keep-out guarantee rests on this path's winding.
 */
function holeWindow(c: Ctx): void {
  const x = WIN_X;
  const y = WIN_Y;
  const w = WIN_W;
  const h = WIN_H;
  const r = WIN_R;
  c.moveTo(x + w - r, y);
  c.lineTo(x + r, y);
  c.arc(x + r, y + r, r, -Math.PI / 2, Math.PI, true);
  c.lineTo(x, y + h - r);
  c.arc(x + r, y + h - r, r, Math.PI, Math.PI / 2, true);
  c.lineTo(x + w - r, y + h);
  c.arc(x + w - r, y + h - r, r, Math.PI / 2, 0, true);
  c.lineTo(x + w, y + r);
  c.arc(x + w - r, y + r, r, 0, -Math.PI / 2, true);
  c.closePath();
}

/**
 * Everything but the window, as a clip. The frame rectangle is generous on every side so a
 * shell that runs off the edge is cut by the canvas rather than by this.
 */
function keepOut(c: Ctx): void {
  c.beginPath();
  c.rect(-60, -60, 600, 390);
  holeWindow(c);
  c.clip();
}

/**
 * The bevel: a band hugging the outside of the window, stroked once.
 *
 * Offset outward by half its own weight so not one pixel of it falls inside the window — the
 * obvious `stroke` of the window path itself would put half the band in the keep-out box.
 */
function bevelPath(c: Ctx, wdt: number): void {
  const k = wdt / 2;
  c.roundRect(WIN_X - k, WIN_Y - k, WIN_W + wdt, WIN_H + wdt, WIN_R + k);
}

// ---- shared primitives ------------------------------------------------------------------

/**
 * A triangle, always clockwise.
 *
 * Mirroring a shape across the centre line reverses its winding, so the left ear of every
 * animal would arrive counter-clockwise and *subtract itself* from the head it overlaps. The
 * signed area is two multiplies; getting this wrong is a hole in a head.
 */
function triCW(c: Ctx, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
  c.moveTo(ax, ay);
  if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= 0) {
    c.lineTo(bx, by);
    c.lineTo(cx, cy);
  } else {
    c.lineTo(cx, cy);
    c.lineTo(bx, by);
  }
  c.closePath();
}

/**
 * A tapering limb, stamped as overlapping discs along a line.
 *
 * A capsule outline would be four segments whose direction — and therefore whose winding —
 * depends on which way the limb points. Discs are clockwise wherever they land, so the mirrored
 * ear needs no special case. Twelve stamps over a 139 px ear leave 13 px between centres against
 * radii of 13..24 — eight left visible scallops down the edge and the rabbit came out crinkled.
 */
function stampLine(c: Ctx, x0: number, y0: number, x1: number, y1: number, r0: number, r1: number): void {
  const N = 11;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const r = r0 + (r1 - r0) * f;
    const x = x0 + (x1 - x0) * f;
    const y = y0 + (y1 - y0) * f;
    c.moveTo(x + r, y);
    c.arc(x, y, r, 0, TAU);
  }
}

// ---- body: the panel --------------------------------------------------------------------

type Hem = 'flat' | 'scallop' | 'wave';

interface BodySpec {
  kind: 'panel' | 'lobes';
  /** width at the top edge */
  w: number;
  h: number;
  /** y of the top edge */
  top: number;
  /** bottom width as a fraction of the top: <1 is a chin, >1 a flare */
  tb: number;
  /** corner radii, top and bottom */
  rt: number;
  rb: number;
  hem?: Hem;
  /** hem amplitude and lobe count */
  hemA?: number;
  hemN?: number;
  /** sideways wobble of the whole outline, px */
  wob?: number;
  /** drips hanging off the hem */
  drip?: number;
  /** lobes only: ring radii, centre and disc size */
  rx?: number;
  ry?: number;
  cy?: number;
  n?: number;
  r0?: number;
  r1?: number;
}

/**
 * Half-width of a panel at height `y`.
 *
 * The taper is a straight lerp and the corners are circular insets, which is what lets one
 * function be a CRT box (`rt` 6), a bear's skull (`rt` 84) and a lying capsule (`rt` = h/2).
 * The two corner terms are independent: no shell here is short enough for both to bite at the
 * same height, and the capsule — where they meet exactly at the waist — touches neither.
 */
function halfW(b: BodySpec, y: number): number {
  const u = (y - b.top) / b.h;
  let hw = (b.w / 2) * (1 - u) + ((b.w * b.tb) / 2) * u;
  const dt = y - b.top;
  if (dt < b.rt) hw -= b.rt - Math.sqrt(Math.max(0, b.rt * b.rt - (b.rt - dt) * (b.rt - dt)));
  const db = b.top + b.h - y;
  if (db < b.rb) hw -= b.rb - Math.sqrt(Math.max(0, b.rb * b.rb - (b.rb - db) * (b.rb - db)));
  return hw;
}

/**
 * Samples a side of `panelPath` takes — one point every ten pixels, well under a cell.
 */
const SHELL_PANEL_SAMPLES = 24;

/**
 * The panel outline, clockwise: right edge down, hem across, left edge up, top edge home.
 *
 * Sampled rather than built from arcs because the wobble, the taper and the three hems all
 * want to perturb the same curve, and a sampled edge lets them compose instead of each needing
 * its own path builder. `SHELL_PANEL_SAMPLES` samples a side is one point every ten pixels —
 * well under a cell.
 */
function panelPath(c: Ctx, b: BodySpec, s: ShellFrame): void {
  const N = SHELL_PANEL_SAMPLES;
  const bot = b.top + b.h;
  // the wobble is written out at each use rather than closed over: a helper arrow here is one
  // allocation per shell per frame, which is the sort of litter this layer is careful about
  const wob = (b.wob ?? 0) * (1 - 0.5 * s.sleep);
  const ph = s.t * 1.9;

  c.moveTo(240 + halfW(b, b.top) + wob * Math.sin(b.top * 0.045 + ph), b.top);
  for (let i = 1; i <= N; i++) {
    const y = b.top + (b.h * i) / N;
    c.lineTo(240 + halfW(b, y) + wob * Math.sin(y * 0.045 + ph), y);
  }

  const botOff = wob * Math.sin(bot * 0.045 + ph);
  const hemR = 240 + halfW(b, bot) + botOff;
  const hemL = 240 - halfW(b, bot) - botOff;
  const hem = b.hem ?? 'flat';
  if (hem !== 'flat') {
    const M = 20;
    const amp = b.hemA ?? 14;
    const lobes = b.hemN ?? 5;
    for (let k = 1; k < M; k++) {
      const f = k / M;
      // both hems vanish at the ends so the corners of the panel stay where the sides left
      // them; the wave also travels, which is the whole difference between a slime and a ghost
      const dy =
        hem === 'scallop'
          ? amp * Math.sin(f * lobes * Math.PI)
          : amp * Math.sin(f * lobes * Math.PI + s.t * 2.2) * Math.sin(f * Math.PI);
      c.lineTo(hemR + (hemL - hemR) * f, bot + dy);
    }
  }

  for (let i = N; i >= 0; i--) {
    const y = b.top + (b.h * i) / N;
    c.lineTo(240 - halfW(b, y) - wob * Math.sin(y * 0.045 + ph), y);
  }
  c.closePath();

  if (b.drip) {
    for (let k = 0; k < b.drip; k++) {
      const f = (k + 0.5) / b.drip;
      const x = hemL + (hemR - hemL) * f;
      const y = bot + 16 + 9 * Math.sin(s.t * 1.6 + k * 2.1);
      const r = 13 + 3 * Math.sin(s.t * 1.1 + k);
      c.moveTo(x + r, y);
      c.arc(x, y, r, 0, TAU);
    }
  }
}

/**
 * A cumulus: a ring of overlapping discs with the space between them filled.
 *
 * Fifteen discs and not ten, which is a spacing measurement rather than a preference: equal
 * angular steps round an ellipse are widest at the top and bottom, and at ten the smallest
 * pair of neighbours up there stopped touching and the cloud came apart into beads.
 */
function lobesPath(c: Ctx, b: BodySpec, s: ShellFrame): void {
  const n = b.n ?? 15;
  const rx = b.rx ?? 172;
  const ry = b.ry ?? 118;
  const cy = b.cy ?? 132;
  const puff = 1 + 0.03 * (s.breath - 0.5);
  c.ellipse(240, cy, rx, ry, 0, 0, TAU);
  for (let k = 0; k < n; k++) {
    const an = (k / n) * TAU;
    const x = 240 + rx * Math.cos(an);
    const y = cy + ry * Math.sin(an);
    const r = ((b.r0 ?? 46) + (b.r1 ?? 7) * Math.sin(k * 2.3)) * puff;
    c.moveTo(x + r, y);
    c.arc(x, y, r, 0, TAU);
  }
}

// ---- appendages -------------------------------------------------------------------------

interface EarSpec {
  kind: 'tri' | 'round' | 'long';
  /** base centre, as an outward offset from x 240 */
  x: number;
  y: number;
  /** half the base width, or the radius of a round ear, or the thickness of a long one */
  w: number;
  /** tip, relative to the base centre; outward is positive */
  tx: number;
  ty: number;
  /** an inner tuft in the accent colour */
  tuft?: boolean;
  /** how far the tip swings with the breath, px */
  sway?: number;
  /** how far the tip falls asleep, px */
  droop?: number;
}

function earTip(e: EarSpec, s: ShellFrame, side: -1 | 1): { x: number; y: number } {
  const sw = (e.sway ?? 0) * (s.breath - 0.5) * 2;
  const dr = (e.droop ?? 0) * s.sleep;
  tipScratch.x = 240 + side * (e.x + e.tx + sw);
  tipScratch.y = e.y + e.ty + dr;
  return tipScratch;
}
/** one scratch object, so a pair of ears costs no allocation */
const tipScratch = { x: 0, y: 0 };

function ears(c: Ctx, e: EarSpec, s: ShellFrame): void {
  const dr = (e.droop ?? 0) * s.sleep;
  for (const side of SIDES) {
    const bx = 240 + side * e.x;
    const t = earTip(e, s, side);
    if (e.kind === 'round') {
      c.moveTo(bx + e.w, e.y + dr * 0.5);
      c.arc(bx, e.y + dr * 0.5, e.w, 0, TAU);
    } else if (e.kind === 'long') {
      stampLine(c, bx, e.y, t.x, t.y, e.w, e.w * 0.55);
    } else {
      triCW(c, bx - side * e.w, e.y, bx + side * e.w, e.y, t.x, t.y);
    }
  }
}

/** The inner triangle of a tufted ear, in the accent — a fox's ear against a cat's. */
function earTufts(c: Ctx, e: EarSpec, s: ShellFrame): void {
  for (const side of SIDES) {
    const bx = 240 + side * e.x;
    const t = earTip(e, s, side);
    const ax = bx - side * e.w;
    const bx2 = bx + side * e.w;
    const k = 0.34;
    triCW(
      c,
      ax + (t.x - ax) * k,
      e.y + (t.y - e.y) * k,
      bx2 + (t.x - bx2) * k,
      e.y + (t.y - e.y) * k,
      t.x + (bx - t.x) * 0.22,
      t.y + (e.y - t.y) * 0.22,
    );
  }
}

interface SpikeSpec {
  n: number;
  /** base ellipse — inscribed in the panel, so the bases sit inside the body */
  rx: number;
  ry: number;
  cy: number;
  /** tip ellipse, clamped to the frame rather than to a radius: 480 x 270 is not square */
  tx: number;
  ty: number;
  /** half the angular width of a spike, radians */
  half: number;
}

/**
 * How much a spike's tip breathes outward, as a fraction of its own length.
 */
const SHELL_SPIKE_PUFF = 0.035;

function spikes(c: Ctx, sp: SpikeSpec, s: ShellFrame): void {
  const puff = 1 + SHELL_SPIKE_PUFF * (s.breath - 0.5);
  for (let k = 0; k < sp.n; k++) {
    const an = -Math.PI / 2 + (k / sp.n) * TAU;
    const a1 = an - sp.half;
    const a2 = an + sp.half;
    triCW(
      c,
      240 + sp.rx * Math.cos(a1),
      sp.cy + sp.ry * Math.sin(a1),
      240 + sp.rx * Math.cos(a2),
      sp.cy + sp.ry * Math.sin(a2),
      240 + sp.tx * puff * Math.cos(an),
      sp.cy + sp.ty * puff * Math.sin(an),
    );
  }
}

interface TrimSpec {
  kind: 'bar' | 'dot';
  /** outward offset from x 240 */
  x: number;
  y: number;
  /** bar width, or dot radius */
  w: number;
  h?: number;
  r?: number;
  /** mirrored onto both sides */
  both?: boolean;
}

function trimOne(c: Ctx, tr: TrimSpec, side: -1 | 1): void {
  const x = 240 + side * tr.x;
  if (tr.kind === 'dot') {
    c.moveTo(x + tr.w, tr.y);
    c.arc(x, tr.y, tr.w, 0, TAU);
  } else {
    const h = tr.h ?? 16;
    c.roundRect(x - tr.w / 2, tr.y - h / 2, tr.w, h, tr.r ?? 5);
  }
}

// ---- the front pass ---------------------------------------------------------------------

/**
 * Everything drawn in front of the face has to stay out of the keep-out box by hand — the
 * window subtraction cannot help here, because the point of the front pass is to be on top.
 * So every coordinate below is either left of x 130 or right of x 350, with the stroke's own
 * half-weight already counted in.
 */

/**
 * The brush weight a shell draws its linework at — the whiskers, at their own `lineWidth`.
 * Below about 8 px a stroke does not exist on this grid; 9 is the floor with a margin.
 */
const SHELL_STROKE_WIDTH = 9;

function whiskers(c: Ctx, s: ShellFrame): void {
  c.save();
  c.globalAlpha = s.a * 0.7;
  c.strokeStyle = s.col;
  c.lineWidth = SHELL_STROKE_WIDTH;
  c.lineCap = 'round';
  c.beginPath();
  for (const side of SIDES) {
    for (let i = 0; i < 3; i++) {
      const y = 146 + i * 22;
      c.moveTo(240 + side * 118, y);
      c.lineTo(240 + side * 224, y + (i - 1) * 24);
    }
  }
  c.stroke();
  c.restore();
}

function visorGlint(c: Ctx, s: ShellFrame): void {
  c.save();
  c.globalAlpha = s.a * 0.55;
  c.strokeStyle = s.acc;
  c.lineWidth = 10;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(64, 122);
  c.lineTo(106, 58);
  c.moveTo(90, 132);
  c.lineTo(112, 98);
  c.stroke();
  c.restore();
}

function dropHighlight(c: Ctx, s: ShellFrame): void {
  c.save();
  c.globalAlpha = s.a * 0.6;
  c.fillStyle = s.acc;
  c.beginPath();
  c.ellipse(98, 100 + 6 * Math.sin(s.t * 1.9), 14, 36, 0.18, 0, TAU);
  c.fill();
  c.restore();
}

function slimeBubble(c: Ctx, s: ShellFrame): void {
  c.save();
  c.globalAlpha = s.a * 0.55;
  c.fillStyle = s.acc;
  c.beginPath();
  const y = 200 - 14 * Math.sin(s.t * 0.9);
  c.moveTo(92 + 17, y);
  c.arc(92, y, 17, 0, TAU);
  c.fill();
  c.restore();
}

// ---- the table --------------------------------------------------------------------------

interface ShellSpec {
  body: BodySpec;
  /** body alpha; the shell is a big shape and the face has to stay the brightest thing */
  dim?: number;
  /** bevel weight, 0 for none */
  bevel: number;
  /** paint the bevel in the main colour instead of the accent */
  bevelMain?: boolean;
  ear?: EarSpec;
  spike?: SpikeSpec;
  trim?: readonly TrimSpec[];
  front?: (c: Ctx, s: ShellFrame) => void;
}

/**
 * Fifteen rows.
 *
 * The robots are separated by **silhouette and proportion**, never by a detail: at 7.5 px a
 * cell a badge or a seam is one cell and two rows that differ only by one are the same picture.
 * So the corner radius runs 6 / 22 / 46 / 88 / 113, the outer box runs from 296 x 250 (tall,
 * square-cornered) to 400 x 226 (a lying pill), and the appendages that stick out — a brace,
 * two horns, an antenna, ear buttons — are the second axis, not the first.
 *
 * The animals are separated by ears, and the ears **sweep out to the sides**. The first pass
 * put them where ears belong, on top, and every one of them vanished: there are 34 px between
 * the top of the frame and the top of the window, a body wide enough to close the frame already
 * occupies most of that, and what an ear added was the eight pixels it stuck out above the
 * skull. Sideways there are 96 px of clear margin either side of the widest body and the whole
 * height of the frame to lean into, so a cat's ear is a 127 px blade running up to x 436 and a
 * rabbit's is 139 px long. It also keeps them out of the wardrobe's way — hats live at y 32..46.
 *
 * The bodies are correspondingly *narrow*: 272..300 px wide for anything that has to carry an
 * appendage, against the 232 px window they have to close round. That is a 20-26 px band, which
 * is three cells — thin enough to leave the margins free, thick enough to exist.
 */
const SPECS: Record<ShellId, ShellSpec> = {
  // ======== robots ========
  bot_classic: {
    body: { kind: 'panel', w: 288, h: 232, top: 18, tb: 1, rt: 44, rb: 44 },
    bevel: 14,
    trim: [
      { kind: 'bar', x: 0, y: 10, w: 92, h: 26, r: 12 },
      { kind: 'bar', x: 152, y: 134, w: 40, h: 80, r: 14, both: true },
    ],
  },
  bot_visor: {
    // a letterbox: 404 x 212 against the capsule's 380 x 236, square-ish shoulders, a tapered
    // jaw and nothing above or below. The bevel is the visor rim it is named for
    body: { kind: 'panel', w: 404, h: 212, top: 24, tb: 0.88, rt: 26, rb: 46 },
    bevel: 12,
    trim: [{ kind: 'bar', x: 196, y: 128, w: 30, h: 60, r: 8, both: true }],
    front: visorGlint,
  },
  bot_dome: {
    body: { kind: 'panel', w: 320, h: 236, top: 14, tb: 1.2, rt: 84, rb: 14 },
    bevel: 14,
    trim: [
      { kind: 'dot', x: 0, y: 8, w: 16 },
      { kind: 'bar', x: 0, y: 256, w: 110, h: 24, r: 10 },
    ],
  },
  bot_boxy: {
    // the one robot with nothing on its sides: it was a box with two side blocks, which is
    // what `bot_classic` already is, and the pair measured 0.15 apart. Now it is the tallest
    // and narrowest of the five, sharp-cornered, standing on a plinth wider than itself
    body: { kind: 'panel', w: 268, h: 250, top: 6, tb: 1, rt: 6, rb: 6 },
    bevel: 16,
    trim: [{ kind: 'bar', x: 0, y: 258, w: 304, h: 22, r: 3 }],
  },
  bot_capsule: {
    body: { kind: 'panel', w: 380, h: 236, top: 14, tb: 1, rt: 118, rb: 118 },
    bevel: 10,
    trim: [{ kind: 'bar', x: 158, y: 128, w: 56, h: 14, r: 7, both: true }],
  },

  // ======== animals ========
  cat: {
    body: { kind: 'panel', w: 288, h: 230, top: 18, tb: 0.94, rt: 48, rb: 48 },
    bevel: 12,
    bevelMain: true,
    ear: { kind: 'tri', x: 108, y: 96, w: 30, tx: 88, ty: -92, sway: 5, droop: 18 },
    front: whiskers,
  },
  bear: {
    body: { kind: 'panel', w: 300, h: 234, top: 14, tb: 1, rt: 60, rb: 70 },
    bevel: 14,
    bevelMain: true,
    ear: { kind: 'round', x: 156, y: 52, w: 46, tx: 0, ty: 0, droop: 12 },
  },
  bunny: {
    body: { kind: 'panel', w: 284, h: 230, top: 18, tb: 0.92, rt: 44, rb: 44 },
    bevel: 12,
    bevelMain: true,
    ear: { kind: 'long', x: 106, y: 98, w: 26, tx: 82, ty: -94, sway: 8, droop: 48 },
  },
  fox: {
    body: { kind: 'panel', w: 292, h: 226, top: 20, tb: 0.86, rt: 32, rb: 30 },
    bevel: 10,
    bevelMain: true,
    ear: { kind: 'tri', x: 122, y: 84, w: 56, tx: 92, ty: -80, tuft: true, sway: 5, droop: 20 },
  },
  frog: {
    // the one body whose top edge is *at* the window: the eye bulges need the whole 34 px
    // strip above it to exist at all, so the bevel closes the frame up there on its own
    body: { kind: 'panel', w: 316, h: 206, top: 34, tb: 1.04, rt: 34, rb: 84 },
    bevel: 12,
    bevelMain: true,
    ear: { kind: 'round', x: 92, y: 12, w: 44, tx: 0, ty: 0, droop: 6 },
    trim: [{ kind: 'dot', x: 92, y: 6, w: 15, both: true }],
  },

  // ======== entities ========
  droplet: {
    // the point is an `ear` at x 0 rather than a `crown`, and that is the difference between a
    // drop and a shield: a crown spans the whole flat top, so at this width it is a 208 px tent
    // 20 px high and reads as a bevelled lid. A 92 px blade standing 24 px clear of the skull
    // is a point.
    body: { kind: 'panel', w: 300, h: 232, top: 26, tb: 1.22, rt: 46, rb: 128, wob: 8 },
    bevel: 12,
    bevelMain: true,
    ear: { kind: 'tri', x: 0, y: 56, w: 46, tx: 0, ty: -54 },
    front: dropHighlight,
  },
  slime: {
    body: {
      kind: 'panel',
      w: 400,
      h: 218,
      top: 30,
      tb: 1,
      rt: 66,
      rb: 16,
      hem: 'wave',
      hemA: 13,
      hemN: 5,
      wob: 6,
      drip: 3,
    },
    bevel: 10,
    bevelMain: true,
    front: slimeBubble,
  },
  star: {
    body: { kind: 'panel', w: 296, h: 210, top: 26, tb: 1, rt: 36, rb: 36 },
    bevel: 10,
    spike: { n: 8, rx: 148, ry: 105, cy: 131, tx: 232, ty: 128, half: 0.3 },
  },
  ghost: {
    body: { kind: 'panel', w: 296, h: 232, top: 16, tb: 1, rt: 54, rb: 8, hem: 'scallop', hemA: 20, hemN: 5 },
    bevel: 12,
    bevelMain: true,
  },
  cloud: {
    body: { kind: 'lobes', w: 0, h: 0, top: 0, tb: 1, rt: 0, rb: 0, n: 15, rx: 158, ry: 108, cy: 132, r0: 44, r1: 8 },
    bevel: 12,
    bevelMain: true,
  },
};

/**
 * One shell, from one row.
 *
 * One clip and three passes at most, each a single path: the body with its ears and spikes, the
 * bevel as one stroke, and the accent bits — trim and ear tufts. A shell that painted its ears,
 * its brace and its buttons separately would cost eight fills a frame to say what three say.
 */
function paintBack(c: Ctx, s: ShellFrame, sp: ShellSpec): void {
  c.save();
  keepOut(c);
  c.lineJoin = 'round';
  c.lineCap = 'round';

  c.globalAlpha = s.a * (sp.dim ?? 0.44);
  c.fillStyle = s.col;
  c.beginPath();
  if (sp.body.kind === 'lobes') lobesPath(c, sp.body, s);
  else panelPath(c, sp.body, s);
  if (sp.ear) ears(c, sp.ear, s);
  if (sp.spike) spikes(c, sp.spike, s);
  c.fill();

  if (sp.bevel > 0) {
    c.globalAlpha = s.a * 0.72;
    c.strokeStyle = sp.bevelMain ? s.col : s.acc;
    c.lineWidth = sp.bevel;
    c.beginPath();
    bevelPath(c, sp.bevel);
    c.stroke();
  }

  const tuft = sp.ear?.tuft === true;
  if (sp.trim || tuft) {
    c.globalAlpha = s.a * 0.82;
    c.fillStyle = s.acc;
    c.beginPath();
    if (sp.trim) {
      for (const tr of sp.trim) {
        if (tr.both) {
          trimOne(c, tr, -1);
          trimOne(c, tr, 1);
        } else {
          trimOne(c, tr, 1);
        }
      }
    }
    if (tuft && sp.ear) earTufts(c, sp.ear, s);
    c.fill();
  }

  c.restore();
}

function build(): Record<ShellId, ShellArt> {
  const out = {} as Record<ShellId, ShellArt>;
  for (const id of Object.keys(SPECS) as ShellId[]) {
    const sp = SPECS[id];
    out[id] = sp.front
      ? { back: (c, s) => paintBack(c, s, sp), front: sp.front }
      : { back: (c, s) => paintBack(c, s, sp) };
  }
  return out;
}

export const SHELLS: Record<ShellId, ShellArt> = build();
