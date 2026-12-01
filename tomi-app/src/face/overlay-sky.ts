import { C, GOLD, DROP, type RGB } from '@/config/themes';
import { CURVES, POOLS, speckGone, stepCurve } from './overlay-model';

/**
 * The weather, and everything else that happens in the air around the face.
 *
 * Two rules hold this module together.
 *
 * **Pools, never objects.** The particle module next door pays an allocation per spawn and
 * that is fine at one particle every few hundred milliseconds. Rain is a pool of forty-six drops at
 * once, respawning continuously for as long as it rains, so every element here owns a
 * `Float32Array` per attribute, sized once at module load, and recycles by index. Nothing in
 * this file allocates on a frame — not an array, not a colour string, not a font.
 *
 * **One path where the eye cannot tell the difference.** Twenty-six snowflakes are one
 * `beginPath` and one `fill`; a per-flake fill would be twenty-six state changes to vary an
 * alpha nobody can see at 64 grid columns. Where a difference *is* visible — a bolt of
 * lightning against its own wash of light — it gets its own path and the cost is stated in
 * the catalogue's op count.
 */

const TAU = Math.PI * 2;

/**
 * Every falling element draws one of each `SPARSE` from its pool, and the sky elements carry
 * `HUSH` on their alpha. Weather is a remark beside the face, not a second picture.
 */
const SPARSE = 2;
const HUSH = 0.6;

// ---- rain ------------------------------------------------------------------------------

const DROPS = POOLS.rain;
const dropX = new Float32Array(DROPS);
const dropY = new Float32Array(DROPS);
const dropV = new Float32Array(DROPS);
const dropL = new Float32Array(DROPS);
let dropsReady = false;

function seedDrops(): void {
  for (let i = 0; i < DROPS; i++) {
    dropX[i] = Math.random() * 520 - 20;
    dropY[i] = Math.random() * 300 - 30;
    dropV[i] = 300 + Math.random() * 260;
    dropL[i] = 12 + Math.random() * 16;
  }
  dropsReady = true;
}

/** The canopy line an umbrella puts over the head, in face coordinates. */
const CANOPY_Y = 40;
const CANOPY_HALF = 146;

/**
 * Rain.
 *
 * `shelter` is the umbrella's live intensity. A drop that would land inside the canopy is
 * recycled at the top of the frame instead of being drawn under it, so the umbrella actually
 * keeps the rain off rather than being a picture of an umbrella in the rain. Doing it in the
 * update rather than skipping the draw matters: a skipped draw leaves the drop falling
 * invisibly and it reappears below the canopy, which looks like rain leaking through.
 */
export function drawRain(
  c: CanvasRenderingContext2D,
  dt: number,
  a: number,
  wind: number,
  shelter: number,
): void {
  if (!dropsReady) seedDrops();
  const dry = shelter > 0.5;
  c.save();
  c.globalAlpha = a * 0.75 * HUSH;
  c.strokeStyle = DROP;
  c.lineWidth = 2.6;
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < DROPS; i += SPARSE) {
    dropY[i] += dropV[i] * dt;
    dropX[i] += wind * dt;
    if (dropY[i] > 300 || (dry && dropY[i] > CANOPY_Y && Math.abs(dropX[i] - 240) < CANOPY_HALF)) {
      dropY[i] = -20;
      dropX[i] = Math.random() * 520 - 20;
    }
    if (dropX[i] > 500) dropX[i] -= 520;
    else if (dropX[i] < -20) dropX[i] += 520;
    c.moveTo(dropX[i], dropY[i]);
    c.lineTo(dropX[i] - wind * 0.035, dropY[i] + dropL[i]);
  }
  c.stroke();
  c.restore();
}

// ---- snow ------------------------------------------------------------------------------

const FLAKES = POOLS.snow;
const flakeX = new Float32Array(FLAKES);
const flakeY = new Float32Array(FLAKES);
const flakeV = new Float32Array(FLAKES);
const flakeS = new Float32Array(FLAKES);
let flakesReady = false;

export function drawSnow(c: CanvasRenderingContext2D, dt: number, now: number, a: number): void {
  if (!flakesReady) {
    for (let i = 0; i < FLAKES; i++) {
      flakeX[i] = Math.random() * 500 - 10;
      flakeY[i] = Math.random() * 300 - 30;
      flakeV[i] = 24 + Math.random() * 30;
      flakeS[i] = 2.4 + Math.random() * 2.6;
    }
    flakesReady = true;
  }
  c.save();
  c.globalAlpha = a * 0.9 * HUSH;
  c.fillStyle = 'rgba(232,244,252,.95)';
  c.beginPath();
  for (let i = 0; i < FLAKES; i += SPARSE) {
    flakeY[i] += flakeV[i] * dt;
    if (flakeY[i] > 296) {
      flakeY[i] = -14;
      flakeX[i] = Math.random() * 500 - 10;
    }
    const x = flakeX[i] + Math.sin(now / 900 + i) * 9;
    c.moveTo(x + flakeS[i], flakeY[i]);
    c.arc(x, flakeY[i], flakeS[i], 0, 7);
  }
  c.fill();
  c.restore();
}

// ---- confetti --------------------------------------------------------------------------

const CONF = POOLS.confetti;
const confX = new Float32Array(CONF);
const confY = new Float32Array(CONF);
const confV = new Float32Array(CONF);
const confR = new Float32Array(CONF);
const confW = new Float32Array(CONF);
let confReady = false;

/**
 * Falling confetti.
 *
 * Two fills for thirty pieces: the quads are split into a main-colour half and an
 * accent-colour half and each half is one path. Per-piece rotation is done by hand — four
 * corners from a sine and a cosine — because `save`/`rotate`/`restore` per piece is thirty
 * transform pushes a frame to say the same thing.
 */
export function drawConfetti(
  c: CanvasRenderingContext2D,
  dt: number,
  main: RGB,
  acc: RGB,
  a: number,
  rate: number,
): void {
  if (!confReady) {
    for (let i = 0; i < CONF; i++) {
      confX[i] = Math.random() * 500 - 10;
      confY[i] = Math.random() * 300 - 40;
      confV[i] = 70 + Math.random() * 90;
      confR[i] = Math.random() * TAU;
      confW[i] = 1.4 + Math.random() * 3.4;
    }
    confReady = true;
  }
  for (let i = 0; i < CONF; i++) {
    confY[i] += confV[i] * rate * dt;
    confR[i] += confW[i] * dt;
    if (confY[i] > 296) {
      confY[i] = -16;
      confX[i] = Math.random() * 500 - 10;
    }
  }
  c.save();
  c.globalAlpha = a * 0.92;
  for (let half = 0; half < 2; half++) {
    c.fillStyle = C(half ? acc : main, 0.95);
    c.beginPath();
    for (let i = half; i < CONF; i += 2) {
      const w = 7;
      const h = 3.4;
      const cs = Math.cos(confR[i]);
      const sn = Math.sin(confR[i]);
      const x = confX[i] + Math.sin(confY[i] / 34 + i) * 12;
      const y = confY[i];
      c.moveTo(x + (-w * cs - -h * sn), y + (-w * sn + -h * cs));
      c.lineTo(x + (w * cs - -h * sn), y + (w * sn + -h * cs));
      c.lineTo(x + (w * cs - h * sn), y + (w * sn + h * cs));
      c.lineTo(x + (-w * cs - h * sn), y + (-w * sn + h * cs));
      c.closePath();
    }
    c.fill();
  }
  c.restore();
}

// ---- leaves ----------------------------------------------------------------------------

const LEAVES = POOLS.leaves;
const leafX = new Float32Array(LEAVES);
const leafY = new Float32Array(LEAVES);
const leafV = new Float32Array(LEAVES);
const leafP = new Float32Array(LEAVES);
let leavesReady = false;

