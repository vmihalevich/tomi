/**
 * Canvas layers and viewport maths.
 *
 * Pipeline: everything (face, scenes, text) is drawn into `src` in a logical
 * 480x270 space, downsampled into a cols×rows grid, re-emitted as pixels into
 * `pix`, then composited with effects onto the visible canvas.
 */

import { visibleHeight } from './viewport';

/**
 * Device pixels per CSS pixel, capped at 2.
 *
 * The cap is measured, not guessed. Every layer is allocated at CW×DPR by CH×DPR, and the
 * two costs that scale with that area are the CPU downsample in `grid.pixelate` and the
 * blur in `effects`. On a 1100×760 window (AMD RX 5500 XT, Chrome 152) the downsample plus
 * readback measured 0.33 ms at DPR 1 and 0.97 ms at DPR 2 — the frame's single largest
 * item either way, and linear in area, so DPR 3 would cost ~2.2 ms and take the budget on
 * its own.
 *
 * What the extra device pixels buy is supersampling for the cell average: at the coarsest
 * grid the face now offers — 128 columns, ~8.6 CSS px a cell — DPR 1 already averages ~74
 * samples per cell and DPR 3 would add nothing a cell can express. They do buy something for the two layers that are *not*
 * quantised — the crisp reply text in `txtL`, and the unpixelated face at RES MAX — which is
 * why the cap is 2 rather than 1. Above 2 only the fill rate grows.
 */
const readDPR = (): number => Math.min(2, window.devicePixelRatio || 1);

/** re-read on every resize: dragging the window to another monitor or zooming changes it */
export let DPR = readDPR();

interface Layer {
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

function mkLayer(opts?: CanvasRenderingContext2DSettings): Layer {
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', opts);
  if (!ctx) throw new Error('2d context unavailable');
  return { cv, ctx };
}

export const view = {
  /** viewport width/height in CSS px */
  CW: window.innerWidth,
  CH: visibleHeight(),
  /** …and in device px */
  CWD: Math.round(window.innerWidth * DPR),
  CHD: Math.round(visibleHeight() * DPR),
  /** fraction of viewport height the app may use (a bottom-docked settings panel eats the rest) */
  f: 1,
  /** …and of its width, for when the panel docks to the side instead */
  fx: 1,
};

const gridEl = document.getElementById('cvGrid') as HTMLCanvasElement | null;
if (!gridEl) throw new Error('#cvGrid missing from the document');

const gridCtx = gridEl.getContext('2d');
if (!gridCtx) throw new Error('2d context unavailable');

/** visible output */
export const out: Layer = { cv: gridEl, ctx: gridCtx };
/** what the app draws each frame, before pixelation */
export const src: Layer = mkLayer();
/** pixelated result */
export const pix: Layer = mkLayer();
/** crisp text drawn above the grid */
export const txtL: Layer = mkLayer();

const ALL: Layer[] = [src, pix, txtL];

function sizeLayer(l: Layer): void {
  l.cv.width = view.CWD;
  l.cv.height = view.CHD;
}

/**
 * Whether `src` is a surface the CPU can read cheaply.
 *
 * `src` is the one layer the pipeline can read back: with the grid on and `grid.FAST_GRID`
 * switched on, `grid.pixelate` scales it straight down to cols×rows and calls `getImageData`
 * on the result. Where that read happens decides the cost of the whole frame. A GPU-backed
 * `src` has to be pulled across the bus first, and that transfer carries a pipeline sync that
 * measured ~1.09 ms per frame at DPR 1 — about 70% of all the work the app did. Asking for the
 * surface with `willReadFrequently` keeps `src` in system memory instead: rasterising the face
 * there costs ~0.02 ms more (measured 0.047 vs 0.030 ms for a face-shaped paint at DPR 2), and
 * the scale-plus-read drops to 0.33 ms at DPR 1 / 0.97 ms at DPR 2 because nothing crosses the
 * bus at all.
 *
 * `grid.FAST_GRID` is off by default — see its doc comment for why the saving above is not
 * spent unconditionally. With it off, `src` stays GPU-backed while the grid is on and the
 * downsample runs through a staging canvas instead (`grid.Scratch.mid`).
 *
 * It is a per-context choice that cannot be changed after `getContext`, so switching it means
 * a fresh canvas. That is fine — it happens only when the grid is turned on or off (or FAST_GRID
 * is flipped), and nothing holds a `src.ctx` across frames (both `loop.frame` and
 * `face.drawFace` re-read it).
 *
 * At RES MAX there is no grid and no readback: `src` is drawn to `pix` whole, so it must be
 * GPU-backed there or that one full-screen blit becomes a full-screen upload every frame.
 */
let srcReadable = false;

export function setSrcReadback(on: boolean): void {
  if (on === srcReadable) return;
  srcReadable = on;
  const l = mkLayer(on ? { willReadFrequently: true } : undefined);
  src.cv = l.cv;
  src.ctx = l.ctx;
  sizeLayer(src);
}

type ResizeHook = () => void;
const hooks: ResizeHook[] = [];
export function onResize(fn: ResizeHook): void {
  hooks.push(fn);
}

export function sizeAll(): void {
  DPR = readDPR();
  view.CW = window.innerWidth;
  view.CH = visibleHeight();
  view.CWD = Math.round(view.CW * DPR);
  view.CHD = Math.round(view.CH * DPR);
  out.cv.width = view.CWD;
  out.cv.height = view.CHD;
  for (const l of ALL) sizeLayer(l);
  for (const fn of hooks) fn();
}

/** A logical 480x270 frame anchored anywhere on screen, with its own scale. */
export interface Viewport {
  cx: number;
  cy: number;
  k: number;
}

export function viewT(c: CanvasRenderingContext2D, v: Viewport): void {
  c.setTransform(DPR * v.k, 0, 0, DPR * v.k, DPR * (v.cx - 240 * v.k), DPR * (v.cy - 135 * v.k));
}
