import { C, type RGB } from '@/config/themes';

/**
 * Objects the overlay layer paints: the thermometer, the meal, the cloth and the car.
 *
 * Painters that share the `PropArt` signature take two animation scalars whose meaning is the
 * prop's own business; the catalogue row computes them from the gated phase and the live face,
 * which is where the face gets its say.
 */
type PropArt = (
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  main: RGB,
  acc: RGB,
  a: number,
  t: number,
  u: number,
) => void;

const TAU = Math.PI * 2;

/**
 * A thermometer in the mouth. `t` 0..1 is how far the mercury has climbed, `u` the flush.
 *
 * The column is the animation and it saturates: `t` comes off the row as a phase that
 * approaches 1 and stays there, because a thermometer that loops back to normal every few
 * seconds is a thermometer nobody is ill behind.
 */
export const drawThermo: PropArt = (c, x, y, main, _acc, a, t, u) => {
  c.save();
  c.translate(x, y);
  /*
   * 1.94 rad, which points the glass down and to the right, out of the frame's middle.
   *
   * The first version tilted it back over the shoulder at −0.42, which looks right written
   * down and puts the top of a 74 px tube at (204, 131) — inside the left eye. The bulb is
   * the end that goes in the mouth, so the tube has to leave the face, and the only direction
   * with nothing in it below the mouth is down-right. Anything above horizontal crosses an eye.
   */
  c.rotate(1.94);
  c.globalAlpha = a;
  const L = 74;
  c.fillStyle = 'rgba(236,244,248,.95)';
  c.beginPath();
  c.roundRect(-6, -L, 12, L, 6);
  c.fill();
  // the bulb at the bottom, in the mouth
  c.fillStyle = 'rgba(226,72,64,.95)';
  c.beginPath();
  c.arc(0, 2, 9, 0, 7);
  c.fill();
  // the column: red at the bottom, and the higher it goes the more it means
  const h = (L - 10) * Math.min(1, t);
  c.beginPath();
  c.roundRect(-3.5, -h, 7, h + 4, 3.5);
  c.fill();
  // the scale, one stroke of five ticks
  c.strokeStyle = C(main, 0.55);
  c.lineWidth = 2;
  c.beginPath();
  for (let i = 1; i <= 5; i++) {
    const ty = -(L - 8) * (i / 6);
    c.moveTo(4, ty);
    c.lineTo(9 + (i === 4 ? 4 : 0), ty);
  }
  c.stroke();
  if (u > 0.02) {
    // a flush of heat on the glass itself once it is well up the scale
    c.globalAlpha = a * u * 0.5;
    c.fillStyle = 'rgba(255,120,100,.9)';
    c.beginPath();
    c.roundRect(-7, -L - 2, 14, L + 4, 7);
    c.fill();
  }
  c.restore();
};

// ---- the meal, the mop and the cloth on the glass -------------------------------------

/**
 * A bowl of spaghetti with a fork in it. `t` is the twirl angle in radians, `u` 0..1 lifts
 * the fork toward the mouth.
 *
 * The bowl stays put and the fork travels, which is why they are one painter: the noodles are
 * strands hanging *between* the two, so their length is the distance between them and neither
 * half owns it. Four strands, drawn as one path — at 7.5 px a cell a fifth strand is
 * indistinguishable from a thicker fourth.
 */
export const drawSpaghetti: PropArt = (c, x, y, main, acc, a, t, u) => {
  c.save();
  c.globalAlpha = a;
  // the bowl: a shallow half-round with a rim, on the bottom edge of the frame
  c.fillStyle = C(main, 0.9);
  c.beginPath();
  c.moveTo(x - 52, y);
  c.quadraticCurveTo(x, y + 40, x + 52, y);
  c.closePath();
  c.fill();
  c.fillStyle = C(main, 0.7);
  c.beginPath();
  c.roundRect(x - 58, y - 8, 116, 9, 4.5);
  c.fill();
  // the pile in it, in the accent so the food is not the same colour as the china
  c.fillStyle = C(acc, 0.7);
  c.beginPath();
  c.ellipse(x, y - 8, 42, 13, 0, Math.PI, TAU);
  c.fill();

  const fy = y - 54 - u * 46;
  // the strands, lifted and twisting: one path, four quadratics
  c.strokeStyle = C(acc, 0.85);
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const sx = x - 18 + i * 12;
    const sw = Math.sin(t + i * 1.6) * 13;
    c.moveTo(x + Math.sin(t) * 6, fy + 8);
    c.quadraticCurveTo(sx + sw, (fy + y) / 2, sx - sw * 0.6, y - 14);
  }
  c.stroke();

  // the fork: a shaft and three tines, turned by the twirl
  c.save();
  c.translate(x + Math.sin(t) * 6, fy);
  c.rotate(Math.sin(t) * 0.5);
  c.strokeStyle = C(main, 0.95);
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(0, 6);
  c.lineTo(0, -44);
  for (let i = -1; i <= 1; i++) {
    c.moveTo(i * 8, 6);
    c.lineTo(i * 8, -6);
  }
  c.moveTo(-8, -6);
  c.lineTo(8, -6);
  c.stroke();
  c.restore();
  c.restore();
};

/**
 * A folded cloth. `rot` turns it; `wet` 0..1 darkens it.
 *
 * Not a `PropArt`: the mop and the screen wipe both place it by angle rather than by the
 * family's two scalars, and both move it every frame. It is a rounded rect with one folded
 * corner, which is the least a rag can be and still not read as a card — at this resolution
 * the fold is two cells and it is the only thing that says "cloth".
 */