/** Leaves on the wind: they cross the frame sideways and tumble as they go. */
export function drawLeaves(c: CanvasRenderingContext2D, dt: number, main: RGB, a: number): void {
  if (!leavesReady) {
    for (let i = 0; i < LEAVES; i++) {
      leafX[i] = Math.random() * 520 - 20;
      leafY[i] = Math.random() * 280;
      leafV[i] = 90 + Math.random() * 120;
      leafP[i] = Math.random() * TAU;
    }
    leavesReady = true;
  }
  c.save();
  c.globalAlpha = a * 0.85 * HUSH;
  c.fillStyle = C(main, 0.8);
  c.beginPath();
  for (let i = 0; i < LEAVES; i += SPARSE) {
    leafX[i] += leafV[i] * dt;
    leafP[i] += dt * 2.4;
    leafY[i] += Math.sin(leafP[i]) * 26 * dt;
    if (leafX[i] > 500) {
      leafX[i] = -20;
      leafY[i] = Math.random() * 260;
    }
    const x = leafX[i];
    const y = leafY[i] + Math.sin(leafP[i]) * 9;
    // the tumble is the width squashing to nothing and back — a leaf seen edge-on
    const w = 9 * Math.cos(leafP[i]);
    c.moveTo(x - 9, y);
    c.quadraticCurveTo(x, y - w, x + 9, y);
    c.quadraticCurveTo(x, y + w, x - 9, y);
  }
  c.fill();
  c.restore();
}

// ---- the sun ---------------------------------------------------------------------------

/**
 * The glare gradient, built once.
 *
 * `createLinearGradient` allocates, and this one never changes: the shaft runs from the same
 * corner to the same place on every frame, and the fade is done with `globalAlpha` instead of
 * baking the alpha into the stops.
 */
let glare: CanvasGradient | null = null;

const SUN_X = 398;
const SUN_Y = 40;

/** A hard sun in the corner, with rays and a narrow shaft of glare. */
export function drawSun(c: CanvasRenderingContext2D, now: number, a: number): void {
  c.save();
  a *= HUSH;
  c.globalAlpha = a;
  c.fillStyle = GOLD;
  c.beginPath();
  c.arc(SUN_X, SUN_Y, 30, 0, 7);
  c.fill();
  c.strokeStyle = GOLD;
  c.lineWidth = 6;
  c.lineCap = 'round';
  const spin = now / 4200;
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const an = spin + (i / 8) * TAU;
    const p = 40 + Math.sin(now / 620 + i) * 4;
    c.moveTo(SUN_X + Math.cos(an) * p, SUN_Y + Math.sin(an) * p);
    c.lineTo(SUN_X + Math.cos(an) * (p + 16), SUN_Y + Math.sin(an) * (p + 16));
  }
  c.stroke();
  /*
   * A shaft of glare, drawn as light rather than as a slab.
   *
   * The narrowing was already done once and it was not enough, because the problem is not the
   * *width* — it is that a flat fill has no structure for the grid to keep. At a 0.3 opacity
   * across a 164 px foot the downsample turned it into one uniform dead-grey field abutting
   * the right side of the face: scenery, and grey scenery at that, next to a face made of
   * light.
   *
   * So the body drops to 0.15 (it is now the *hint*, which is all a gradient can be at 7.5 px
   * a cell) and the reading is carried by three streaks along the shaft at 0.5 and a 7 px
   * width. Seven pixels is a whole cell, so a streak survives the downsample as a line; the
   * flat wash survived it as a wall. The foot also moved right, 348..438, which keeps the
   * whole thing clear of both the mouth (x 205..275) and the eye keep-out's x 346 — it lights
   * the air beside the face instead of standing in front of it.
   *
   * What actually says "blinding" is still the squint this overlay's bias puts on the eyes.
   */
  if (!glare) {
    glare = c.createLinearGradient(SUN_X, SUN_Y, 360, 270);
    glare.addColorStop(0, 'rgba(255,236,170,1)');
    glare.addColorStop(1, 'rgba(255,236,170,0)');
  }
  c.globalAlpha = a * 0.15;
  c.fillStyle = glare;
  c.beginPath();
  c.moveTo(SUN_X, SUN_Y);
  c.lineTo(438, 270);
  c.lineTo(348, 270);
  c.closePath();
  c.fill();
  c.globalAlpha = a * 0.5;
  c.strokeStyle = 'rgba(255,236,170,1)';
  c.lineWidth = 7;
  c.beginPath();
  for (let i = 0; i < 3; i++) {
    const foot = 356 + i * 36;
    // each streak starts a fifth of the way down its own line, so they fan out of the disc
    // instead of all converging on one point the grid would merge into a blob
    c.moveTo(SUN_X + (foot - SUN_X) * 0.2, SUN_Y + (270 - SUN_Y) * 0.2);
    c.lineTo(foot, 270);
  }
  c.stroke();
  c.restore();
}

// ---- night -----------------------------------------------------------------------------

const STARS = POOLS.stars;
const starX = new Float32Array(STARS);
const starY = new Float32Array(STARS);
const starS = new Float32Array(STARS);
const starP = new Float32Array(STARS);
let starsReady = false;

/**
 * A night sky: a crescent moon and a field of stars.
 *
 * The stars twinkle by radius rather than by alpha, which is what keeps every star
 * inside one path and one fill — an alpha per star would be thirty fills, and at grid
 * resolution a star that shrinks and one that dims are the same picture.
 */
export function drawNight(c: CanvasRenderingContext2D, now: number, a: number): void {
  if (!starsReady) {
    for (let i = 0; i < STARS; i++) {
      starX[i] = Math.random() * 470 + 5;
      // kept out of the lower middle, where the mouth and a held prop live
      starY[i] = Math.random() * (i % 3 ? 120 : 250) + 6;
      starS[i] = 1.3 + Math.random() * 2.1;
      starP[i] = Math.random() * TAU;
    }
    starsReady = true;
  }
  c.save();
  c.globalAlpha = a * 0.9 * HUSH;
  c.fillStyle = 'rgba(226,238,255,.95)';
  c.beginPath();
  // a third of the field: the brightest few read as a night sky, thirty read as noise
  for (let i = 0; i < STARS; i += 3) {
    const r = starS[i] * (0.6 + 0.4 * Math.sin(now / 620 + starP[i]));
    c.moveTo(starX[i] + r, starY[i]);
    c.arc(starX[i], starY[i], r, 0, 7);
  }
  c.fill();
  // the crescent: one full disc with a second, offset disc taken back out of the same path
  c.fillStyle = 'rgba(244,238,206,.95)';
  c.beginPath();
  c.arc(64, 44, 30, 0, 7);
  c.arc(80, 36, 27, 0, 7, true);
  c.fill();
  c.restore();
}

// ---- a spotlight -----------------------------------------------------------------------

let beam: CanvasGradient | null = null;

/**
 * A theatre spot from above: a cone of light and the pool it puts on the floor.
 *
 * The cone is its **edges**, and that is a measurement rather than a style.
 *
 * As a 0.34 fill of a near-white gradient it raised the mean of the eye band's *background*
 * from 0 to 106.5 of 255 while the face's own ink stayed at 146 — so the separation between
 * the face and its ground fell from 150.6 to 39.8, and the frame's mean brightness went up
 * 5.6x. On TRIUMPHANT, whose eyes are dim crescents, they simply disappeared inside the beam
 * during `stage_bow`. A spotlight brighter than the thing it lights is not a spotlight, it is
 * a wash, and `gloom` is the counter-example that shows the difference is measurable: it
 * *lowers* the ink and leaves the ground at 0.3, so the face stays the brightest thing on
 * screen and reads better than it did.
 *
 * Two rims at 0.55 with a 0.07 interior put the same light on screen where light actually
 * reads — at the boundary — and the cone is *wider* than it was so the rims fall outside the
 * published `EYE_KEEPOUT` band rather than on its edge: at eye height they cross x 116 and
 * x 364, so the beam frames the eyes instead of standing in them. (The first attempt put them
 * at 134 and 346, exactly on the boundary, and the glow pass spread them back inside — the eye
 * band's ground came out at 51.7 instead of the 19 the arithmetic promised. Widening the cone
 * is what fixed it, which is the opposite of what "too bright" sounds like it needs.)
 *
 * It also survives the grid better than the wash did, because a 7 px stroke is a whole cell
 * and a flat gradient downsampled to one uniform slab.
 */
