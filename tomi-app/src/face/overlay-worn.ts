import { C, GOLD, type RGB } from '@/config/themes';
import { drawStar } from './shapes';

/**
 * Things the face wears, and the things that hover just above it.
 *
 * Three families live here, and each one is a table plus a single draw: five pairs of
 * eyewear differ only in lens size, tint and what holds them on, and seven hats differ only
 * in silhouette, brim and trim. Written as five and seven drawing functions they would drift apart in line weight
 * within a week — the rim of one pair 7px, of the next 6, a bridge that curves on one and
 * not the other for no reason anybody could name.
 *
 * Everything is procedural, in the face's own vocabulary: round-capped strokes at the
 * brow's weight, filled roundRects, the theme's two colours and the one gold. No glyphs —
 * the grid downsamples all of this to as few as 24 columns, and a multi-colour glyph
 * collapses into a smudge there while three strokes survive.
 *
 * Coordinates are the face's logical 480×270. The eyes sit at (240 ± 56, 105) and are at
 * most 96 × 104, so the widest eye reaches x 344 and spans y 53..157 — the box everything
 * here has to either respect or deliberately cover.
 */

const DEG = Math.PI / 180;

const BOTH: readonly number[] = [-1, 1];
const NONE: readonly number[] = [];
const LEFT_ONLY: readonly number[] = [-1];
const RIGHT_ONLY: readonly number[] = [1];

// ---- eyewear ---------------------------------------------------------------------------

export interface EyewearSpec {
  /** lens width, or the total width of a single visor band */
  w: number;
  h: number;
  /** corner radius; h/2 makes it round */
  r: number;
  /** 0 draws an empty rim (prescription), 1 a dark lens (sunglasses) */
  tint: number;
  /** a curved wire, a straight bar, or nothing (a visor has no bridge) */
  bridge: 'curve' | 'bar' | 'none';
  /** temple arms running off toward the ears */
  temple?: boolean;
  /** a strap round the head instead of arms — goggles, a visor */
  strap?: boolean;
  /** 0 both eyes, −1 the left one only, 1 the right one only (a monocle) */
  one?: -1 | 0 | 1;
  /** a cord hanging off a monocle */
  chain?: boolean;
  /** one lens spanning both eyes rather than a pair */
  band?: boolean;
  lineW?: number;
}

/**
 * The eyewear table. One row per catalogue entry.
 *
 * A real spectacle silhouette — nose pads, hinge detail, a double bridge — disappears
 * entirely at 32 columns and costs a path per frame to say nothing, so a lens is a
 * roundRect, the bridge is one curve, and the tint is one fill with one diagonal glint.
 * The glint is what makes a tinted lens read as glass rather than as a hole cut in the face.
 */
export const EYEWEAR = {
  glasses: { w: 88, h: 62, r: 14, tint: 0, bridge: 'curve', temple: true },
  sunglasses: { w: 96, h: 60, r: 14, tint: 1, bridge: 'curve', temple: true },
  monocle: { w: 76, h: 76, r: 38, tint: 0.25, bridge: 'none', one: 1, chain: true, lineW: 6 },
  goggles: { w: 84, h: 78, r: 39, tint: 0.35, bridge: 'bar', strap: true, lineW: 9 },
  visor: { w: 264, h: 54, r: 26, tint: 0.8, bridge: 'none', band: true, strap: true, lineW: 8 },
} as const satisfies Record<string, EyewearSpec>;

/**
 * Whatever is worn over the eyes, from one row of EYEWEAR.
 *
 * Four draw calls, whatever the row says, because everything that shares a colour shares a
 * path: both lenses are one `roundRect` pair filled and stroked once, both glints are one
 * path, and the temples, the bridge and the strap are one more. Written the obvious way —
 * a lens at a time, each with its own fill, stroke and highlight — a pair of sunglasses cost
 * nine calls a frame, which is more than the entire weather.
 */
