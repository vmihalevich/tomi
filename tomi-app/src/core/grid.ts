import { DPR, view, src, pix, onResize, setSrcReadback } from './canvas';
import { S, save, MAIN } from '@/settings/store';
import { hex2rgb, EMO_GLOW, type RGB } from '@/config/themes';
import type { PixShape } from '@/settings/types';
import { getEmotion } from '@/face/state';

/**
 * Above this column count the grid is drawn as an ImageData blit, not per-cell paths.
 *
 * Since the steps under 128 went (see `RES_STEPS` in settings/types.ts), 128 is the only
 * resolution left below it — so it is the only one that still draws the cell shapes from
 * PIXEL GEOMETRY. The dense path stays as it is: `bakeBg` paints the unlit panel with those
 * same shapes at every resolution, and the blit's own cells are square by construction.
 */
const BLIT_THRESHOLD = 160;

/**
 * Off by default: read `src` straight off the CPU instead of staging the downscale through a
 * GPU-backed canvas first.
 *
 * It is faster — measured 0.33 ms a frame at DPR 1 against 1.09 ms for the staged pipeline on
 * the reference machine (RX 5500 XT, Chrome 152), because nothing crosses the GPU/CPU bus —
 * see `setSrcReadback` in canvas.ts.
 *
 * It defaults off anyway, because "faster" was the only thing measured going in: the canvas
 * spec does not promise a GPU-backed and a CPU-backed `drawImage` scale round the same way,
 * and nothing here had checked. A byte-for-byte comparison since (see the T1-PERF handoff
 * note) fed both paths the same source — flat-shaded fills with glow and gradients, semi-
 * transparent blush ellipses, reply text, a checkerboard, thin diagonal strokes — at several
 * grid resolutions, and found zero differing bytes in every case, in this Chrome on this GPU.
 * That is a real result, not a guess, but it is one GPU and one driver, not the audience's
 * full matrix — Skia's resampler could easily differ on Apple's or Intel's GPU compositor.
 * That gap, not a known visual bug, is why this stays opt-in rather than promoted to default.
 *
 * `?fastgrid=1` turns it on for A/B testing. Re-run `?emocycle` after flipping it: grid.ts is
 * the rasteriser the whole face goes through, and there is no automated test for the face.
 */
// Guarded because the catalogue generator imports this module in Node, where there is no
// `location` at all.
const FAST_GRID =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('fastgrid') === '1';

let cols = 128;
let rows = 72;
let gridOff = false;

let inten = new Float32Array(0);
let colR = new Uint8Array(0);
let colG = new Uint8Array(0);
let colB = new Uint8Array(0);

/**
 * The scratch surfaces the downsample runs through.
 *
 * `down` is where the source is scaled to one pixel per cell and read back; it always carries
 * `willReadFrequently`.
 *
 * With FAST_GRID on, `src` is itself a CPU surface (see `setSrcReadback`) and `down` scales
 * straight from it — both ends of that scale live on the CPU, so it is a memory operation with
 * no bus transfer and no pipeline sync in it. `mid`/`midCv` are unused in this mode.
 *
 * With FAST_GRID off (the default), `src` stays GPU-backed and `mid` is a GPU-backed cols×rows
 * staging surface between the two: since `down` carries `willReadFrequently`, which pins it to
 * a software surface, scaling the full-size `src` straight into it would force the browser to
 * read the whole GPU texture back at *source* resolution just to have pixels to scale from.
 * Scaling GPU→GPU into `mid` first keeps that blit on the card and leaves only cols×rows to
 * cross the bus. Do not scale a GPU-backed `src` straight into `down` without this staging
 * step — software `src` → GPU stage → software read (i.e. get both branches backwards at once)
 * measured 8.65 ms at DPR 1, the worst of any arrangement tried, because it pays an upload
 * *and* a download.
 */
interface Scratch {
  down: CanvasRenderingContext2D;
  downCv: HTMLCanvasElement;
  midCv: HTMLCanvasElement | null;
  mid: CanvasRenderingContext2D | null;
  upCv: HTMLCanvasElement;
  up: CanvasRenderingContext2D;
  id: ImageData;
}
let sc: Scratch | null = null;
/**
 * Pre-baked unlit cells, plus what it was baked for so a stale bake re-bakes itself. Kept as
 * four scalars rather than one template string: `gridBg()` runs every frame, and building a
 * string 60×/s purely to notice a change that happens on a resolution or shape switch is
 * pure GC churn.
 */