export function drawSpotlight(c: CanvasRenderingContext2D, a: number, sway: number): void {
  const top = 240 + sway * 18;
  const foot = 240 + sway * 40;
  c.save();
  if (!beam) {
    beam = c.createLinearGradient(240, -40, 240, 260);
    beam.addColorStop(0, 'rgba(255,248,214,1)');
    beam.addColorStop(1, 'rgba(255,248,214,0)');
  }
  c.globalAlpha = a * 0.07;
  c.fillStyle = beam;
  c.beginPath();
  c.moveTo(top - 48, -40);
  c.lineTo(top + 48, -40);
  c.lineTo(foot + 212, 268);
  c.lineTo(foot - 212, 268);
  c.closePath();
  c.fill();
  c.globalAlpha = a * 0.55;
  c.strokeStyle = 'rgba(255,248,214,1)';
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(top - 48, -40);
  c.lineTo(foot - 212, 268);
  c.moveTo(top + 48, -40);
  c.lineTo(foot + 212, 268);
  c.stroke();
  // the pool is what says the beam lands on something; its rim carries it, for the same
  // reason the cone's does
  c.globalAlpha = a * 0.14;
  c.fillStyle = 'rgba(255,248,214,1)';
  c.beginPath();
  c.ellipse(foot, 262, 172, 22, 0, 0, 7);
  c.fill();
  c.globalAlpha = a * 0.5;
  c.lineWidth = 5;
  c.beginPath();
  c.ellipse(foot, 262, 172, 22, 0, 0, 7);
  c.stroke();
  c.restore();
}

// ---- lightning -------------------------------------------------------------------------

/** A cheap deterministic hash, so a bolt looks different every strike without a pool. */
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * How bright the strike is right now, 0..1, from the element's gated phase.
 *
 * Exported because the bias needs the same number as the draw — the flash makes the eyes
 * squint, and if the two computed it separately they would drift apart the first time either
 * one was edited.
 */
const boltFlash = (phase: number): number => stepCurve('bolt', phase);

export function drawLightning(c: CanvasRenderingContext2D, phase: number, a: number): void {
  const f = boltFlash(phase);
  if (f <= 0.01) return;
  const seed = Math.floor(phase / CURVES.bolt.period);
  c.save();
  // the wash first: the whole frame lifts, which is what a strike actually looks like
  c.globalAlpha = a * f * 0.22;
  c.fillStyle = 'rgba(240,248,255,1)';
  c.fillRect(0, 0, 480, 270);
  c.globalAlpha = a * Math.min(1, f * 1.4);
  c.strokeStyle = 'rgba(248,252,255,.95)';
  c.lineWidth = 5;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.beginPath();
  let x = 60 + hash(seed) * 340;
  c.moveTo(x, -10);
  for (let i = 1; i <= 5; i++) {
    x += (hash(seed * 7 + i) - 0.5) * 66;
    c.lineTo(x, -10 + i * 34);
  }
  c.stroke();
  c.restore();
}

// ---- music notes -----------------------------------------------------------------------

const NOTES = POOLS.notes;
const noteX = new Float32Array(NOTES);
const noteY = new Float32Array(NOTES);
const noteK = new Float32Array(NOTES);
let notesReady = false;
const NOTE_GLYPHS = ['♪', '♫', '♬'] as const;
/** the `font` shorthand, built once — assigning it re-parses on every set */
const NOTE_FONTS = ['700 17px monospace', '700 21px monospace', '700 25px monospace'] as const;

/**
 * Music notes rising past the head.
 *
 * `tight` 0..1 pulls the stream in toward the ear cups and starts it at ear height instead
 * of at the bottom of the frame — which is what makes the same element read as "music in the
 * air" alone and as "music coming out of these headphones" when a pair is on.
 */
export function drawNotes(
  c: CanvasRenderingContext2D,
  dt: number,
  now: number,
  acc: RGB,
  a: number,
  tight: number,
): void {
  if (!notesReady) {
    for (let i = 0; i < NOTES; i++) {
      noteX[i] = Math.random();
      noteY[i] = Math.random() * 200 + 40;
      noteK[i] = Math.random();
    }
    notesReady = true;
  }
  const y0 = 230 - tight * 96;
  const band = 118 + tight * 30;
  const spread = 62 - tight * 42;
  c.save();
  c.textAlign = 'center';
  for (let i = 0; i < NOTES; i++) {
    noteY[i] -= (26 + noteK[i] * 22) * dt;
    if (noteY[i] < -18) {
      noteY[i] = y0 + Math.random() * 30;
      noteX[i] = Math.random();
      noteK[i] = Math.random();
    }
    const s = i % 2 ? 1 : -1;
    const x = 240 + s * (band + noteX[i] * spread) + Math.sin(now / 700 + i * 2) * 9;
    // fade in at the bottom and out at the top, so nothing pops into existence
    const edge = Math.min(1, (y0 - noteY[i]) / 40, (noteY[i] + 18) / 50);
    c.globalAlpha = a * 0.9 * edge;
    c.fillStyle = C(acc, 1);
    const g = (i + ((noteK[i] * 3) | 0)) % 3;
    c.font = NOTE_FONTS[g];
    c.fillText(NOTE_GLYPHS[g], x, noteY[i]);
  }
  c.restore();
}

// ---- thoughts, dreams, Zs --------------------------------------------------------------

/**
 * A thought bubble beside the head: three swelling dots in a rounded cloud.
 *
 * The tether dots hang at x 352 and 366, clear of the widest eye's outer edge at 344. They
 * used to sit at 306 and 291 — inside the right eye, so the bubble appeared to be tethered
 * to the pupil. A trail is meant to come off the side of the head, and the side of this head
 * is where the eye stops.
 */
export function drawThoughts(c: CanvasRenderingContext2D, main: RGB, a: number, phase: number): void {
  c.save();
  c.globalAlpha = a;
  c.strokeStyle = C(main, 0.85);
  c.lineWidth = 5;
  c.fillStyle = 'rgba(10,14,18,.35)';
  c.beginPath();
  c.roundRect(330, 16, 118, 56, 26);
  c.fill();
  c.stroke();
  // both tether circles in one path: they are the same two colours as the bubble and a
  // second fill/stroke pair each buys nothing
  c.beginPath();
  for (let i = 0; i < 2; i++) {
    c.moveTo(352 + i * 14 + 9 - i * 3, 84 + i * 16);
    c.arc(352 + i * 14, 84 + i * 16, 9 - i * 3, 0, 7);
  }
  c.fill();
  c.stroke();
  c.fillStyle = C(main, 1);
  c.beginPath();
  for (let i = 0; i < 3; i++) {
    // the dots swell in sequence, which is the only motion a thought bubble needs
    const k = 0.55 + 0.45 * Math.sin(phase * 3.4 - i * 1.05);
    c.moveTo(362 + i * 24 + 6.5 * k, 44);
    c.arc(362 + i * 24, 44, 6.5 * k, 0, 7);
  }
  c.fill();
  c.restore();
}

/**
 * A dream: a cloud on the other side of the head with a moon and a star drifting inside it.
 *
 * Deliberately the mirror of the thought bubble — same cloud vocabulary, opposite side,
 * opposite gate. `thoughts` runs while the eyes are up and working; this one runs only while
 * they are shut, and freezes on a blink rather than restarting, because the phase is a
 * position along the drift and a blink is not a new dream.
 */