export function drawEyewear(
  c: CanvasRenderingContext2D,
  s: EyewearSpec,
  eyeDx: number,
  cy: number,
  main: RGB,
  a: number,
): void {
  c.save();
  c.globalAlpha = a;
  c.lineWidth = s.lineW ?? 7;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = C(main, 0.95);

  // the side lists are module constants: this runs every frame and a two-element array
  // allocated 60 times a second is 60 allocations a second for nothing
  const sides = s.band ? NONE : s.one ? (s.one < 0 ? LEFT_ONLY : RIGHT_ONLY) : BOTH;
  const w = s.w;

  c.beginPath();
  if (s.band) c.roundRect(240 - w / 2, cy - s.h / 2, w, s.h, s.r);
  else for (const side of sides) c.roundRect(240 + side * eyeDx - w / 2, cy - s.h / 2, w, s.h, s.r);
  if (s.tint > 0.02) {
    c.fillStyle = `rgba(12,16,20,${0.82 * s.tint})`;
    c.fill();
  }
  c.stroke();

  if (s.tint > 0.02) {
    // one diagonal glint per lens, in one path: the cheapest thing that says "glass" rather
    // than "hole cut in the face"
    c.save();
    c.globalAlpha = a * 0.5 * s.tint;
    c.strokeStyle = 'rgba(255,255,255,.75)';
    c.lineWidth = 5;
    c.beginPath();
    if (s.band) {
      c.moveTo(240 - w * 0.24, cy + s.h * 0.24);
      c.lineTo(240 - w * 0.08, cy - s.h * 0.28);
    } else {
      for (const side of sides) {
        const x = 240 + side * eyeDx;
        c.moveTo(x - w * 0.3, cy + s.h * 0.24);
        c.lineTo(x + w * 0.08, cy - s.h * 0.28);
      }
    }
    c.stroke();
    c.restore();
  }

  // the frame: temples, bridge and strap are all one stroke at one weight
  c.beginPath();
  if (s.temple) {
    for (const side of sides) {
      const x = 240 + side * eyeDx;
      c.moveTo(x + side * (w / 2), cy - s.h * 0.16);
      c.lineTo(x + side * (w / 2 + 30), cy - s.h * 0.3);
    }
  }
  if (s.strap) {
    const half = s.band ? w / 2 : eyeDx + w / 2;
    c.moveTo(240 - half, cy - s.h * 0.12);
    c.lineTo(112, cy - s.h * 0.3);
    c.moveTo(240 + half, cy - s.h * 0.12);
    c.lineTo(368, cy - s.h * 0.3);
  }
  if (s.bridge === 'curve') {
    c.moveTo(240 - eyeDx + w / 2, cy - s.h * 0.12);
    c.quadraticCurveTo(240, cy - s.h * 0.34, 240 + eyeDx - w / 2, cy - s.h * 0.12);
  } else if (s.bridge === 'bar') {
    c.moveTo(240 - eyeDx + w / 2, cy);
    c.lineTo(240 + eyeDx - w / 2, cy);
  }
  c.stroke();

  if (s.chain) {
    const side = s.one ?? 1;
    const x = 240 + side * eyeDx;
    c.lineWidth = 3.4;
    c.beginPath();
    c.moveTo(x + side * (w / 2), cy + s.h * 0.3);
    c.quadraticCurveTo(x + side * 44, cy + 62, x + side * 26, cy + 96);
    c.stroke();
  }

  c.restore();
}

// ---- worn over the ears ----------------------------------------------------------------

export interface EarwearSpec {
  cupW: number;
  cupH: number;
  cupR: number;
  /** headband stroke weight */
  bandW: number;
  /** a scalloped cup instead of a smooth one — earmuffs */
  fluff?: boolean;
  /** the darker inner pad of a headphone cup */
  inner?: boolean;
}

export const EARWEAR = {
  headphones: { cupW: 38, cupH: 60, cupR: 16, bandW: 13, inner: true },
  earmuffs: { cupW: 64, cupH: 58, cupR: 29, bandW: 10, fluff: true },
} as const satisfies Record<string, EarwearSpec>;