let bgCv: HTMLCanvasElement | null = null;
let bgCols = -1;
let bgRows = -1;
let bgPix = '';
let bgW = -1;
let bgH = -1;
/** grid lines, high res only — the blit emits contiguous blocks and these cut them apart */
let gapCv: HTMLCanvasElement | null = null;

/** smoothed glow/pixel colours — lerped toward their targets each frame */
export const glowCur = { r: 53, g: 242, b: 211 };
const pixCur = { r: 53, g: 242, b: 211 };

function ctx2d(cv: HTMLCanvasElement, o?: CanvasRenderingContext2DSettings) {
  const c = cv.getContext('2d', o);
  if (!c) throw new Error('2d context unavailable');
  return c;
}

/**
 * Append one grid cell to the current path, in the shape the viewer picked.
 *
 * Lit and unlit cells go through here together: the background used to hard-code a rounded
 * square, so picking BLOCK or DOT reshaped the face and left the grid behind it soft.
 * `k` scales the cell inside its slot — unlit cells sit a little smaller, which is what
 * reads as depth between the panel and what is lit on it.
 */
function cellPath(c: CanvasRenderingContext2D, x: number, y: number, s: number, shape: PixShape, k: number): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  if (shape === 'circle') {
    const r = s * 0.42 * k;
    c.moveTo(cx + r, cy); // no line from the previous cell when many share one path
    c.arc(cx, cy, r, 0, 7);
    return;
  }
  const w = s * 0.82 * k;
  c.roundRect(cx - w / 2, cy - w / 2, w, w, (shape === 'square' ? s * 0.05 : s * 0.26) * k);
}

/** The screen behind the face; matches `--screen` in styles/base.css. */
export const SCREEN_BG = '#110f14';

/**
 * The unlit panel behind the face: every cell, in one path, on the screen colour.
 *
 * The screen colour is baked in rather than filled per frame: a full-screen fill followed
 * by this panel is a fixed pair of operations that
 * only changes when the resolution or the cell shape does — so it belongs here, once, and
 * saves one full-screen pass on every frame.
 */
function bakeBg(): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = view.CWD;
  cv.height = view.CHD;
  const b = ctx2d(cv);
  b.fillStyle = SCREEN_BG;
  b.fillRect(0, 0, view.CWD, view.CHD);
  b.scale(DPR, DPR);
  b.fillStyle = 'rgba(62,56,66,.35)';
  const s = view.CW / cols;
  // one path, one fill: at 256 columns this is ~37k cells and a fill each turns a
  // resolution change into a visible stall
  b.beginPath();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) cellPath(b, x * s, y * s, s, S.pix, 0.9);
  }
  b.fill();
  return cv;
}

function bakeGaps(): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = view.CWD;
  cv.height = view.CHD;
  const g = ctx2d(cv);
  g.strokeStyle = 'rgba(0,0,0,.55)';
  g.lineWidth = 1;
  g.beginPath();
  const cs = view.CWD / cols;
  const rs = view.CHD / rows;
  for (let x = 1; x < cols; x++) {
    g.moveTo(x * cs + 0.5, 0);
    g.lineTo(x * cs + 0.5, view.CHD);
  }
  for (let y = 1; y < rows; y++) {
    g.moveTo(0, y * rs + 0.5);
    g.lineTo(view.CWD, y * rs + 0.5);
  }
  g.stroke();
  return cv;
}