export function drawDream(c: CanvasRenderingContext2D, main: RGB, a: number, phase: number): void {
  c.save();
  c.globalAlpha = a;
  /*
   * The outline is 10 px, not 5, and that is the same defect the question mark had.
   *
   * A 5 px stroke against a 7.5 px cell averages to two thirds of one and disappears: on the
   * live grid `dream` showed only the crescent and the star *inside* the bubble, so the act it
   * exists for read as two loose marks in the corner rather than as a thought. The elements in
   * this file that do read are the ones at the brow's own weight — `halo` at 9, the bulb as a
   * filled disc — and the bubble is one of them now.
   */
  c.strokeStyle = C(main, 0.85);
  c.lineWidth = 10;
  c.fillStyle = 'rgba(10,14,18,.4)';
  c.beginPath();
  c.roundRect(14, 14, 126, 62, 28);
  c.fill();
  c.stroke();
  // mirrored from the thought bubble, and clear of the left eye's outer edge at x 136
  c.beginPath();
  for (let i = 0; i < 2; i++) {
    // and the tail circles are 12/9 rather than 9/6, for the same reason: a 6 px disc is
    // under a cell and contributed nothing but a smudge
    const r = 12 - i * 3;
    c.moveTo(128 - i * 14 + r, 84 + i * 16);
    c.arc(128 - i * 14, 84 + i * 16, r, 0, 7);
  }
  c.fill();
  c.stroke();
  // inside: a crescent and a star, drifting slowly across and back
  const dx = Math.sin(phase * 0.5) * 20;
  c.fillStyle = 'rgba(244,238,206,.95)';
  c.beginPath();
  c.arc(56 + dx, 46, 15, 0, 7);
  c.arc(64 + dx, 41, 13, 0, 7, true);
  c.fill();
  c.fillStyle = GOLD;
  const r = 4 + Math.sin(phase * 2.2) * 1.6;
  c.beginPath();
  c.moveTo(96 + dx + r, 38);
  c.arc(96 + dx, 38, r, 0, 7);
  c.moveTo(114 + dx + r * 0.7, 56);
  c.arc(114 + dx, 56, r * 0.7, 0, 7);
  c.fill();
  c.restore();
}

/** the Z fonts, pre-built: `font` re-parses the shorthand on every assignment */
const Z_FONTS: readonly string[] = Array.from(
  { length: 20 },
  (_, i) => `700 ${12 + i}px monospace`,
);

/** Z's drifting off the head — the overlay twin of the `zzz` particle effect. */
export function drawSnooze(c: CanvasRenderingContext2D, main: RGB, a: number, phase: number): void {
  c.save();
  c.globalAlpha = a;
  c.fillStyle = C(main, 0.95);
  c.textAlign = 'center';
  for (let i = 0; i < 3; i++) {
    const t = (phase * 0.34 + i / 3) % 1;
    c.globalAlpha = a * Math.min(1, (1 - t) * 2.2) * 0.95;
    c.font = Z_FONTS[Math.min(Z_FONTS.length - 1, (t * 16) | 0)];
    c.fillText('z', 338 + t * 54, 76 - t * 60);
  }
  c.restore();
}

// ---- bubbles --------------------------------------------------------------

const BUB = POOLS.bubbles;
const bubX = new Float32Array(BUB);
const bubY = new Float32Array(BUB);
const bubR = new Float32Array(BUB);
const bubV = new Float32Array(BUB);
/** how alive a bubble is, 0 = free to be respawned at the mouth */
const bubL = new Float32Array(BUB);

/**
 * Soap bubbles blown out of the mouth.
 *
 * `emit` is how wide the mouth is open, so the stream is driven by the mouth and by nothing
 * else — no gaze, no clock. A closed mouth blows none and the ones already out keep rising,
 * which is the behaviour that makes it read as breath rather than as a fountain.
 */
export function drawBubbles(
  c: CanvasRenderingContext2D,
  dt: number,
  a: number,
  emit: number,
): void {
  c.save();
  c.globalAlpha = a * 0.8;
  c.strokeStyle = 'rgba(206,236,252,.9)';
  c.lineWidth = 2.4;
  c.beginPath();
  // one spawn roll per free slot per frame, scaled by how open the mouth is: the rate is
  // the mouth and the pool size is the cap, so nothing here needs a timer of its own
  const chance = emit * dt * 5;
  for (let i = 0; i < BUB; i++) {
    if (bubL[i] <= 0) {
      if (Math.random() < chance) {
        bubX[i] = 240 + (Math.random() * 2 - 1) * 10;
        bubY[i] = 186;
        bubR[i] = 3.4 + Math.random() * 7;
        bubV[i] = 22 + Math.random() * 30;
        bubL[i] = 1;
      }
      continue;
    }
    bubY[i] -= bubV[i] * dt;
    bubX[i] += Math.sin(bubY[i] / 26 + i) * 14 * dt;
    bubL[i] -= dt * 0.32;
    if (bubY[i] < -12) bubL[i] = 0;
    const r = bubR[i] * Math.min(1, bubL[i] * 3);
    if (r < 0.5) continue;
    c.moveTo(bubX[i] + r, bubY[i]);
    c.arc(bubX[i], bubY[i], r, 0, 7);
  }
  c.stroke();
  c.restore();
}

/** Bubbles outlive the overlay's fade, so the pool has to be emptied when it goes away. */
export function resetBubbles(): void {
  bubL.fill(0);
}

// ---- singing ---------------------------------------------------------------------------

const SONG = POOLS.song;
/** progress along the note's own arc, 0..1; 0 means the slot is free */
const songP = new Float32Array(SONG);
const songS = new Float32Array(SONG);
const songK = new Float32Array(SONG);
const SONG_GLYPHS = ['♪', '♫', '♩'] as const;
const SONG_FLATS = ['♭', '♭', '♩'] as const;
/** pre-built, because assigning `font` re-parses the shorthand on every set */
const SONG_FONTS = ['700 24px monospace', '700 30px monospace', '700 27px monospace'] as const;

/**
 * Notes coming out of the mouth — the singing stream, and deliberately not the listening one.
 *
 * `notes` is music in the air around the head, or out of a pair of headphones: it rises in
 * two columns at the frame's edges and it never stops entirely. This one is *produced*, so
 * it is emitted from the mouth at a rate that is the mouth, exactly like the bubbles: a shut
 * mouth emits none and the notes already out finish their arc. Two elements, two readings of
 * the same idea, and an act that wants "listening to music" and one that wants "singing"
 * are no longer the same picture.
 *
 * The arc is the geometry that made it possible at all. The eyes span x 136..344 and
 * y 53..157, and a note rising straight up out of a mouth at (240, 186) spends a second and
 * a half inside the right eye. So the path fans *outward first*: by the time a note has
 * climbed to the eye box's lower edge it is already past x ±104, and everything after that
 * is outside the face. A note travelling up the middle of this face is not a stylistic
 * choice, it is a note nobody can see.
 *
 * `sad` 0..1 turns the sharps into flats and sends the arc downward instead — the same
 * element reading as a song or as a lament, off the mouth's own curve.
 */
export function drawSong(
  c: CanvasRenderingContext2D,
  dt: number,
  now: number,
  acc: RGB,
  a: number,
  emit: number,
  sad: number,
): void {
  /*
   * 7, not 4.5, and a slower arc below.
   *
   * At the first rates the sheet showed *three* notes in flight on a wide-open mouth and one
   * of them legible — a stream that reads as a stray glyph. A note lives 1/progress seconds,
   * so the in-flight count is the spawn rate times the life, and both had to move: more
   * often, and each one on screen longer.
   */
  const chance = emit * dt * 7;
  c.save();
  c.textAlign = 'center';
  for (let i = 0; i < SONG; i++) {
    if (songP[i] <= 0) {
      if (Math.random() < chance) {
        songP[i] = 0.001;
        songS[i] = Math.random() < 0.5 ? -1 : 1;
        songK[i] = Math.random();
      }
      continue;
    }
    songP[i] += dt * (0.3 + songK[i] * 0.22);
    if (songP[i] >= 1) {
      songP[i] = 0;
      continue;
    }
    const p = songP[i];
    const x = 240 + songS[i] * (30 + 170 * p);
    // up and away, or down and away when the mouth has turned down
    const rise = 44 * p + 46 * p * p;
    const y = 186 - rise * (1 - sad * 2) + Math.sin(now / 520 + i) * 4;
    // fade in off the lip and out at the end of the arc
    c.globalAlpha = a * 0.95 * Math.min(1, p * 6, (1 - p) * 3.4);
    c.fillStyle = C(acc, 1);
    const g = (i + ((songK[i] * 3) | 0)) % 3;
    c.font = SONG_FONTS[g];
    c.fillText(sad > 0.5 ? SONG_FLATS[g] : SONG_GLYPHS[g], x, y);
  }
  c.restore();
}

