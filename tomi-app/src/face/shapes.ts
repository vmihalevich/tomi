import { EYE_LINE } from './model';

export function drawHeart(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  col: string,
): void {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.fillStyle = col;
  c.beginPath();
  c.moveTo(0, 0.38);
  c.bezierCurveTo(0.38, 0.1, 0.52, -0.14, 0.28, -0.34);
  c.bezierCurveTo(0.1, -0.46, 0, -0.3, 0, -0.16);
  c.bezierCurveTo(0, -0.3, -0.1, -0.46, -0.28, -0.34);
  c.bezierCurveTo(-0.52, -0.14, -0.38, 0.1, 0, 0.38);
  c.closePath();
  c.fill();
  c.restore();
}

/**
 * Archimedean spiral. Under two turns on purpose: at 64 columns a third turn leaves less
 * than a cell between the arms and the whole eye downsamples into a solid ring.
 */
export function drawSpiral(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  R: number,
  rot: number,
  col: string,
  a: number,
): void {
  const TURNS = 1.8;
  const STEPS = 64;
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = a;
  c.strokeStyle = col;
  c.lineWidth = Math.max(EYE_LINE, R * 0.2);
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const an = t * TURNS * Math.PI * 2;
    const px = Math.cos(an) * R * t;
    const py = Math.sin(an) * R * t;
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  }
  c.stroke();
  c.restore();
}

/**
 * Dollar sign as strokes rather than a glyph: a font-rendered $ collapses into a smudge when
 * the face is downsampled to 24 columns. Two elliptic bowls make the S, so every end is a round cap.
 */
export function drawMoney(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  col: string,
  a: number,
): void {
  const k = s * 0.42;
  const rx = k * 1.2;
  c.save();
  c.translate(x, y);
  c.globalAlpha = a;
  c.strokeStyle = col;
  c.lineWidth = Math.max(EYE_LINE, s * 0.22);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.ellipse(0, -k, rx, k, 0, -0.45, Math.PI / 2, true);
  c.ellipse(0, k, rx, k, 0, -Math.PI / 2, Math.PI - 0.45);
  c.moveTo(0, -s * 1.08);
  c.lineTo(0, s * 1.08);
  c.stroke();
  c.restore();
}

/**
 * Chevron eye. `rot` 0 draws ∧; ±90° turns it into the > < squint. The apex is a fillet
 * rather than a joint, so it reads as a squeezed-shut eye and not as an arrowhead.
 */
export function drawChevron(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  col: string,
  a: number,
  lw: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = a;
  c.strokeStyle = col;
  c.lineWidth = lw;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-w / 2, h / 2);
  c.arcTo(0, -h / 2, w / 2, h / 2, Math.min(w, h) * 0.45);
  c.lineTo(w / 2, h / 2);
  c.stroke();
  c.restore();
}

/**
 * Wavy-line eye — the "unwell" eye, and the one silhouette the lid vocabulary genuinely
 * cannot reach: every combination of lids, crescents and a roundrect leaves a convex shape,
 * and the whole point of this one is that it wobbles.
 *
 * Two half-periods, and that is a measurement rather than a taste: at the default 64 columns
 * one cell is 7.5 logical px and an eye is ~11 cells wide, so two waves get 5.5 cells each
 * and three get 3.7 — at three the ribbon stopped being continuous and the eye downsampled
 * into scattered dots. The stroke is deliberately thick for the same reason.
 */
export function drawSquiggle(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  phase: number,
  col: string,
  a: number,
  lw: number,
): void {
  const STEPS = 26;
  const WAVES = 2;
  c.save();
  c.translate(x, y);
  c.globalAlpha = a;
  c.strokeStyle = col;
  c.lineWidth = lw;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const px = -w / 2 + w * t;
    const py = Math.sin(t * WAVES * Math.PI + phase) * (h / 2);
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  }
  c.stroke();
  c.restore();
}

/**
 * Solid triangle eye. `rot` 0 points up; π turns it into the stern downward wedge.
 *
 * Filled where the chevron is stroked, and that is the whole difference: at this size a
 * stroked outline reads as a mark drawn *near* the eye and a filled one reads as the eye.
 */
export function drawTriangle(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  col: string,
  a: number,
): void {
  const r = Math.min(w, h) * 0.32; // a soft wedge; a sharp vertex reads as hostile
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = a;
  c.fillStyle = col;
  c.strokeStyle = col;
  c.lineWidth = r * 2;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(0, -h / 2 + r);
  c.lineTo(w / 2 - r, h / 2 - r);
  c.lineTo(-w / 2 + r, h / 2 - r);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();
}

export function drawStar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  R: number,
  rot: number,
  col: string,
  a: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = a;
  c.fillStyle = col;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? R * 0.45 : R;
    const an = (i * Math.PI) / 5 - Math.PI / 2;
    const px = Math.cos(an) * r;
    const py = Math.sin(an) * r;
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  }
  c.closePath();
  c.fill();
  c.restore();
}