/** The band, drawn behind the head so the head can nod inside it. */
export function drawEarband(c: CanvasRenderingContext2D, s: EarwearSpec, main: RGB, a: number): void {
  c.save();
  c.globalAlpha = a;
  c.strokeStyle = C(main, 0.85);
  c.lineWidth = s.bandW;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(240 - 148, 96);
  c.quadraticCurveTo(240, -8, 240 + 148, 96);
  c.stroke();
  c.restore();
}

/** The cups, in front of the head. `squash` stretches them for a cup being pressed on. */
export function drawEarCups(
  c: CanvasRenderingContext2D,
  s: EarwearSpec,
  main: RGB,
  a: number,
  squash: number,
): void {
  c.save();
  c.globalAlpha = a;
  c.fillStyle = C(main, 0.9);
  for (const side of [-1, 1]) {
    const x = 240 + side * 148;
    const h = s.cupH + 60 * squash;
    const y = 96 - 30 * squash;
    if (s.fluff) {
      /**
       * A gently lumpy disc.
       *
       * Twelve bumps at 4% depth, not eight at 18%: the first pass alternated the radius by
       * nearly a fifth and the muffs came out as spiky asterisks — recognisably a star, not
       * something soft. Fluff is a small perturbation of a circle, and once the grid has had
       * it what survives is the circle.
       */
      const r = s.cupW / 2;
      const N = 48;
      c.beginPath();
      for (let i = 0; i <= N; i++) {
        const an = (i / N) * Math.PI * 2;
        const rr = r * (1 + 0.04 * Math.cos(an * 6));
        const px = x + Math.cos(an) * rr;
        const py = y + h / 2 + Math.sin(an) * rr;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
      c.fill();
    } else {
      c.beginPath();
      c.roundRect(x - s.cupW / 2, y, s.cupW, h, s.cupR);
      c.fill();
    }
    if (s.inner) {
      c.fillStyle = 'rgba(12,16,20,.55)';
      c.beginPath();
      c.roundRect(x - (side > 0 ? 12 : 7), y + 10, 19, h - 20, 9);
      c.fill();
      c.fillStyle = C(main, 0.9);
    }
  }
  c.restore();
}

// ---- hats ------------------------------------------------------------------------------

type HatKind = 'cone' | 'dome' | 'zigzag' | 'bow';

export interface HatSpec {
  kind: HatKind;
  /** width at the base */
  w: number;
  /** height above the base line */
  h: number;
  /** the base line, in face coordinates */
  y: number;
  /** a flat brim sticking out either side, total width */
  brim?: number;
  /** a cuff band across the base, px high */
  cuff?: number;
  /** bobble radius at the tip, 0 for none */
  bobble?: number;
  /** a baseball peak, px long, to the face's right */
  peak?: number;
  /** diagonal stripes across a cone */
  stripes?: number;
  /** gems along the top of a crown */
  gems?: number;
  /** a star on the crown of a wizard hat */
  star?: boolean;
  /**
   * A constant sideways offset of the tip, px.
   *
   * The frame is 270 tall, the head is implied by eyes whose tops are at y 63, and a hat
   * resting on the scalp therefore has a base line around y 42 and about forty pixels of
   * headroom before it leaves the picture. That is not enough for a party hat, let alone a
   * wizard's — the first pass specified them at 96 and 128 px tall and both were sliced off
   * flat by the top edge, which is invisible in the code and unmissable on the sheet.
   *
   * So a tall hat gets its height sideways: it leans. This is how much.
   */
  lean?: number;
  /** how far the tip flops sideways per unit of sway — a nightcap flops, a party hat does not */
  flop?: number;
  /** paint the cuff and the bobble in the accent colour */
  accTrim?: boolean;
  /** offset from centre — a bow sits to one side */
  dx?: number;
  /** resting tilt, degrees */
  tilt?: number;
}

/**
 * The hat table.
 *
 * `sleeping`'s nightcap is a row here rather than a function of its own, which is the point
 * of the table: the cap that flops in its sleep and the party hat that does not differ by
 * one number (`flop`), and nothing else about them should be allowed to differ at all.
 */
export const HATS = {
  /*
   * `y` 38 and a 15 px cuff, not 46 and 20.
   *
   * The brows sit at eye centre + `browY`, which for the drowsy faces is y 51..58, and a cuff
   * 20 px deep starting at y 46 covered every one of them: on the live grid `dream_sequence`
   * and `bedtime` both lost the brow line under the trim, and the brows are half of what makes
   * a sleeping face read as a face. Eight pixels up and five thinner clears it with room.
   */
  nightcap: { kind: 'cone', w: 168, h: 42, y: 38, cuff: 15, bobble: 12, lean: 66, flop: 16, accTrim: true },
  party_hat: { kind: 'cone', w: 76, h: 44, y: 42, bobble: 9, stripes: 2, lean: 8, dx: 6, tilt: 7 },
  wizard_hat: { kind: 'cone', w: 104, h: 40, y: 40, brim: 178, star: true, lean: 30, flop: 6, tilt: -4 },
  beanie: { kind: 'dome', w: 178, h: 40, y: 46, cuff: 18, bobble: 11, accTrim: true },
  cap: { kind: 'dome', w: 176, h: 36, y: 44, peak: 84, cuff: 10 },
  crown: { kind: 'zigzag', w: 152, h: 38, y: 42, cuff: 14, gems: 3, accTrim: true },
  /*
   * Bigger than it was — 74 x 34 became 92 x 42 — because a bow is a *silhouette* and it did
   * not have the cells for one. At 74 x 34 the whole element is 9.9 x 4.5 cells, the two loops
   * met at x 0, and the only thing that said "bow" rather than "two leaves" was a 6.8 px disc
   * of accent in the middle: a cue that `S.pixMode = 'emotion'` erases by design, since it
   * forces every lit cell to one colour. At 92 x 42 the loops are 6.9 cells wide each with a
   * 15 px gap of dark between them and the knot bridges it 2.4 cells tall against their 4.7,
   * so the outline goes loop, neck, loop with no colour involved. It stays above the eye box's
   * top edge at y 53, which is what makes the extra width free.
   */
  bow: { kind: 'bow', w: 92, h: 42, y: 32, dx: 86, tilt: -12, accTrim: true },
  /**
   * A sports headband — and the clearest argument for the table there is.
   *
   * It is a `dome` 8 px tall whose whole visible self is its cuff: no new `kind`, no new
   * draw, no new line weight to keep in step with the other seven. It went in for the
   * `workout` act, and the alternative — a `drawHeadband` of its own — would have been
   * thirty lines to produce a rounded rect this file already draws.
   *
   * It occupies the `hat` slot rather than `brow` on purpose: `brow` is where the bead of
   * sweat and the sticking plaster live, and a headband that evicted the sweat would have
   * taken the one thing that makes exercise read as effort.
   */
  headband: { kind: 'dome', w: 170, h: 8, y: 42, cuff: 21, accTrim: true },
} as const satisfies Record<string, HatSpec>;

/**
 * Whatever is worn on the head, from one row of HATS.
 *
 * `sway` is the animation input: a cone leans its tip by `flop * sway`, a dome and a crown
 * rock by a fraction of a degree. One number drives every hat, so a hat cannot be animated
 * in a way the others cannot.
 */
export function drawHat(
  c: CanvasRenderingContext2D,
  s: HatSpec,
  main: RGB,
  acc: RGB,
  a: number,
  sway: number,
): void {
  const cx = 240 + (s.dx ?? 0);
  c.save();
  c.globalAlpha = a;
  c.translate(cx, s.y);
  c.rotate(((s.tilt ?? 0) + sway * 1.6) * DEG);
  const trim = s.accTrim ? C(acc, 0.9) : C(main, 0.72);
  const body = C(main, 0.9);

  if (s.brim) {
    c.fillStyle = body;
    c.beginPath();
    c.ellipse(0, 0, s.brim / 2, 13, 0, 0, 7);
    c.fill();
  }

  const tipX = (s.lean ?? 0) + (s.flop ?? 0) * sway;
  const tipY = -s.h - Math.abs(tipX) * 0.16;

  c.fillStyle = body;
  if (s.kind === 'cone') {
    c.beginPath();
    c.moveTo(-s.w / 2, 0);
    // the near edge runs most of the way to the tip before curving, so a leaning cone reads
    // as a cap folded over rather than as a wedge
    c.quadraticCurveTo(-s.w * 0.22 + tipX * 0.4, -s.h * 0.86, tipX, tipY);
    c.quadraticCurveTo(s.w * 0.22 + tipX * 0.3, -s.h * 0.34, s.w / 2, 0);
    c.closePath();
    c.fill();
    if (s.stripes) {
      c.strokeStyle = trim;
      c.lineWidth = 7;
      c.beginPath();
      for (let i = 1; i <= s.stripes; i++) {
        const t = i / (s.stripes + 1);
        const half = (s.w / 2) * (1 - t * 0.82);
        const y = -s.h * t;
        c.moveTo(-half, y);
        c.lineTo(half, y);
      }
      c.stroke();
    }
  } else if (s.kind === 'dome') {
    c.beginPath();
    c.moveTo(-s.w / 2, 0);
    c.quadraticCurveTo(-s.w / 2, -s.h, 0, -s.h);
    c.quadraticCurveTo(s.w / 2, -s.h, s.w / 2, 0);
    c.closePath();
    c.fill();
    if (s.peak) {
      c.beginPath();
      c.ellipse(s.peak * 0.3, -4, s.peak * 0.72, 15, 0.1, 0, 7);
      c.fill();
    }
  } else if (s.kind === 'zigzag') {
    c.beginPath();
    c.moveTo(-s.w / 2, 0);
    const pts = 4;
    for (let i = 0; i < pts; i++) {
      c.lineTo(-s.w / 2 + ((i + 0.5) * s.w) / pts, -s.h);
      c.lineTo(-s.w / 2 + ((i + 1) * s.w) / pts, -s.h * 0.36);
    }
    c.lineTo(s.w / 2, 0);
    c.closePath();
    c.fill();
    if (s.gems) {
      c.fillStyle = GOLD;
      c.beginPath();
      for (let i = 0; i < s.gems; i++) {
        const x = -s.w / 2 + ((i + 0.5) * s.w) / s.gems;
        c.moveTo(x + 7, -s.h * 0.62);
        c.arc(x, -s.h * 0.62, 7, 0, 7);
      }
      c.fill();
      c.fillStyle = body;
    }
  } else {
    /*
     * A bow: two loops and a knot, the whole thing in two fills.
     *
     * **The knot has to be a shape, not a colour.** It was a disc of radius `h * 0.2` — 6.8 px,
     * under a cell — drawn in the trim over two loops whose inner edges met at exactly x 0. So
     * the silhouette was one continuous lozenge and the only thing that made it a bow was the
     * accent-coloured disc in the middle of it. `S.pixMode` set to `emotion` or `custom`
     * forces every lit cell to one colour, and under that the element is two leaves.
     *
     * The loops are pushed out to ±0.36 w so there is an 11.8 px gap of dark between them, and
     * the knot is a 14 x 18 bar across it against loops 28.6 px tall. That leaves a **waist**:
     * recoloured flat, the outline still goes loop, neck, loop, which is what a bow is. The
     * trim colour stays for the themes that keep it — the same bargain the teabag tag strikes.
     */
    c.beginPath();
    c.ellipse(-s.w * 0.36, -s.h * 0.5, s.w * 0.28, s.h * 0.42, -0.35, 0, 7);
    c.ellipse(s.w * 0.36, -s.h * 0.5, s.w * 0.28, s.h * 0.42, 0.35, 0, 7);
    c.fill();
    c.fillStyle = trim;
    c.beginPath();
    c.roundRect(-7, -s.h * 0.5 - 9, 14, 18, 4);
    c.fill();
  }

  if (s.cuff) {
    c.fillStyle = trim;
    c.beginPath();
    c.roundRect(-s.w / 2 - 6, -s.cuff / 2, s.w + 12, s.cuff, s.cuff / 2);
    c.fill();
  }
  if (s.bobble) {
    c.fillStyle = trim;
    c.beginPath();
    c.arc(tipX, tipY, s.bobble, 0, 7);
    c.fill();
  }
  if (s.star) drawStar(c, tipX * 0.5, -s.h * 0.55, 15, sway * 0.2, GOLD, 1);

  c.restore();
}

// ---- above the head --------------------------------------------------------------------

export function drawHalo(c: CanvasRenderingContext2D, a: number, wob: number, tilt: number): void {
  c.save();
  c.globalAlpha = a;
  c.strokeStyle = GOLD;
  c.lineWidth = 9;
  c.beginPath();
  c.ellipse(240 + tilt * 26, 22 + wob * 4 + Math.abs(tilt) * 6, 74, 17, wob * 0.06 + tilt * 0.3, 0, 7);
  c.stroke();
  c.restore();
}

/** A lit bulb over the head — the idea. */
export function drawBulb(c: CanvasRenderingContext2D, a: number, pulse: number): void {
  c.save();
  c.translate(240, 32);
  c.globalAlpha = a;
  c.fillStyle = `rgba(255,225,120,${0.55 + 0.4 * pulse})`;
  c.beginPath();
  c.arc(0, 0, 25, 0, 7);
  c.fill();
  c.fillStyle = 'rgba(140,150,160,.9)';
  c.beginPath();
  c.roundRect(-11, 22, 22, 15, 4);
  c.fill();
  c.strokeStyle = GOLD;
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.globalAlpha = a * (0.35 + 0.55 * pulse);
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const an = (i / 6) * Math.PI * 2 - Math.PI / 2;
    c.moveTo(Math.cos(an) * 34, Math.sin(an) * 34);
    c.lineTo(Math.cos(an) * (44 + 6 * pulse), Math.sin(an) * (44 + 6 * pulse));
  }
  c.stroke();
  c.restore();
}