/** The stream outlives the element's fade, so a fresh appearance starts from silence. */
export function resetSong(): void {
  songP.fill(0);
}

// ---- a flash: a camera, an explosion, something going bang -----------------------------

/**
 * How bright the burst is right now, 0..1, from the element's gated phase.
 *
 * The twin of `boltFlash`, and separate from it because the two are different events:
 * lightning is a storm that keeps happening, and this is one bang — shorter, harder, with a
 * longer wait between. Exported for the same reason: the bias squints the eyes on the same
 * curve the draw uses, and two copies of it would drift apart the first time either was
 * touched.
 */
const flashCurve = (phase: number): number => stepCurve('flash', phase);

/**
 * A hard white burst with spikes. `boost` 0..1 makes it brighter — a flash in the dark.
 *
 * Deliberately cheap between bangs: on any frame where the curve is zero this returns before
 * touching the context at all, so the element costs nothing for eleven frames in twelve.
 * That is why the sheet reports its *worst* frame rather than a sample.
 */
export function drawFlash(c: CanvasRenderingContext2D, phase: number, a: number, boost: number): void {
  const f = flashCurve(phase);
  if (f <= 0.01) return;
  const k = Math.min(1, f * (1 + 0.7 * boost));
  c.save();
  /*
   * 0.26, not 0.5.
   *
   * At a half the wash turned the whole frame grey and the eyes pale — the sun's mistake
   * exactly, and it looked like a bug rather than like a flash. The spikes are what say
   * "bang"; the wash only has to lift the room. `lightning` settled on 0.22 for the same
   * reason and this is a little harder because it is one event rather than weather.
   */
  // 0.22, the same as the lightning's wash. On the contact sheet this looks stronger than it
  // is: every sibling reads as live there, so `gloom` is always boosting it, and the frame is
  // held at a flash frame instead of passing through one in fifty milliseconds
  c.globalAlpha = a * k * 0.22;
  c.fillStyle = 'rgba(255,255,255,1)';
  c.fillRect(0, 0, 480, 270);
  // the spikes: a star of eight, from the top-right corner where the bang came from
  c.globalAlpha = a * k * 0.9;
  c.strokeStyle = 'rgba(255,250,236,.95)';
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const an = (i / 8) * TAU + 0.2;
    const r1 = 40 + (i % 2 ? 60 : 130) * k;
    c.moveTo(392 + Math.cos(an) * 24, 44 + Math.sin(an) * 24);
    c.lineTo(392 + Math.cos(an) * r1, 44 + Math.sin(an) * r1);
  }
  c.stroke();
  c.restore();
}

// ---- fever -----------------------------------------------------------------------------

/**
 * Heat rising off the head: five wavy lines, one stroke.
 *
 * Above the scalp and nowhere near the eyes — the head is implied by eyes whose tops are at
 * y 63, so everything here lives between y 6 and y 44 and the element never has to argue with
 * the keep-out box.
 *
 * The first version was three narrow squiggles at 0.4 alpha climbing to y −6, and on the
 * sheet it read as three stray *hairs*: too dark against the panel, too thin to be air, and
 * the top third clipped off by the frame edge. Heat is a wide, bright, shallow wobble. Five
 * lines at 38 px with a 15 px swing and a floor of 0.6 opacity reads as heat; the same
 * drawing an eighth as wide reads as a mistake.
 */
export function drawFever(c: CanvasRenderingContext2D, a: number, phase: number, heat: number): void {
  c.save();
  c.globalAlpha = a * (0.6 + 0.4 * Math.min(1, heat));
  c.strokeStyle = 'rgba(255,186,150,.95)';
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < 5; i++) {
    const x = 240 + (i - 2) * 42;
    const ph = phase * 2.4 + i * 1.1;
    // 40, not 44: the brow line sits at about y 41 and at 44 the wisps started *on* it
    c.moveTo(x, 40);
    // three half-waves up the line, drifting sideways and widening as it rises
    for (let s = 1; s <= 3; s++) {
      const y0 = 40 - (s - 0.5) * 12;
      const y1 = 40 - s * 12;
      const w = 7 + s * 4;
      c.quadraticCurveTo(x + Math.sin(ph + s) * w, y0, x + Math.sin(ph + s * 1.7) * w * 0.4, y1);
    }
  }
  c.stroke();
  c.restore();
}

// ---- a dance floor ---------------------------------------------------------------------

/**
 * Rotating beams from a rig above, plus the pool they sweep across the floor.
 *
 * Two fills for six beams — alternating colours, each colour one path — and the beat comes
 * off the catalogue row rather than a clock of its own, so the lights pulse with whatever the
 * face is doing.
 *
 * **It had the spotlight's defect, measured the same way and worse.** As six wedges filled at
 * 0.13..0.19 the eye band's *background* went from 0 to 79.8 of 255 while the face's own ink
 * stayed at 164, so the separation between the face and its ground fell 166.5 -> 84.2 on PARTY
 * (worst of four phases; 75.9 on NEUTRAL) and the frame's mean brightness went up 8.8x. The
 * spotlight's fall, before it was fixed, was 150.6 -> 39.8 with a ground of 106.5 — the same
 * shape of failure. A light brighter than the thing it lights is a wash.
 *
 * The spotlight's fix was "draw the edges, and put them outside the eye box". Half of that
 * transfers and half does not, and the arithmetic says which:
 *
 *  - **Edges instead of a fill: transfers.** A 7 px stroke is a whole cell; a flat wedge
 *    downsamples to a slab.
 *  - **Edges outside the eye box: does not.** The apex is at (240, -34) and the frame's eye
 *    height is 41% of the way down it, so at y 105 a wedge is 22 px wide and its two rims are
 *    14 px of that — the rims are *most* of the beam exactly where the face is, and six of
 *    them fan across x 115..365, which is the eye box plus a margin. Rimming the beams alone
 *    would have made the ground worse, not better.
 *
 * So the rims carry a **vertical alpha ramp that is zero across the face**: full at the rig
 * above the head, nothing between y 48 and y 214 (the eye box plus the mouth box, with a
 * cell of margin at each end), full again across the floor. The element is in the `back`
 * band, behind the head, so that is also what a backlight physically does — the head is in
 * the way of its own patch of air. What is left crossing the face is the interior fill alone,
 * dropped to 0.028, which is a fifth of what it was.
 *
 * The gradients are cached and rebuilt only when the theme's colours change, which is the
 * same bargain `gloom` strikes: a `CanvasGradient` is an allocation and this file does not
 * allocate on a frame, but a theme change is not a frame.
 */
const rampKey = { main: -1, acc: -1 };
const ramp: { main: CanvasGradient | null; acc: CanvasGradient | null } = { main: null, acc: null };

/** the beam's own span, top to bottom — the gradient's coordinate system */
const BEAM_TOP = -34;
const BEAM_BOT = 300;
/** where the ramp shuts off and comes back: EYE_KEEPOUT.top-5 and the mouth box's floor -2 */
const RAMP_OFF = 48;
const RAMP_ON = 214;
/**
 * What is left of a rim while it crosses the face: nothing, and that was measured twice.
 *
 * A seventh of the rim (0.14) was tried first, to keep the six beams continuous rather than
 * leaving two rows of bright dashes at the frame's edges — the element's claim is that a beam
 * *travels*. The arithmetic said it would cost about 8 of 255 on the eye band's ground. It
 * cost **37**: the ground came back at 71.0 and the separation at 92.7, which is most of the
 * defect restored. Twelve 7 px rims are a full cell each and the glow pass blooms every one of
 * them sideways, so a "faint" line across the face is not faint by the time the grid sees it.
 *
 * What carries the continuity instead is the interior fill, which is present the whole way
 * down. At 64 columns a beam cannot cross the face band without lighting the cells around the
 * face — that is the metric's physics, not a tuning choice — so the beams pass *behind* the
 * head and the face keeps the light.
 */