export function setRes(n: number, skipSave = false): void {
  S.res = n;
  if (!skipSave) save();
  gridOff = n === 0;
  // The grid is the only reader of `src`; at MAX it is blitted whole instead, so the surface
  // has to go back on the GPU or that blit turns into a full-screen upload every frame. The
  // default staged pipeline also keeps `src` GPU-backed while the grid is on — only FAST_GRID
  // reads it straight off the CPU.
  setSrcReadback(!gridOff && FAST_GRID);
  if (gridOff) {
    sc = null;
    bgCv = null;
    gapCv = null;
    return;
  }
  bgCv = null; // gridBg() re-bakes on demand; it also tracks the cell shape
  cols = n;
  rows = Math.max(4, Math.round((cols * view.CH) / view.CW));

  const cells = cols * rows;
  inten = new Float32Array(cells);
  colR = new Uint8Array(cells);
  colG = new Uint8Array(cells);
  colB = new Uint8Array(cells);

  const downCv = document.createElement('canvas');
  downCv.width = cols;
  downCv.height = rows;
  let midCv: HTMLCanvasElement | null = null;
  let mid: CanvasRenderingContext2D | null = null;
  if (!FAST_GRID) {
    midCv = document.createElement('canvas');
    midCv.width = cols;
    midCv.height = rows;
    mid = ctx2d(midCv);
  }
  const upCv = document.createElement('canvas');
  upCv.width = cols;
  upCv.height = rows;
  const up = ctx2d(upCv);
  sc = {
    downCv,
    down: ctx2d(downCv, { willReadFrequently: true }),
    midCv,
    mid,
    upCv,
    up,
    id: up.createImageData(cols, rows),
  };

  // Gap lines are only for the dense path: there the grid is blitted as one image, so lit
  // cells arrive as contiguous blocks and the lines are what separates them back into
  // pixels. The unlit panel is baked at every resolution — it used to be skipped here, and
  // that is why the background vanished from 192 up instead of only at MAX.
  gapCv = cols < BLIT_THRESHOLD ? null : bakeGaps();
}

onResize(() => setRes(S.res, true));

export function isGridOff(): boolean {
  return gridOff;
}
export const gridInfo = (): { off: boolean; cols: number; rows: number } => ({
  off: gridOff,
  cols,
  rows,
});
/**
 * The unlit panel, baked lazily. Keying the bake on shape and size means a change to
 * PIXEL GEOMETRY reaches the background too, without every caller that can set it having
 * to know it must invalidate anything.
 */
export function gridBg(): HTMLCanvasElement | null {
  if (gridOff || !S.bg) return null;
  if (
    !bgCv ||
    bgCols !== cols ||
    bgRows !== rows ||
    bgPix !== S.pix ||
    bgW !== view.CWD ||
    bgH !== view.CHD
  ) {
    bgCv = bakeBg();
    bgCols = cols;
    bgRows = rows;
    bgPix = S.pix;
    bgW = view.CWD;
    bgH = view.CHD;
  }
  return bgCv;
}
export function gridGaps(): HTMLCanvasElement | null {
  return gapCv;
}

// glow/pix targets are resolved every frame; parsing the same hex 120×/s is pure GC churn
const RGB_CACHE = new Map<string, RGB>();
function rgb(hex: string): RGB {
  let v = RGB_CACHE.get(hex);
  if (!v) {
    if (RGB_CACHE.size > 128) RGB_CACHE.clear(); // colour-picker drags can mint endless hexes
    v = hex2rgb(hex);
    RGB_CACHE.set(hex, v);
  }
  return v;
}

function glowTarget(): RGB {
  if (S.glowMode === 'custom') return rgb(S.glowCustom);
  if (S.glowMode === 'emotion') {
    const h = EMO_GLOW[getEmotion()];
    return h ? rgb(h) : MAIN;
  }
  return MAIN;
}

/** null = keep each cell's own sampled colour */
function pixTarget(): RGB | null {
  if (S.pixMode === 'custom') return rgb(S.pixCustom);
  if (S.pixMode === 'emotion') {
    const h = EMO_GLOW[getEmotion()];
    return h ? rgb(h) : MAIN;
  }
  return null;
}

/**
 * The filter the MAX tint desaturates through, as a string the context understands.
 *
 * Two jobs. `grayscale` is what keeps the tint the colour the viewer picked: a `multiply`
 * over the source as it stands would return the theme colour times that colour — teal over
 * NEON, and something muddy and dark for every other pair.
 *
 * `brightness` then rescales what is left so that a fully lit face pixel — the theme colour
 * at alpha 1 — comes out white and therefore takes the tint at full strength, which is what
 * the grid path does when it clamps `inten * 1.15` at 1. The divisor is the theme's own luma
 * rather than a constant, because luma is not brightness: CRIMSON's #ff3355 weighs 0.38 where
 * NEON's #35f2d3 weighs 0.78, so one fixed gain would leave the red themes drawing MAX at
 * half the brightness of 128 and the pale ones clipping.
 *
 * Cached against the theme's hex: this is read every frame and the string is only ever
 * rebuilt when the palette changes.
 */