/** An open umbrella overhead: a canopy of four scallops on a stick. */
export function drawUmbrella(
  c: CanvasRenderingContext2D,
  main: RGB,
  acc: RGB,
  a: number,
  tilt: number,
): void {
  c.save();
  // at the old y 30 the canopy's scallops dipped to y 64 and sat on the eyes' upper edge;
  // twelve pixels higher and the whole thing is above the face it is sheltering
  c.translate(240, 18);
  c.rotate(tilt);
  c.globalAlpha = a;
  const R = 150;
  c.fillStyle = C(acc, 0.85);
  c.beginPath();
  c.moveTo(-R, 12);
  for (let i = 0; i < 4; i++) {
    const x0 = -R + (i * 2 * R) / 4;
    const x1 = -R + ((i + 1) * 2 * R) / 4;
    c.quadraticCurveTo((x0 + x1) / 2, 34, x1, 12);
  }
  c.lineTo(R, 12);
  c.quadraticCurveTo(0, -104, -R, 12);
  c.closePath();
  c.fill();
  c.strokeStyle = C(main, 0.9);
  c.lineWidth = 8;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(0, -46);
  c.lineTo(0, 96);
  c.moveTo(0, 96);
  c.quadraticCurveTo(-22, 104, -20, 84);
  c.stroke();
  c.restore();
}