const RAMP_FLOOR = 0;

const packRGB = (x: RGB): number => (x.r << 16) | (x.g << 8) | x.b;

function beamRamp(c: CanvasRenderingContext2D, col: RGB, slot: 'main' | 'acc'): CanvasGradient {
  const key = packRGB(col);
  const have = ramp[slot];
  if (have && rampKey[slot] === key) return have;
  const g = c.createLinearGradient(0, BEAM_TOP, 0, BEAM_BOT);
  const at = (y: number): number => (y - BEAM_TOP) / (BEAM_BOT - BEAM_TOP);
  const stop = (y: number, k: number): void => {
    g.addColorStop(Math.max(0, Math.min(1, at(y))), `rgba(${col.r},${col.g},${col.b},${k})`);
  };
  stop(BEAM_TOP, 1);
  stop(RAMP_OFF - 26, 0.8);
  stop(RAMP_OFF, RAMP_FLOOR);
  stop(RAMP_ON, RAMP_FLOOR);
  stop(RAMP_ON + 26, 0.7);
  stop(BEAM_BOT, 1);
  ramp[slot] = g;
  rampKey[slot] = key;
  return g;
}

export function drawDisco(
  c: CanvasRenderingContext2D,
  main: RGB,
  acc: RGB,
  a: number,
  phase: number,
  beat: number,
): void {
  const spin = phase * 0.55;
  c.save();
  c.lineCap = 'butt';
  c.lineWidth = 7;
  for (let half = 0; half < 2; half++) {
    const col = half ? acc : main;
    // the interior: present the whole way down so a beam is a beam and not two lines, and
    // dim enough that the six of them together leave the face the brightest thing on screen
    c.globalAlpha = a * (0.024 + 0.012 * beat);
    c.fillStyle = C(col, 1);
    c.beginPath();
    for (let i = half; i < 6; i += 2) {
      const dx = Math.sin(spin + (i / 6) * TAU) * 300;
      c.moveTo(240, BEAM_TOP);
      c.lineTo(240 + dx - 26, BEAM_BOT);
      c.lineTo(240 + dx + 26, BEAM_BOT);
      c.closePath();
    }
    c.fill();
    // the edges, ramped away across the face — this is where the light actually reads
    c.globalAlpha = a * (0.5 + 0.22 * beat);
    c.strokeStyle = beamRamp(c, col, half ? 'acc' : 'main');
    c.beginPath();
    for (let i = half; i < 6; i += 2) {
      const dx = Math.sin(spin + (i / 6) * TAU) * 300;
      for (const s of [-1, 1]) {
        c.moveTo(240 + s * 3, BEAM_TOP);
        c.lineTo(240 + dx + s * 26, BEAM_BOT);
      }
    }
    c.stroke();
  }
  // the pool on the floor, sweeping the other way so the two do not read as one object. Its
  // rim carries it for the same reason the beams' do; both sit well below the mouth box.
  const px = 240 + Math.sin(-spin * 1.3) * 130;
  c.globalAlpha = a * (0.06 + 0.05 * beat);
  c.fillStyle = C(acc, 1);
  c.beginPath();
  c.ellipse(px, 262, 96, 20, 0, 0, 7);
  c.fill();
  c.globalAlpha = a * (0.42 + 0.2 * beat);
  c.strokeStyle = C(acc, 1);
  c.lineWidth = 5;
  c.beginPath();
  c.ellipse(px, 262, 96, 20, 0, 0, 7);
  c.stroke();
  c.restore();
}

// ---- gloom -----------------------------------------------------------------------------

/**
 * The dark closing in: a vignette whose clear centre shrinks and does not reopen.
 *
 * Seven gradients rather than one, built on first use and kept forever. A vignette that
 * tightens is a gradient whose stop positions move, and moving them means building a new
 * `CanvasGradient` — an allocation, on a frame, which this file does not do. Scaling one
 * gradient by transform does not work either: the outer stop has to stay outside the frame's
 * corners at 275 px, so a single gradient can only be squeezed to 92% before the corners go
 * unpainted. A small fixed ladder is the honest answer, and seven steps is finer than the
 * grid can show.
 *
 * This is the element behind the `dread` act, and the reason it earns a place next to the
 * sun and the night rather than being a mood: dread is not a face, it is the room getting
 * smaller while the face waits.
 *
 * **The trap this fell into, and the fix.** The first version stopped the clear centre at
 * 0.42 of 320 px — 134 px, just outside the far corner of the widest eye — on the reasoning
 * that darkening the face is what the sun's flat wash got wrong. Measured, it does *nothing
 * whatsoever*: the panel is #06090c, so a black vignette over black takes the corners from
 * luminance 7 to luminance 6 and the face never changes at all. Five settings of `tight`,
 * five identical readings. The element was a no-op that looked plausible in the code and
 * plausible on a screenshot, because there is nothing on this screen to darken *except the
 * face*.
 *
 * So it closes onto the face, and that is the whole effect: the face is the only light source
 * in the picture, and dread is that light getting smaller. Measured on a full-width eye pair,
 * luminance out of 169:
 *
 *   tight   0.0   0.2   0.4   0.6   0.8   1.0
 *   corner  169   169   169   105    72    41
 *   mid     169   169   169   134   102    70
 *   centre  169   169   169   169   169   151
 *
 * Nothing happens for the first two fifths and that is correct: the dark is still out at the
 * edges of a room that was already dark. Past that it reaches the face and takes the outer
 * corners down three quarters while the middle loses a tenth — the face stays legible and
 * stops being comfortable, which is what the act is for.
 */
const GLOOM_STEPS = POOLS.gloomSteps;
const gloom: (CanvasGradient | null)[] = Array.from({ length: GLOOM_STEPS }, () => null);

export function drawGloom(c: CanvasRenderingContext2D, a: number, tight: number): void {
  const step = Math.max(0, Math.min(GLOOM_STEPS - 1, (tight * (GLOOM_STEPS - 1) + 0.5) | 0));
  let g = gloom[step];
  if (!g) {
    const hole = 0.47 - (step / (GLOOM_STEPS - 1)) * 0.32;
    g = c.createRadialGradient(240, 120, 0, 240, 120, 320);
    g.addColorStop(0, 'rgba(2,4,6,0)');
    g.addColorStop(hole, 'rgba(2,4,6,0)');
    /*
     * A short ramp, then flat dark — not a ramp all the way to the frame's edge.
     *
     * With the far stop at 320 px the falloff was so gradual that at the tightest setting the
     * eye's outer corner lost four percent of its luminance: 169 to 162, which is nothing.
     * The dark has to *arrive*. Ninety-six pixels of ramp puts that corner at a quarter
     * opacity and takes it to 125, which is a face visibly going out at the edges while its
     * middle stays readable.
     */
    g.addColorStop(Math.min(0.999, hole + 0.26), 'rgba(2,4,6,1)');
    g.addColorStop(1, 'rgba(2,4,6,1)');
    gloom[step] = g;
  }
  c.save();
  c.globalAlpha = a * 0.95;
  c.fillStyle = g;
  c.fillRect(0, 0, 480, 270);
  c.restore();
}

// ---- a question mark -------------------------------------------------------------------

/**
 * One mark, as geometry: a hook, a stem and a dot, all at least a grid cell thick.
 *
 * Not `fillText`. A '?' glyph at 26-72 px monospace has 3-8 px strokes, and the grid samples
 * the frame at roughly 7.5 logical px a cell, so those strokes average away: measured on a
 * live 64-column face, the whole mark lit **196 canvas pixels — two and a half cells** that
 * read as a bar and a dot, on any face tried (NEUTRAL, HMM, SEARCHING) at full intensity.
 * The two elements in this file that do survive the grid are `halo` (lineWidth 9) and the
 * bulb (a filled 50 px disc); ten logical pixels of limb is what they have in common.
 *
 * Sized to stay clear of the eye box, which starts at y 53: at `k` 1 with the bob at its
 * lowest the mark spans y −0.5 … 51 about its origin at y 28.
 */