export function drawCloth(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  w: number,
  main: RGB,
  a: number,
  wet: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = a;
  const h = w * 0.62;
  c.fillStyle = `rgba(${Math.round(218 - wet * 90)},${Math.round(232 - wet * 70)},${Math.round(240 - wet * 40)},.93)`;
  c.beginPath();
  c.roundRect(-w / 2, -h / 2, w, h, 6);
  c.fill();
  // the folded corner and a crease: two marks, both a whole cell wide
  c.fillStyle = C(main, 0.35 + wet * 0.25);
  c.beginPath();
  c.moveTo(w / 2 - h * 0.55, -h / 2);
  c.lineTo(w / 2, -h / 2);
  c.lineTo(w / 2, h * 0.05);
  c.closePath();
  c.fill();
  c.strokeStyle = C(main, 0.4);
  c.lineWidth = 3.4;
  c.beginPath();
  c.moveTo(-w / 2 + 6, -h * 0.1);
  c.quadraticCurveTo(0, h * 0.14, w / 2 - 8, -h * 0.06);
  c.stroke();
  c.restore();
}

// ---- the car -------------------------------------------------------------------------

/**
 * The dashboard fascia and the top of the steering wheel over it.
 *
 * Only the upper rim is on screen: the wheel is 228 px across with its centre 66 px *below*
 * the frame, which is what a wheel looks like from behind it and is also what keeps it out of
 * the way — the crown of the arc reaches y 222, twelve pixels under the mouth box's floor at
 * 216, so a face can talk over the top of it. Drawing the whole wheel small instead would put
 * a rim through the mouth and cost more pixels for a smaller picture.
 *
 * The fascia is what makes the arc read. An arc alone is an arc; an arc rising out of a solid
 * band along the bottom edge is a wheel in a car, and the band is also what the road's near
 * dashes disappear behind. Two shapes for the whole interior.
 *
 * `tilt` in radians turns the wheel — the fascia stays put, because the car does not roll.
 */
export function drawWheel(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  tilt: number,
  main: RGB,
  a: number,
): void {
  c.save();
  c.globalAlpha = a;
  // the fascia: a band across the foot of the frame, drawn a little wider than the frame so
  // its rounded corners never appear
  c.fillStyle = 'rgba(16,22,28,.92)';
  c.beginPath();
  c.roundRect(-20, 246, 520, 40, 6);
  c.fill();
  c.strokeStyle = C(main, 0.7);
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(-20, 248);
  c.lineTo(500, 248);
  c.stroke();

  c.translate(cx, cy);
  c.rotate(tilt);
  c.strokeStyle = C(main, 0.95);
  // 11 px, not the brow's 9: the rim is the one shape in this element that has to survive
  // being a circle at 64 columns, and a circle loses more to the grid than a straight line
  c.lineWidth = 11;
  c.lineCap = 'round';
  c.beginPath();
  c.arc(0, 0, r, Math.PI, TAU);
  c.stroke();
  // the two upper spokes, leaving the rim at ten and two o'clock. Their inner ends run off
  // the bottom of the frame with the hub, which is fine: what has to read is that the rim is
  // attached to something, and two stubs say it
  c.lineWidth = 9;
  c.beginPath();
  for (const sx of [-1, 1]) {
    c.moveTo(sx * r * Math.sin(1.05), -r * Math.cos(1.05));
    c.lineTo(sx * r * 0.3 * Math.sin(1.05), -r * 0.3 * Math.cos(1.05));
  }
  c.stroke();
  c.restore();
}

/**
 * A speedometer: a dial, a scale, and a needle at `v` of full scale (0..1).
 *
 * The needle is the part the owner named twice, so it is the brightest thing in the element —
 * accent-coloured, 6 px, with a tail past the hub, so the eye reads a needle rather than a
 * tick that happens to be longer. It sweeps 240 degrees, from 150 to 390, which is where a
 * car puts it.
 *
 * The ticks are seven and not twelve. Twelve at this radius put two of them inside one cell,
 * so the scale downsampled to an even grey ring — the spotlight's defect in miniature, and
 * the fix is the same one: fewer marks, each a whole cell wide.
 */
export function drawSpeedo(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  v: number,
  main: RGB,
  acc: RGB,
  a: number,
): void {
  const A0 = Math.PI * (150 / 180);
  const SWEEP = Math.PI * (240 / 180);
  c.save();
  c.translate(cx, cy);
  c.globalAlpha = a;
  c.fillStyle = 'rgba(14,20,26,.72)';
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.fill();
  c.strokeStyle = C(main, 0.9);
  c.lineWidth = 5;
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.stroke();
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < 7; i++) {
    const an = A0 + (i / 6) * SWEEP;
    const co = Math.cos(an);
    const si = Math.sin(an);
    c.moveTo(co * (r - 15), si * (r - 15));
    c.lineTo(co * (r - 5), si * (r - 5));
  }
  c.stroke();
  const na = A0 + Math.min(1, Math.max(0, v)) * SWEEP;
  c.strokeStyle = C(acc, 0.95);
  c.lineWidth = 6;
  c.beginPath();
  c.moveTo(-Math.cos(na) * 12, -Math.sin(na) * 12);
  c.lineTo(Math.cos(na) * (r - 12), Math.sin(na) * (r - 12));
  c.stroke();
  c.fillStyle = C(acc, 0.95);
  c.beginPath();
  c.arc(0, 0, 6.5, 0, TAU);
  c.fill();
  c.restore();
}
