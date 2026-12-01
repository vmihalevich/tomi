import { C } from '@/config/themes';
import type { RGB } from '@/config/themes';
import { contV } from '@/core/layout';
import { txtL, viewT } from '@/core/canvas';
import { setTxtOn } from '@/core/effects';
import { isGridOff, SCREEN_BG } from '@/core/grid';
import { S, MAIN } from '@/settings/store';
import { soften } from '@/ui/soft-case';

/**
 * The handful of drawing primitives every scene needs, in one place.
 *
 * Each of the six scene files used to declare its own `MONO` and its own `pad2`, and
 * `fitText` — the one that actually matters, because fifteen languages do not agree on how
 * long a word is — existed only inside `widgets.ts` and so was unavailable to the scenes
 * that needed it most. The frame path is 60 Hz and shared with the face, so nothing here
 * allocates beyond the one transform a crisp label copies.
 */

export const MONO = 'ui-monospace,monospace';

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * The smallest text a scene may draw, in CSS px on screen.
 *
 * Scenes draw in a 480x270 frame that a phone shows at ~0.7x, so the 11–13 px hints came out
 * at 8–9 px — unreadable. Labels are sized in frame units but never below this on screen.
 */
const MIN_CSS = 11;

/** A frame-unit font size, raised so it is at least `MIN_CSS` on screen at the current scale. */
export const px = (size: number): number => Math.max(size, MIN_CSS / Math.max(0.2, contV.k));

// ---- the crisp text layer ----------------------------------------------------------------

/*
 * Scene text drawn into the grid is averaged into cells, and at 128–256 columns an 11 px label
 * is a smear. With `textOverlay` on, labels go to the same unquantised layer replies use. At
 * MAX there is no grid to escape, and staying in `src` keeps the text under the tint and glow
 * the rest of the scene gets.
 */
let crispArmed = false;
let crispUsed = false;

/** `core/loop.ts`, around a scene's draw. */
export function beginSceneText(): void {
  crispArmed = S.textOverlay && !isGridOff();
  crispUsed = false;
}

/** True when the frame painted the crisp layer, so the loop knows to clear it next frame. */
export function endSceneText(): boolean {
  crispArmed = false;
  return crispUsed;
}

/**
 * The crisp layer in content space for this scene frame; null when text belongs in the grid.
 * Only valid inside a scene's `draw`. The loop clears the layer the frame after it was used.
 */
export function crispLayer(): CanvasRenderingContext2D | null {
  if (!crispArmed) return null;
  const k = txtL.ctx;
  if (!crispUsed) {
    setTxtOn(true);
    crispUsed = true;
  }
  viewT(k, contV);
  return k;
}

/** Where a label drawn with `c`'s current state should go: the crisp layer, carrying that state. */
function textCtx(c: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const k = crispLayer();
  if (!k || k === c) return c;
  // same-sized layers, so the scene's own translate/scale/rotate maps identically
  k.setTransform(c.getTransform());
  k.font = c.font;
  k.fillStyle = c.fillStyle;
  k.textAlign = c.textAlign;
  k.textBaseline = c.textBaseline;
  k.globalAlpha = c.globalAlpha;
  k.letterSpacing = c.letterSpacing;
  k.shadowBlur = c.shadowBlur;
  k.shadowColor = c.shadowColor;
  return k;
}

/**
 * `fillText` for a scene label: crisp when it can be, sentence case rather than shouted.
 * `raw` keeps the casing, for data such as a formatted time ("2:15 PM").
 */
export function label(c: CanvasRenderingContext2D, s: string, x: number, y: number, raw = false): void {
  textCtx(c).fillText(raw ? s : soften(s), x, y);
}

/** `c.font` for a label: monospace, at a size that stays legible on a phone. */
export function font(c: CanvasRenderingContext2D, weight: number, size: number): void {
  c.font = `${weight} ${px(size)}px ${MONO}`;
}

/**
 * Start at a legible size and shrink until it fits. Never wraps — a scene label is one line,
 * so a translation that has to shrink far is a translation to shorten.
 */
export function fitText(
  c: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  maxW: number,
  weight: number,
  size: number,
): void {
  const text = soften(s);
  let sz = px(size);
  c.font = `${weight} ${sz}px ${MONO}`;
  while (sz > 9 && c.measureText(text).width > maxW) {
    sz -= 1;
    c.font = `${weight} ${sz}px ${MONO}`;
  }
  textCtx(c).fillText(text, x, y);
}

/**
 * Centred text for a label that lives inside a ring: one line when it fits at the legible
 * size, otherwise two lines split at the space nearest the middle, both at one shared size.
 */
export function fitLines(
  c: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  maxW: number,
  weight: number,
  size: number,
): void {
  s = soften(s);
  let sz = px(size);
  c.font = `${weight} ${sz}px ${MONO}`;
  const mid = s.length / 2;
  let cut = -1;
  for (let k = s.indexOf(' '); k >= 0; k = s.indexOf(' ', k + 1)) {
    if (cut < 0 || Math.abs(k - mid) < Math.abs(cut - mid)) cut = k;
  }
  if (cut < 0 || c.measureText(s).width <= maxW) {
    fitText(c, s, x, y, maxW, weight, size);
    return;
  }
  const a = s.slice(0, cut);
  const b = s.slice(cut + 1);
  while (sz > 9 && Math.max(c.measureText(a).width, c.measureText(b).width) > maxW) {
    sz -= 1;
    c.font = `${weight} ${sz}px ${MONO}`;
  }
  const h = sz * 0.58;
  const k = textCtx(c);
  k.fillText(a, x, y - h);
  k.fillText(b, x, y + h);
}