function questionMark(c: CanvasRenderingContext2D, k: number): void {
  c.save();
  c.scale(k, k);
  c.lineWidth = 10;
  c.lineCap = 'round';
  // the hook: left, over the top, round to the right — canvas angles run clockwise with y down
  c.beginPath();
  c.arc(0, -9, 11, Math.PI * 0.95, Math.PI * 2.12);
  c.stroke();
  // the stem, from where the hook ends back in to the centre
  c.beginPath();
  c.moveTo(7.5, -3);
  c.lineTo(0, 5);
  c.stroke();
  c.beginPath();
  c.arc(0, 14, 5.5, 0, 7);
  c.fill();
  c.restore();
}

/**
 * A question mark over the head. `grow` 0..1 is how big it has got, `lean` tips it.
 *
 * **Up and to the left, not dead centre.** Centred over the scalp there are only ~40 logical
 * px between the top of the frame and the brow line, which is five grid cells — a mark that
 * fits there lands on the brows and reads as part of them, and both were true of the version
 * before this one. The upper-left quadrant is empty on every face (`thoughts` and `dream`
 * both live up-right, and no act pairs `question` with `dream`), so the mark gets nine cells
 * of height and its own background. At the largest `grow` it spans x 59…125, entirely left of
 * the eye keep-out's x 136, and the small second mark sits above the box's y 53.
 *
 * That second mark fades in only once the first is well grown — one question becoming two is
 * what says "still no idea" without a word of text.
 */
export function drawQuestion(
  c: CanvasRenderingContext2D,
  main: RGB,
  a: number,
  phase: number,
  grow: number,
  lean: number,
): void {
  const bob = Math.sin(phase * 1.9) * 3.5;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = C(main, 0.95);
  c.strokeStyle = C(main, 0.95);
  c.translate(92 + lean * 10, 42 + bob);
  c.rotate(lean * 0.22 + Math.sin(phase * 1.3) * 0.05);
  questionMark(c, 1 + 0.5 * grow);
  if (grow > 0.5) {
    c.globalAlpha = a * Math.min(1, (grow - 0.5) * 3);
    c.translate(48, -24);
    questionMark(c, 0.62);
  }
  c.restore();
}

// ---- the road, behind the wheel ---------------------------------------------------------

/**
 * Scenery going past, drawn behind the head.
 *
 * The forward-motion cue the owner asked for, and the honest cheap answer to it. What reads
 * as movement at 64 columns is not detail, it is **things crossing cell boundaries**: a post
 * that grows as it comes toward you crosses one every few frames, and eight of them at
 * staggered depths make a continuous stream out of eight numbers.
 *
 * Depth is `z` in 0..1 — 0 at the vanishing point, 1 at the viewer — and everything is a
 * function of it, so `speed` only has to scale `dz`. That is what makes a real speed
 * parameter possible at all: one multiplier, and no per-mark tuning.
 *
 * **It is drawn in the two side columns and the strip under the mouth, and nowhere else.**
 * The geometry is chosen for that and not for realism: a road with its vanishing point behind
 * the face puts a converging pair of lines and a dashed centre line straight through the eye
 * box and the mouth, which is the collision `EYE_KEEPOUT` exists to prevent — and a
 * horizontal horizon line across the frame is worse, because it lands between the eyes. So
 * the verges hug the frame's left and right edges, where x is 128 or less and 352 or more at
 * every y they occupy, and there is no road *surface* at all.
 *
 * A first version drew four dashes of surface in the band between the mouth box's floor at
 * y 216 and the dashboard at y 246. The montage killed it: the wheel's crown is at y 222 and
 * the dashboard's edge at y 248, so the dashes made three horizontal runs inside thirty
 * pixels with the mouth immediately above them, and the mouth stopped being separable from
 * the car. Two horizontals in that band is the budget; the posts carry the motion.
 */
const POSTS = POOLS.roadPosts;
const postZ = new Float32Array(POSTS);
const postS = new Float32Array(POSTS);
let roadReady = false;

/** the vanishing point's height, and the verge's x there and at the frame's foot */
const VP_Y = 112;
const VERGE_NEAR = 128;
const VERGE_FAR = -60;

export function drawRoad(
  c: CanvasRenderingContext2D,
  dt: number,
  main: RGB,
  a: number,
  speed: number,
): void {
  if (!roadReady) {
    for (let i = 0; i < POSTS; i++) {
      postZ[i] = i / POSTS;
      postS[i] = i % 2 ? 1 : -1;
    }
    roadReady = true;
  }
  c.save();
  c.globalAlpha = a * 0.85;

  // the two verges, converging on the vanishing point
  c.strokeStyle = C(main, 0.45);
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  for (const sx of [-1, 1]) {
    c.moveTo(240 + sx * (VERGE_NEAR - 240), VP_Y);
    c.lineTo(240 + sx * (VERGE_FAR - 240), 270);
  }
  c.stroke();

  // the posts along them, and the road surface under the mouth: one path, one stroke
  c.strokeStyle = C(main, 0.85);
  c.lineWidth = 7;
  c.beginPath();
  for (let i = 0; i < POSTS; i++) {
    // z is cubed on the way to the screen, which is what a road actually looks like: the
    // near half of the frame holds two of the eight and the far half holds six
    postZ[i] += dt * (0.16 + speed * 0.62);
    if (postZ[i] > 1) postZ[i] -= 1;
    const k = postZ[i] * postZ[i] * postZ[i];
    const y = VP_Y + (270 - VP_Y) * k;
    const px = 240 + postS[i] * (240 - (VERGE_NEAR + (VERGE_FAR - VERGE_NEAR) * k));
    const ph = 7 + 52 * k;
    c.moveTo(px, y);
    c.lineTo(px, y - ph);
  }
  c.stroke();
  c.restore();
}

// ---- frost, and the cold ---------------------------------------------------------------

/**
 * The cold, as a frame rather than as a field.
 *
 * Frost creeping in from the four corners plus a puff of breath. It is a *frame* on purpose:
 * a full-frame field of crystals is the defect the sun's glare had — a flat wash that
 * downsamples to one dead grey slab abutting the face — and the corners are the only part of
 * this canvas where nothing else ever happens, so the whole element is free of the eye box
 * and the mouth box by construction.
 *
 * `chill` 0..1 is how hard it has taken hold; the breath comes out on `phase`.
 */
export function drawFrost(
  c: CanvasRenderingContext2D,
  a: number,
  phase: number,
  chill: number,
): void {
  const reach = 34 + 52 * chill;
  c.save();
  c.globalAlpha = a * (0.4 + 0.45 * chill);
  c.strokeStyle = 'rgba(198,236,255,.95)';
  // 6 px: a crystal spike is a line and a line under a cell wide is the invisible-defect
  // family this project has shipped five of
  c.lineWidth = 6;
  c.lineCap = 'round';
  c.beginPath();
  for (let q = 0; q < 4; q++) {
    const cx = q % 2 ? 480 : 0;
    const cy = q < 2 ? 0 : 270;
    const sx = q % 2 ? -1 : 1;
    const sy = q < 2 ? 1 : -1;
    // three spikes per corner at 20/45/70 degrees, each with one barb — nine strokes a corner
    for (let i = 0; i < 3; i++) {
      const an = (20 + i * 25) * (Math.PI / 180);
      const ex = cx + sx * Math.cos(an) * reach;
      const ey = cy + sy * Math.sin(an) * reach;
      c.moveTo(cx, cy);
      c.lineTo(ex, ey);
      const mx = cx + (ex - cx) * 0.55;
      const my = cy + (ey - cy) * 0.55;
      c.moveTo(mx, my);
      c.lineTo(mx + sx * 14, my + sy * 14 * (i === 1 ? -1 : 1));
    }
  }
  c.stroke();

  // the breath: one puff every 3.4 s, rising and spreading out of the mouth. It is the only
  // part of the element that is near the face, and it is above the mouth rather than over it
  const t = (phase / 3.4) % 1;
  if (t < 0.62) {
    const p = t / 0.62;
    c.globalAlpha = a * 0.5 * (1 - p) * (0.4 + 0.6 * chill);
    c.fillStyle = 'rgba(226,244,255,.9)';
    c.beginPath();
    c.ellipse(240 + p * 26, 214 - p * 44, 16 + p * 30, 10 + p * 20, 0.3, 0, TAU);
    c.fill();
  }
  c.restore();
}

