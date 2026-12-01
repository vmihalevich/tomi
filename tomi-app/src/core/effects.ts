import { DPR, view, out, pix, txtL, onResize } from './canvas';
import { S } from '@/settings/store';
import { glowCur, isGridOff, gridBg, gridGaps, pixelate, SCREEN_BG } from './grid';

/**
 * Glow is a gaussian blur of the whole frame — the most expensive filter in the
 * pipeline. Blurring a quarter-res copy with a quarter radius and letting drawImage
 * scale it back up is visually identical for a glow (it's blurry by definition) and
 * costs ~1/16 of the full-res pass.
 */
const GLOW_DOWN = 4;
let glowS: { cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;

function sizeGlow(): void {
  const cv = glowS?.cv ?? document.createElement('canvas');
  cv.width = Math.max(1, Math.round(view.CWD / GLOW_DOWN));
  cv.height = Math.max(1, Math.round(view.CHD / GLOW_DOWN));
  glowS = { cv, ctx: cv.getContext('2d')! };
}

let scanPat: CanvasPattern | null = null;
let vinCv: HTMLCanvasElement | null = null;

/** set by the frame that drew into the text layer */
let txtOn = false;
export function setTxtOn(v: boolean): void {
  txtOn = v;
}

function buildPatterns(): void {
  const gc = out.ctx;

  const st = document.createElement('canvas');
  st.width = 8;
  st.height = 3 * DPR;
  const sx = st.getContext('2d')!;
  sx.fillStyle = 'rgba(0,0,0,.28)';
  sx.fillRect(0, 0, 8, DPR);
  scanPat = gc.createPattern(st, 'repeat');
}

/** Full-screen canvas, so it is baked on first use and re-baked only when the viewport changed. */
function vignette(): HTMLCanvasElement {
  if (vinCv && vinCv.width === view.CWD && vinCv.height === view.CHD) return vinCv;
  const cv = vinCv ?? document.createElement('canvas');
  cv.width = view.CWD;
  cv.height = view.CHD;
  const vx = cv.getContext('2d')!;
  const g = vx.createRadialGradient(
    view.CWD / 2, view.CHD / 2, Math.min(view.CWD, view.CHD) * 0.38,
    view.CWD / 2, view.CHD / 2, Math.max(view.CWD, view.CHD) * 0.62,
  );
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,.55)');
  vx.fillStyle = g;
  vx.fillRect(0, 0, view.CWD, view.CHD);
  vinCv = cv;
  return cv;
}

onResize(buildPatterns);
onResize(() => {
  if (glowS) sizeGlow();
});

/** Pixelate this frame's `src`, then composite glow and the enabled CRT filters on top. */
export function composite(): void {
  pixelate();

  const gc = out.ctx;
  const { CWD, CHD } = view;
  gc.setTransform(1, 0, 0, 1, 0, 0);

  // The screen colour lives inside the baked panel, so one `copy` replaces the fill-then-draw
  // pair. `gridBg()` already returns null when the grid is off or the panel is disabled,
  // and only then does the screen colour have to be painted here.
  const bg = gridBg();
  if (bg) {
    gc.globalCompositeOperation = 'copy';
    gc.drawImage(bg, 0, 0);
    gc.globalCompositeOperation = 'source-over';
  } else {
    gc.fillStyle = SCREEN_BG;
    gc.fillRect(0, 0, CWD, CHD);
  }

  if (S.glowMode !== 'off') {
    if (!glowS) sizeGlow();
    const g = glowS!.ctx;
    const gw = glowS!.cv.width;
    const gh = glowS!.cv.height;
    g.clearRect(0, 0, gw, gh);
    g.filter = `blur(${(7 * DPR) / GLOW_DOWN}px)`;
    g.drawImage(pix.cv, 0, 0, gw, gh);
    g.filter = 'none';
    if (S.glowMode !== 'pixels') {
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = `rgb(${glowCur.r | 0},${glowCur.g | 0},${glowCur.b | 0})`;
      g.fillRect(0, 0, gw, gh);
      g.globalCompositeOperation = 'source-over';
    }
    gc.save();
    gc.globalAlpha = S.glowMode === 'pixels' ? 0.75 : 0.85;
    gc.drawImage(glowS!.cv, 0, 0, CWD, CHD);
    gc.restore();
  }

  gc.drawImage(pix.cv, 0, 0);

  const gaps = gridGaps();
  if (!isGridOff() && gaps) gc.drawImage(gaps, 0, 0);

  if (txtOn) gc.drawImage(txtL.cv, 0, 0);
  if (S.scan && scanPat) {
    gc.fillStyle = scanPat;
    gc.fillRect(0, 0, CWD, CHD);
  }
  if (S.vin) gc.drawImage(vignette(), 0, 0);
}
