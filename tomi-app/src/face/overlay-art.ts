import { DROP } from '@/config/themes';

/**
 * Drops: the tear, the bead of sweat, the sobbing streams.
 *
 * Procedural, in the face's own vocabulary, like every overlay module: overlay-worn.ts (eyewear,
 * ear cups, hats), overlay-props.ts (objects), overlay-sky.ts (weather and everything in the air).
 */

/**
 * Append one drop's outline to the current path. `hi` appends its highlight instead.
 *
 * Split out from `drawDrop` so several drops can share two fills. One drop costs two calls
 * and that is fine; `sobbing` puts four on screen at once and paid eight for a picture that
 * is the same colour throughout.
 */
export function dropPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  hi = false,
): void {
  if (hi) {
    c.moveTo(x - s * 0.06, y - s * 0.1);
    c.ellipse(x - s * 0.26, y - s * 0.1, s * 0.2, s * 0.32, 0, 0, 7);
    return;
  }
  c.moveTo(x, y - s * 1.5);
  c.quadraticCurveTo(x + s, y - s * 0.2, x + s * 0.72, y + s * 0.55);
  c.quadraticCurveTo(x, y + s * 1.5, x - s * 0.72, y + s * 0.55);
  c.quadraticCurveTo(x - s, y - s * 0.2, x, y - s * 1.5);
  c.closePath();
}

/** The colours a drop is painted in, so a batched caller can set them itself. */
export const DROP_FILL = DROP;
export const DROP_HI = 'rgba(255,255,255,.8)';

/** A single fat drop, used for the tear and the bead of sweat. */
export function drawDrop(c: CanvasRenderingContext2D, x: number, y: number, s: number, a: number): void {
  c.save();
  c.globalAlpha = a;
  c.fillStyle = DROP_FILL;
  c.beginPath();
  dropPath(c, x, y, s);
  c.fill();
  c.globalAlpha = a * 0.75;
  c.fillStyle = DROP_HI;
  c.beginPath();
  dropPath(c, x, y, s, true);
  c.fill();
  c.restore();
}