/**
 * A blanket pulled up over the shoulders. `tuck` 0..1 pulls it higher.
 *
 * The one worn thing that is not on the head, so it needed a slot of its own (`body`) — and
 * it is the element that most wanted to break the keep-out rule, because a blanket that
 * really covers you reaches the chin and the chin of this face is somewhere behind the mouth
 * at y 190. So the top edge is clamped: at `tuck` 1 it reaches y 168, twelve pixels below
 * the widest eye's lower edge at 157, and the scallops that make it read as cloth go
 * *downward* from there rather than up.
 *
 * `tuck` comes off the lids in the catalogue row, which is what makes it the same object in
 * two situations: loose round the shoulders on an awake face, up under the chin on a sleeping
 * one. Nothing in the row mentions being ill or being cosy; the emotion does that.
 */
export function drawBlanket(
  c: CanvasRenderingContext2D,
  main: RGB,
  acc: RGB,
  a: number,
  tuck: number,
  drift: number,
): void {
  /*
   * Where the cloth starts: 204 loose, 168 tucked.
   *
   * The first version had it at 214 and drew the top edge 22 px lower still, which left about
   * thirty pixels of colour along the bottom of the frame — on the sheet it read as a floor,
   * or as water, and not once as a blanket. A blanket has to be a *quantity* of cloth at
   * every setting, so loose is 204 (sixty pixels of it) and the tuck adds thirty-six more.
   * 168 is the hard floor: twelve pixels below the widest eye's lower edge at 157.
   */
  const edge = 204 - tuck * 36;
  const N = 4;

  /** The scalloped edge at `y`, forwards or backwards, so the hem can be one closed path. */
  const scallop = (y: number, back: boolean): void => {
    for (let k = 0; k < N; k++) {
      const i = back ? N - 1 - k : k;
      const x0 = -20 + (i * 520) / N;
      const x1 = -20 + ((i + 1) * 520) / N;
      // the edge sags between the shoulders, and the sag breathes with the drift
      const dip = 14 + Math.sin(drift * 0.5 + i) * 4;
      c.quadraticCurveTo((x0 + x1) / 2, y - dip, back ? x0 : x1, y);
    }
  };

  c.save();
  c.globalAlpha = a;
  /*
   * The body is deliberately far dimmer than the face, and that is the whole difference
   * between cloth and a wall.
   *
   * It used to be `C(main, 0.88)` — the eyes' own colour at nearly full weight — and the
   * shape it fills is about 44 grid columns by 8 rows. On a live 64-column face in `sick_day`
   * that read as a bright teal pool with a head behind it: the largest and brightest object
   * on the screen, in a picture whose subject is the face. Cutting it to 0.34 leaves the mass
   * legible while the hem below carries the edge, and the face is the brightest thing again.
   */
  c.fillStyle = C(main, 0.34);
  c.beginPath();
  c.moveTo(-20, 276);
  c.lineTo(-20, edge);
  scallop(edge, false);
  c.lineTo(500, 276);
  c.closePath();
  c.fill();
  // the folded hem, which is what stops a big flat shape reading as a wall rather than as
  // cloth — and with the body down at 0.34 it is now the part that carries the shape. Left at
  // 0.55: at 0.8 the accent became the brightest thing on the screen, which is the same
  // mistake the body was making
  c.globalAlpha = a * 0.55;
  c.fillStyle = C(acc, 0.85);
  c.beginPath();
  c.moveTo(-20, edge);
  scallop(edge, false);
  c.lineTo(500, edge + 13);
  scallop(edge + 13, true);
  c.closePath();
  c.fill();
  c.restore();
}