let tintFilter = '';
let tintFilterFor = '';
function maxTintFilter(): string {
  if (tintFilterFor !== MAIN.hex) {
    tintFilterFor = MAIN.hex;
    // Rec. 709 — the weights `grayscale(1)` itself uses, so this predicts its output exactly
    const luma = Math.max(1, 0.2126 * MAIN.r + 0.7152 * MAIN.g + 0.0722 * MAIN.b);
    tintFilter = `grayscale(1) brightness(${((1.15 * 255) / luma).toFixed(3)})`;
  }
  return tintFilter;
}

/** Lerp the smoothed colours toward their targets. */
export function stepColors(dt: number): void {
  const k = Math.min(1, dt * 5);
  const g = glowTarget();
  glowCur.r += (g.r - glowCur.r) * k;
  glowCur.g += (g.g - glowCur.g) * k;
  glowCur.b += (g.b - glowCur.b) * k;
  const p = pixTarget() ?? MAIN;
  pixCur.r += (p.r - pixCur.r) * k;
  pixCur.g += (p.g - pixCur.g) * k;
  pixCur.b += (p.b - pixCur.b) * k;
}

/**
 * Downsample `src` into the cell grid and paint the pixels into `pix`.
 * Two paths: an ImageData blit for dense grids, per-cell paths for chunky ones
 * (only the latter can render round/square cell shapes).
 */