/** A caption is the scene's instructions; below this alpha it vanishes on a phone. */
const CAPTION_MIN_A = 0.6;
const RGBA = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/;

/** The centred caption every scene puts along its bottom edge. */
export function caption(
  c: CanvasRenderingContext2D,
  s: string,
  colour: string,
  y = 254,
  size = 13,
): void {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const m = RGBA.exec(colour);
  c.fillStyle = m && Number(m[4]) < CAPTION_MIN_A ? `rgba(${m[1]},${m[2]},${m[3]},${CAPTION_MIN_A})` : colour;
  fitText(c, s, 240, y, 450, 500, size);
}

// ---- the way home ----------------------------------------------------------------------

/** Centre and radius of the close chip in the 480x270 frame; the hit area is wider than the drawing. */
export const CLOSE_CHIP = { x: 464, y: 14, r: 11 } as const;

export const closeChipHit = (x: number, y: number): boolean =>
  x >= CLOSE_CHIP.x - 26 && x <= 482 && y >= -4 && y <= CLOSE_CHIP.y + 22;

/** The ✕ every scene without an exit of its own carries in its top-right corner. */
export function drawCloseChip(c: CanvasRenderingContext2D): void {
  const main = MAIN;
  const k = crispLayer() ?? c;
  const { x, y, r } = CLOSE_CHIP;
  k.save();
  viewT(k, contV);
  k.globalAlpha = 1;
  k.shadowBlur = 0;
  k.fillStyle = SCREEN_BG;
  k.beginPath();
  k.arc(x, y, r, 0, Math.PI * 2);
  k.fill();
  k.strokeStyle = C(main, 0.35);
  k.lineWidth = 1.5;
  k.stroke();
  const a = r * 0.38;
  k.strokeStyle = C(main, 0.8);
  k.lineWidth = 2;
  k.lineCap = 'round';
  k.beginPath();
  k.moveTo(x - a, y - a);
  k.lineTo(x + a, y + a);
  k.moveTo(x + a, y - a);
  k.lineTo(x - a, y + a);
  k.stroke();
  k.restore();
}

/** Unit formatters per language, built once: `durationText` runs in draw paths. */
const unitFmt = new Map<string, Intl.NumberFormat>();
function unit(n: number, u: 'hour' | 'minute'): string {
  const key = `${S.lang}:${u}`;
  let f = unitFmt.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(S.lang, { style: 'unit', unit: u, unitDisplay: 'short' });
    } catch {
      f = new Intl.NumberFormat('en', { style: 'unit', unit: u, unitDisplay: 'short' });
    }
    unitFmt.set(key, f);
  }
  return f.format(n);
}

/** "2 h 15 min" in the interface language's own unit abbreviations. */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = (m / 60) | 0;
  if (!h) return unit(m, 'minute');
  return m % 60 ? `${unit(h, 'hour')} ${unit(m % 60, 'minute')}` : unit(h, 'hour');
}

/** A rounded progress track with a filled head. Used by four scenes; drawn identically. */
export function bar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fr: number,
  main: RGB,
  fill: string,
): void {
  c.fillStyle = C(main, 0.16);
  c.beginPath();
  c.roundRect(x, y, w, h, h / 2);
  c.fill();
  const fw = Math.max(0, Math.min(1, fr)) * w;
  if (fw <= 0) return;
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(x, y, Math.max(h, fw), h, h / 2);
  c.fill();
}

/**
 * `1 - exp(-k·dt)`, the frame-rate-independent lerp factor.
 *
 * A bare `v += (t - v) * 0.15` moves half as fast at 30 fps as at 60, so every eased value
 * in a scene changed speed with the FPS cap. This is the same ease written so it does not.
 */
export const ease = (dt: number, k: number): number => 1 - Math.exp(-k * dt);

/** Smooth 0→1 with zero slope at both ends. */
export const smooth = (t: number): number => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
};

/**
 * "Not more often than this."
 *
 * Called from draw paths that want to do something occasional — put a face on, play a sound —
 * without each of them growing its own timestamp field. Returns true at most once per `ms`
 * per key, and takes the key as a literal so nothing is allocated to ask.
 *
 * The reason it is here rather than in each scene: the scenes that most needed a face were
 * exactly the ones with no state object to hang a timer off — the two clocks and the
 * calendar are pure functions of `new Date()`, and giving each of them a mutable module
 * variable to rate-limit one expression is four lines of bookkeeping per scene that then has
 * to be reset on entry and never is.
 */
const gates = new Map<string, number>();
export function gate(key: string, now: number, ms: number): boolean {
  if (now < (gates.get(key) ?? 0)) return false;
  gates.set(key, now + ms);
  return true;
}

/** Uniform in [a, b). */
export const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Integer in [0, n). */
export const rndInt = (n: number): number => (Math.random() * n) | 0;