/** A sticking plaster on the forehead, with the two rows of dots that say "plaster". */
export function drawPlaster(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  a: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot * DEG);
  c.globalAlpha = a;
  c.fillStyle = 'rgba(240,214,176,.95)';
  c.beginPath();
  c.roundRect(-34, -11, 68, 22, 8);
  c.fill();
  /*
   * The pad, and the two holes in it — because the perforations were sub-cell.
   *
   * It was six dots at r 2 in a 3 x 2 grid on an 8 px pitch: **4 px across on a 7.5 px cell**,
   * or 0.53 of a cell each, and 8 px apart. At 64 columns the whole pattern averages into the
   * skin colour it is drawn on, so the element rendered as a plain 9 x 3 cell rectangle of
   * skin — a patch, not a plaster, and the perforations are the only thing that tells those
   * two apart.
   *
   * The replacement is three shapes, every one of them at least a cell: a darker pad
   * 28 x 16 px (3.7 x 2.1 cells) across the middle, with two 8 px holes punched through it in
   * the strip's own colour, 18 px apart. A light strip with a dark middle is the plaster
   * silhouette; the two bright holes inside the dark are what make the middle a pad. Six dots
   * of finer detail is more accurate and shows nothing.
   */
  c.fillStyle = 'rgba(150,120,86,.75)';
  c.beginPath();
  c.roundRect(-14, -8, 28, 16, 4);
  c.fill();
  c.fillStyle = 'rgba(240,214,176,.95)';
  c.beginPath();
  for (const px of [-9, 9]) {
    c.moveTo(px + 4, 0);
    c.arc(px, 0, 4, 0, 7);
  }
  c.fill();
  c.restore();
}