export function pixelate(): void {
  const pc = pix.ctx;
  const forced = pixTarget();
  pc.setTransform(1, 0, 0, 1, 0, 0);

  if (gridOff) {
    // `copy` replaces the whole destination, alpha included, so it is the clear and the draw
    // in one full-screen pass instead of two
    pc.globalCompositeOperation = 'copy';
    if (forced) {
      /*
       * Tinting has to keep the brightness, and here the brightness lives in RGB.
       *
       * The grid path can replace colour outright because it has already moved brightness
       * into the alpha channel (`inten`). Nothing does that at MAX: the frame arrives whole,
       * and the darker parts of the face are darker *colours* at the same alpha. The pupil is
       * the case that showed it — a fill at .92 over an eye at 1, so after the blend both are
       * opaque and their entire difference is in RGB. `source-in` plus a flat fill, which is
       * what this was, keeps only the source alpha: both came out the same colour and the eye
       * went flat.
       *
       * So the colour arrives as a `multiply` over a desaturated copy instead — the same
       * three steps as `tintPass` in effects.ts: copy the source, blend the colour over it,
       * then `destination-in` the source again to take back the mask the flooding fill
       * destroyed. See `maxTintFilter` for what the desaturation has to do to leave the
       * viewer's colour the colour they picked.
       */
      pc.filter = maxTintFilter();
      pc.drawImage(src.cv, 0, 0);
      pc.filter = 'none';
      pc.globalCompositeOperation = 'multiply';
      pc.fillStyle = `rgb(${pixCur.r | 0},${pixCur.g | 0},${pixCur.b | 0})`;
      pc.fillRect(0, 0, view.CWD, view.CHD);
      pc.globalCompositeOperation = 'destination-in';
      pc.drawImage(src.cv, 0, 0);
    } else {
      pc.drawImage(src.cv, 0, 0);
    }
    pc.globalCompositeOperation = 'source-over';
    return;
  }
  if (!sc) return;

  if (FAST_GRID) {
    // One scale, CPU to CPU — `src` is a readable surface whenever FAST_GRID is on. `copy`
    // overwrites alpha too, so no clearRect is needed first.
    sc.down.globalCompositeOperation = 'copy';
    sc.down.drawImage(src.cv, 0, 0, cols, rows);
    sc.down.globalCompositeOperation = 'source-over';
  } else if (sc.mid && sc.midCv) {
    // scale on the GPU first, then read back only the grid — see Scratch.midCv
    sc.mid.clearRect(0, 0, cols, rows);
    sc.mid.drawImage(src.cv, 0, 0, cols, rows);
    sc.down.globalCompositeOperation = 'copy'; // copy overwrites alpha, so no clearRect needed
    sc.down.drawImage(sc.midCv, 0, 0);
    sc.down.globalCompositeOperation = 'source-over';
  }
  const d = sc.down.getImageData(0, 0, cols, rows).data;
  // phosphor afterglow: a cell lights fast and fades over a few frames rather than snapping off
  const decay = 0.86;
  const cells = cols * rows;
  // hoisted out of the loop: `forced` cannot change mid-frame, and the branch was being
  // re-taken per cell to read three fields that were already known
  const fr = forced ? pixCur.r | 0 : 0;
  const fg = forced ? pixCur.g | 0 : 0;
  const fb = forced ? pixCur.b | 0 : 0;

  if (cols >= BLIT_THRESHOLD) {
    const o8 = sc.id.data;
    for (let i = 0; i < cells; i++) {
      const o = i * 4;
      const a3 = d[o + 3];
      /*
       * Nothing drawn here this frame, and nothing left over from the last one.
       *
       * Such a cell's output word is already fully transparent — the previous frame either
       * wrote alpha 0 or skipped it for the same reason, and `createImageData` starts
       * zeroed — so there is nothing to write, and `0 * 0.86` is still 0. The colour bytes
       * are left stale on purpose: at alpha 0 they are unreachable. This is most of the
       * panel most of the time, which is what makes it worth a branch.
       */
      if (a3 === 0 && inten[i] === 0) continue;
      const br = (Math.max(d[o], d[o + 1], d[o + 2]) / 255) * (a3 / 255);
      if (br > 0.05) {
        inten[i] += (br - inten[i]) * (br > inten[i] ? 0.5 : 0.14);
        colR[i] = d[o];
        colG[i] = d[o + 1];
        colB[i] = d[o + 2];
      } else inten[i] *= decay;

      if (forced) {
        o8[o] = fr;
        o8[o + 1] = fg;
        o8[o + 2] = fb;
      } else {
        o8[o] = colR[i];
        o8[o + 1] = colG[i];
        o8[o + 2] = colB[i];
      }
      o8[o + 3] = inten[i] > 0.03 ? Math.min(255, inten[i] * 1.15 * 255) : 0;
    }
    sc.up.putImageData(sc.id, 0, 0);
    pc.imageSmoothingEnabled = false;
    // the upscale covers every pixel, so `copy` stands in for the clear here too
    pc.globalCompositeOperation = 'copy';
    pc.drawImage(sc.upCv, 0, 0, view.CWD, view.CHD);
    pc.globalCompositeOperation = 'source-over';
    pc.imageSmoothingEnabled = true;
    return;
  }

  // the chunky path paints disjoint cell shapes, so it does need the surface cleared first
  pc.clearRect(0, 0, view.CWD, view.CHD);
  pc.setTransform(DPR, 0, 0, DPR, 0, 0);
  const s = view.CW / cols;
  const shape = S.pix;
  // Most cells share a handful of colours; setting fillStyle is a string parse, so quantise
  // alpha to 1/64 and only touch it when the packed key actually changes. The fill() is then
  // batched per colour run rather than done per cell: cells occupy disjoint slots, so a
  // hundred non-overlapping subpaths fill identically to a hundred separate fills, and an
  // eye interior saturates to one flat colour and collapses into a single run. `cellPath`
  // starts each cell with an explicit moveTo for exactly this reason.
  let lastKey = -1;
  let open = false;
  // column/row counters instead of `i % cols` and `(i / cols) | 0` per cell. Kept as
  // integers multiplied by `s` rather than an accumulated `x += s`: an accumulator drifts in
  // the last bits and would move cell edges by a fraction of a pixel.
  let col = -1;
  let row = 0;
  for (let i = 0; i < cells; i++) {
    if (++col === cols) {
      col = 0;
      row++;
    }
    const o = i * 4;
    const a3 = d[o + 3];
    if (a3 === 0 && inten[i] === 0) continue; // see the blit path for why this is exact
    const br = (Math.max(d[o], d[o + 1], d[o + 2]) / 255) * (a3 / 255);
    if (br > 0.05) {
      inten[i] += (br - inten[i]) * (br > inten[i] ? 0.5 : 0.14);
      colR[i] = d[o];
      colG[i] = d[o + 1];
      colB[i] = d[o + 2];
    } else inten[i] *= decay;

    if (inten[i] <= 0.03) continue;
    const aq = (Math.min(1, inten[i] * 1.15) * 64) | 0;
    const r = forced ? fr : colR[i];
    const gr = forced ? fg : colG[i];
    const b = forced ? fb : colB[i];
    const key = ((r * 256 + gr) * 256 + b) * 65 + aq;
    if (key !== lastKey) {
      if (open) pc.fill();
      lastKey = key;
      pc.fillStyle = `rgba(${r},${gr},${b},${aq / 64})`;
      pc.beginPath();
      open = true;
    }
    cellPath(pc, col * s, row * s, s, shape, 1);
  }
  if (open) pc.fill();
}