// ---- melting ---------------------------------------------------------------------------

/**
 * Running down and spreading out: drips off the jaw and a puddle at the foot of the frame.
 *
 * `melt` 0..1 is how far gone it is. The puddle is the thing that carries it — a wide flat
 * ellipse growing along the bottom edge is four cells tall and twenty across, where the drips
 * alone were three thin marks nobody would name. The face's own sag is the element's
 * `FaceBias`, in overlays.ts, because a bias is the only way to move the face at all.
 */
const DRIPS = POOLS.meltDrips;
const dripX = [186, 224, 258, 296, 240] as const;
const dripPh = [0, 0.38, 0.71, 0.19, 0.55] as const;

export function drawMelt(
  c: CanvasRenderingContext2D,
  main: RGB,
  a: number,
  phase: number,
  melt: number,
): void {
  c.save();
  c.globalAlpha = a * (0.5 + 0.5 * melt);

  // the puddle: it spreads with `melt` and ripples on the phase
  c.fillStyle = C(main, 0.55);
  c.beginPath();
  const pw = 70 + 150 * melt + Math.sin(phase * 0.8) * 8;
  c.ellipse(240, 268, pw, 10 + 12 * melt, 0, 0, TAU);
  c.fill();

  // the drips, one path: each is a stretched teardrop running from the jaw to the puddle and
  // starting again, and each has its own offset so they never fall in step
  c.fillStyle = C(main, 0.8);
  c.beginPath();
  for (let i = 0; i < DRIPS; i++) {
    const t = (phase / 2.6 + dripPh[i]) % 1;
    // 224 and not 200: three of the five drip columns sit inside the mouth box (x 180..300),
    // and starting them at 200 put a bright teardrop on the mouth for the first third of
    // every fall. 224 with an 8 px tail reaches y 216, the box's floor, and no higher
    const y = 224 + t * t * 46;
    // the tail lengthens as it accelerates, which is the only cue that says "falling"
    const len = 8 + t * 22;
    const x = dripX[i];
    c.moveTo(x - 5, y - len);
    c.quadraticCurveTo(x - 7, y + 5, x, y + 9);
    c.quadraticCurveTo(x + 7, y + 5, x + 5, y - len);
    c.closePath();
  }
  c.fill();

  // two shimmer lines above the head: the air itself wobbling. Wide-amplitude and 6 px, so
  // the wobble is a whole cell of travel rather than a sub-cell wiggle nobody sees
  c.globalAlpha = a * 0.35 * melt;
  c.strokeStyle = 'rgba(255,236,190,.9)';
  c.lineWidth = 6;
  c.lineCap = 'round';
  c.beginPath();
  for (let r = 0; r < 2; r++) {
    const y = 22 + r * 18;
    c.moveTo(96, y);
    for (let i = 1; i <= 6; i++) {
      const x = 96 + i * 48;
      c.lineTo(x, y + Math.sin(phase * 2.2 + i * 0.9 + r) * 9);
    }
  }
  c.stroke();
  c.restore();
}

// ---- the wind --------------------------------------------------------------------------

/**
 * Being blown at: streaks crossing the frame, in gusts.
 *
 * `gust` 0..1 is how hard it is blowing this instant, and it is the same number the element's
 * `FaceBias` pushes the head over with — so the streaks and the shove are one gust rather
 * than two things that happen to be moving. `dir` is +1 blowing to the right.
 *
 * The streaks are drawn as arcs rather than lines, because a straight horizontal line at this
 * resolution is indistinguishable from the scan lines the grid already has; a curve reads as
 * air going round something.
 */
const GUSTS = POOLS.gusts;
const gustY = new Float32Array(GUSTS);
const gustX = new Float32Array(GUSTS);
const gustL = new Float32Array(GUSTS);
let gustsReady = false;

export function drawWind(
  c: CanvasRenderingContext2D,
  dt: number,
  main: RGB,
  a: number,
  gust: number,
  dir: number,
): void {
  if (!gustsReady) {
    for (let i = 0; i < GUSTS; i++) {
      gustY[i] = Math.random() * 270;
      gustX[i] = Math.random() * 560 - 40;
      gustL[i] = 34 + Math.random() * 54;
    }
    gustsReady = true;
  }
  c.save();
  // 0.38 and not 0.25 at the floor: the montage showed the lull reading as an empty frame,
  // which is the invisible-but-present family again — a gust needs air to arrive *into*
  c.globalAlpha = a * (0.38 + 0.55 * gust);
  c.strokeStyle = C(main, 0.8);
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < GUSTS; i++) {
    gustX[i] += dir * dt * (220 + 640 * gust) * (0.6 + gustL[i] / 90);
    if (dir > 0 && gustX[i] > 520) {
      gustX[i] = -60;
      gustY[i] = Math.random() * 270;
    } else if (dir < 0 && gustX[i] < -60) {
      gustX[i] = 520;
      gustY[i] = Math.random() * 270;
    }
    const x = gustX[i];
    const y = gustY[i];
    const l = gustL[i] * (0.5 + gust);
    // one shallow arc: the control point off to the side is what makes it air and not a rule
    c.moveTo(x, y);
    c.quadraticCurveTo(x + dir * l * 0.5, y - 11, x + dir * l, y);
  }
  c.stroke();
  c.restore();
}

// ---- the cloth on the glass ------------------------------------------------------------

/**
 * The specks of dirt on the inside of the screen, and them being wiped off.
 *
 * The one element in the layer that is about the glass the viewer is looking through, so it
 * is the one that may draw over the eye box: it is *in front of* the whole face by
 * construction, and a smear you cannot see over the face is not on the glass.
 *
 * `wiped` is the cloth's travelled angle in turns. A speck is gone once the cloth has passed
 * its own angle, and it stays gone — the act is finite, and a screen that got dirty again
 * every four seconds would be a screen nobody is cleaning. Fifteen specks at baked positions:
 * `Math.random` at module load would put them somewhere different on every page, and this is
 * a thing whose *disappearing* is the animation, so it has to be the same picture twice.
 */
const SPECKS = POOLS.glassSpecks;
const speckX = [58, 132, 196, 264, 330, 402, 86, 168, 240, 312, 386, 116, 220, 300, 424] as const;
const speckY = [42, 88, 34, 122, 66, 40, 176, 208, 96, 168, 214, 246, 60, 236, 138] as const;
const speckR = [5.5, 7, 4.5, 6.5, 5, 7.5, 6, 4.5, 7, 5.5, 6.5, 5, 7.5, 6, 4.5] as const;

export function drawGlass(
  c: CanvasRenderingContext2D,
  a: number,
  wiped: number,
): void {
  c.save();
  c.globalAlpha = a * 0.62;
  c.fillStyle = 'rgba(212,228,238,.85)';
  c.beginPath();
  let left = 0;
  for (let i = 0; i < SPECKS; i++) {
    // each speck's turn comes at its index, so the frame clears left-to-right-ish over the
    // first three turns of the cloth. The rule is published — `clean_screen`'s length has to
    // clear it and the assertion that checks that has to read the same arithmetic
    const gone = speckGone(wiped, i);
    if (gone >= 1) continue;
    left++;
    const r = speckR[i] * (1 - gone);
    c.moveTo(speckX[i] + r, speckY[i]);
    c.arc(speckX[i], speckY[i], r, 0, TAU);
  }
  c.fill();

  // the squeaky-clean streak behind the cloth: two arcs of the circle it is travelling, which
  // is the difference between a rag floating over the picture and a rag on the glass
  if (left) {
    c.globalAlpha = a * 0.22;
    c.strokeStyle = 'rgba(240,252,255,.9)';
    c.lineWidth = 30;
    c.beginPath();
    const to = wiped * TAU;
    c.arc(240, 132, 78, to - 2.2, to);
    c.stroke();
  }
  c.restore();
}
