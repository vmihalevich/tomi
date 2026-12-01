import { src } from '@/core/canvas';
import { S, MAIN, ACC } from '@/settings/store';
import { C, GOLD } from '@/config/themes';
import {
  drawHeart, drawSpiral, drawMoney, drawChevron, drawSquiggle,
  drawTriangle,
} from './shapes';
import { spawnFx, drawParts } from './particles';
import { drawMouth } from './mouth';
import { sides, mouth, gz, GB, getEmotion, getEmotionStart, FACE_KEYS, MOUTH_KEYS } from './state';
import { speechMouth } from './speech';
import { blinkL, blinkR, blinkStretch, microX, microY, breathY, breathK, swayX, swayY } from './life';
import { EYE_DX } from './emotion-data';
import { headMotion, headSquash, SQUASH_PIVOT } from './motion';
import { drawShell } from './head-shell';
import { ANCHORS as A, BREATH, BROW, BLUSH, EYE_STYLE, EYE_LINE, MOUTH_PIN, mouthScaleAt } from './model';
import { faceV } from '@/core/layout';
import { EYE, prepareEye, traceEye } from './eye-sdf';
import { gestureOffset } from './gesture';
import { stepOverlays, overlayBias, drawOverlays } from './overlay-state';
import type { EyeParams, MouthAll } from './types';
import type { FaceBias } from './overlay-types';

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * Scratch for one eye's spring positions.
 *
 * Module-level, and safe because the two eyes are drawn one after the other and every key is
 * overwritten each time. It used to be `{} as EyeParams` inside the function — a fresh
 * object with a growing number of keys, twice a frame, a hundred and twenty times a second,
 * in the one code path the whole project says must not allocate.
 */
const P = {} as EyeParams;

/** the same scratch, for the mouth's twelve springs. Same reason, same lifetime */
const M = {} as MouthAll;

/*
 * ---- brows ---------------------------------------------------------------------------
 *
 * The reference the face is being brought closer to draws a **short** brow sitting almost on
 * the eye. Ours was 0.8·eyeW long — nearly as wide as the eye under it — with its line 22 px
 * above the eye at rest, which is three cells of empty forehead on a 64-column grid.
 *
 * The catalogue cannot be re-authored to fix that. `browY` is a spring parameter carried by
 * every one of the 205 emotions across three modules, and one of them (`emotion-data.ts`) is
 * generated from the prototype and has to stay identical to it. So the correction is applied
 * **at draw time**, to whatever the springs produce, and it is an affine map rather than a
 * scale.
 *
 * ### Why affine and not a plain scale
 *
 * A plain `browY · k` pulls each brow down in proportion to how raised it is, and how raised
 * it is *is* the information. At the `k` that brings NEUTRAL (−64) to the reference's
 * distance, AMAZED (−90) and SURPRISED (−88) land about a cell above it and stop reading as
 * raised at all. Keeping `k` close to 1 and moving the whole range down with a small lift
 * costs only 16 % of the spread, which is a cost the grid can afford: AMAZED's brow line stays
 * 21.8 px above NEUTRAL's and SURPRISED's 20.2 px, both of them nearly three cells, and the
 * two faces that say something with one brow keep saying it — SKEPTICAL's pair differ by
 * 10.1 px and DOUBTFUL's by 13.4, each over a cell.
 *
 * Measured on the acceptance sheet (`?vsheet=faces`) rather than argued: the change moves
 * every brow down by about one grid row and shortens it by two or three cells, and out of the
 * whole catalogue exactly five renditions lose the fully dark row that used to separate brow
 * from eye. None gains one.
 *
 * The five numbers themselves live in `face/model.ts`, with the rest of the face geometry.
 */

/**
 * Where the brow's line goes, in the eye's own frame.
 *
 * The clamp measures against the top of the **painted** eye rather than its geometric top,
 * because `lidT` cuts the eye off from above and the covered part is never drawn: that is real
 * headroom and the catalogue already spends it — ANGRY and FURIOUS put their brows 11–17 px
 * *inside* the eye's box and read correctly, which is what an angry brow pressed onto a
 * squinting eye looks like. Measured from the geometric top instead, those faces would have to
 * be raised away from the eye, which is the opposite of what this change is for.
 *
 * Two things are deliberately left out of the lid it reads:
 *
 *  - the **blink**, because a blink lasts about a tenth of a second and a brow that dropped
 *    into every one of them would flicker;
 *  - any **positive** overlay lid bias, for the same reason at a slower rate — an element that
 *    closes the eyes must not drag the brows down with them. A negative bias is counted,
 *    because that one opens the eye wider and so tightens the floor.
 */
function browLine(browY: number, browA: number, eyeW: number, eyeH: number, lid: number): number {
  const half = eyeW * BROW.half;
  // an angled brow reaches below its own line by this much at whichever end tips down
  const tilt = Math.abs(Math.sin((browA * Math.PI) / 180)) * half;
  const floor = -eyeH * (0.5 - lid) - BROW.minGap - BROW.w / 2 - tilt;
  return Math.min(browY, floor);
}

export function drawEye(
  c: CanvasRenderingContext2D,
  side: 'L' | 'R',
  now: number,
  /**
   * What the overlay layer is asking of the eyes this frame — extra lid, extra blush, a
   * cloth in the way. Added at draw time and never written back to a spring: see the note at
   * the top of face/overlay-types.ts for why the face keeps exactly one owner.
   */
  b: Required<FaceBias>,
): void {
  for (const k of FACE_KEYS) P[k] = sides[side][k].x;

  // The blink is composed per eye in face/life.ts — varied in speed and depth, clustered
  // into doubles, and with one lid a few tens of milliseconds behind the other. It arrives
  // here as a number for the same reason an overlay's bias does: it is not a pose, so it
  // must not touch a spring.
  const blink = side === 'L' ? blinkL() : blinkR();
  // Fixational movement is added here and stored nowhere; `GB` stays the deliberate look the
  // overlay layer gates on. See the note on `microX` in face/life.ts.
  const gx = gz.x.x + GB.gbx.x + microX();
  const gy = gz.y.x + GB.gby.x + microY();
  const ex = A.headCx + (side === 'L' ? -EYE_DX : EYE_DX) + gx * A.gazeEye;
  const ey = A.eyeCy + gy * A.gazeEye;

  c.save();
  c.translate(ex, ey);
  c.rotate((P.rot * Math.PI) / 180);

  // a swap cross-fades over the middle third of its spring only: both shapes at half light
  // read as a ghost of the eye with a symbol over it
  const sw = (v: number): number => {
    const k = Math.min(1, Math.max(0, (v - 0.35) / 0.3));
    return k * k * (3 - 2 * k);
  };
  const swap = sw(Math.max(P.heart, P.cross, P.spiral, P.money, P.chev, P.squig, P.tri));
  // something in front of the eyes (a cloth, ice) fades them out rather than being painted over
  // them: the glow pass would bloom a teal outline through any opaque cover
  const ea = (1 - swap) * (1 - b.eyeHide);

  if (ea > 0.02) {
    c.save();
    c.globalAlpha = ea;
    // shear before tracing, so lids and arches lean with the eye body
    if (Math.abs(P.slant) > 0.001) c.transform(1, 0, P.slant, 1, 0, 0);

    // the blink also widens the eye a little (face/life.ts), the squash-and-stretch of a real lid
    EYE.w = P.eyeW * blinkStretch(side);
    EYE.h = P.eyeH;
    EYE.r = P.eyeR;
    EYE.lt = clamp01(P.lidT + b.lidT);
    EYE.lb = clamp01(P.lidB + b.lidB);
    EYE.la = (P.lidA * Math.PI) / 180;
    EYE.up = clamp01(P.cres / EYE_STYLE.cresFull);
    EYE.dn = clamp01(P.arcB / EYE_STYLE.arcFull);
    EYE.ring = P.ring;
    EYE.at = Math.max(0.5, 1 + 0.45 * P.arcT);
    const vis = prepareEye();

    // A blink squashes the painted shape toward a soft slit about its own middle, the way a
    // screen face blinks, instead of wiping a lid across it: the outline stays one smooth shape
    // at every instant and never vanishes, so a blink cannot read as a flicker.
    if (blink > 0.002) {
      const sy = 1 - blink * Math.max(0, 1 - EYE_STYLE.slitPx / vis);
      const py = EYE.midY + vis * 0.12;
      c.translate(0, py);
      c.scale(1, sy);
      c.translate(0, -py);
    }
    traceEye(c);
    c.fillStyle = C(MAIN, 1);
    c.fill('evenodd');
    c.restore();
  }

  const heart = sw(P.heart);
  const cross = sw(P.cross);
  const spiral = sw(P.spiral);
  const money = sw(P.money);
  const chev = sw(P.chev);
  const squig = sw(P.squig);
  const tri = sw(P.tri);
  if (heart > 0.02) drawHeart(c, 0, 0, P.eyeH * (1 + 0.08 * Math.sin(now / 160)), C(ACC, heart));
  if (cross > 0.02) {
    c.save();
    c.globalAlpha = cross;
    c.strokeStyle = C(MAIN, 1);
    c.lineWidth = Math.max(EYE_LINE, P.eyeH * 0.15);
    c.lineCap = 'round';
    const r = Math.min(P.eyeW, P.eyeH) * 0.27;
    c.beginPath();
    c.moveTo(-r, -r);
    c.lineTo(r, r);
    c.moveTo(r, -r);
    c.lineTo(-r, r);
    c.stroke();
    c.restore();
  }

  if (spiral > 0.02) drawSpiral(c, 0, 0, P.eyeH * 0.5, now / 900, C(MAIN, 1), spiral);
  if (money > 0.02) drawMoney(c, 0, 0, P.eyeH * 0.44, GOLD, money);
  if (chev > 0.02) {
    drawChevron(c, 0, 0, P.eyeW * 0.9, P.eyeH * 0.46, (P.chevA * Math.PI) / 180, C(MAIN, 1), chev, Math.max(EYE_LINE, P.eyeH * 0.17));
  }
  if (squig > 0.02) {
    // the wobble is animated, not static: a frozen squiggle reads as a decorative line,
    // and what it has to say is that the world will not hold still
    drawSquiggle(c, 0, 0, P.eyeW * 0.98, P.eyeH * 0.34, now / 260, C(MAIN, 1), squig, Math.max(EYE_LINE, P.eyeH * 0.2));
  }
  if (tri > 0.02) {
    drawTriangle(c, 0, 0, P.eyeW * 0.94, P.eyeH * 0.78, (P.chevA * Math.PI) / 180, C(MAIN, 1), tri);
  }

  // brows pass through the low alphas fast and shrink as they fade: a brow resting at a
  // third of its light reads as a smudge on the glass, not as a softer brow
  const browK = Math.min(1, Math.max(0, (P.browOp - 0.3) / 0.45));
  const browA = browK * browK * (3 - 2 * browK);
  if (browA > 0.02 && S.showBrows) {
    // The overlay's nudge is added *after* the map and not scaled by it: it is a displacement
    // in screen pixels authored against the rendered face, not a pose value out of the
    // catalogue, and running it through `BROW.k` would quietly weaken every element that has
    // one. It goes in before the clamp, so an element that pushes the brows down still cannot
    // push them into the eye.
    const half = P.eyeW * BROW.half * (0.6 + 0.4 * browA);
    const y = browLine(
      P.browY * BROW.k + BROW.lift + b.browY,
      P.browA,
      P.eyeW,
      P.eyeH,
      clamp01(P.lidT + Math.min(0, b.lidT)),
    );
    c.save();
    c.translate(0, y);
    c.rotate((P.browA * Math.PI) / 180);
    c.globalAlpha = browA;
    c.strokeStyle = C(MAIN, 1);
    c.lineWidth = BROW.w;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-half, 0);
    c.quadraticCurveTo(0, -BROW.bow * 2, half, 0);
    c.stroke();
    c.restore();
  }

  const blush = clamp01(P.blush + b.blush);
  if (blush > 0.02 && S.showBlush) drawBlush(c, side, P.eyeH, blush);

  c.restore();
}

/**
 * Cheeks: a soft oval under the outer half of the eye, in the accent colour.
 *
 * Three nested ellipses at rising alpha stand in for a radial gradient, which would be an
 * allocation per frame; together with the glow pass they read as a flush rather than a sticker.
 */
function drawBlush(c: CanvasRenderingContext2D, side: 'L' | 'R', eyeH: number, k: number): void {
  const out = side === 'L' ? -1 : 1;
  const x = out * BLUSH.dx;
  const y = eyeH * 0.5 + BLUSH.gap;
  const rx = BLUSH.rx * (0.8 + 0.2 * k);
  const ry = BLUSH.ry * (0.8 + 0.2 * k);
  c.save();
  c.fillStyle = C(ACC, 1);
  for (let i = 0; i < 3; i++) {
    const s = 1 - i * 0.22;
    c.globalAlpha = BLUSH.alpha * k * (i ? 0.45 : 0.3);
    c.beginPath();
    c.ellipse(x, y, rx * s, ry * s, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/**
 * Draw the whole face into the src layer, in logical 480x270 space.
 *
 * The overlay layer is stepped here rather than in `stepFace` because this is the one
 * function the face passes through exactly once a frame (`fullFace` and `miniMode` are
 * mutually exclusive — see core/layout.ts). A phase advanced from `stepFace` would be
 * correct too; a phase advanced from both would run at double speed the moment a reply put
 * the mini face on screen, and that is precisely the kind of bug nobody finds by reading.
 *
 * A frame that draws no face at all steps no overlays either, which is right: their clocks
 * measure how long something has been *visible*.
 */
export function drawFace(now: number, dt: number, k = 1, ox = 0, oy = 0): void {
  const c = src.ctx;
  const emo = getEmotion();

  stepOverlays(dt, now);
  const b = overlayBias();

  c.save();
  c.translate(ox, oy);
  c.scale(k, k);

  const shk = sides.L.shake.x;
  if (shk > 0.02) {
    c.translate((Math.random() * 2 - 1) * 2.2 * shk, (Math.random() * 2 - 1) * 1.8 * shk);
  }
  // Breathing and posture, both from face/life.ts. It used to be one sine at a fixed rate
  // with a hard 2x for sleep; it is now an asymmetric respiration curve (short in, long out)
  // whose rate wanders, deepens in sleep and goes fast and shallow when the face is agitated
  // — plus a slow two-cycle sway, so the head is never exactly centred twice.
  if (S.headBob) c.translate(swayX(), breathY() + swayY());

  // Overlays behind the head go under the head motion, so a headphone band stays put while
  // the head nods inside it — which is what a band on a head actually does.
  drawOverlays(c, 'back', now, dt, MAIN, ACC);

  /*
   * Head motion: three independent contributors, summed here and stored nowhere.
   *
   *  - `headMotion` — what the current *emotion* does (the sneeze kick, a startle's jolt);
   *  - `gestureOffset` — a nod, a shake or a tilt somebody asked for by name, which carries
   *    no pose at all and so composes with any expression;
   *  - `b.head*` — the overlay layer's own nudge (a beat, a shrug).
   *
   * Summing rather than arbitrating is right: they are displacements of the same head, and
   * the amplitudes are small enough that two at once is a head doing two things. What must
   * *not* happen is any of them being written back to a spring — see the note on `FaceBias`.
   */
  const hm = headMotion(emo, getEmotionStart(), now);
  const gm = gestureOffset(now);
  const hx = hm.x + gm.x + b.headX;
  const hy = hm.y + gm.y + b.headY;
  const hr = hm.rot + gm.rot + b.headRot;
  if (hx || hy || hr) {
    c.translate(A.headCx + hx, A.headCy + hy);
    c.rotate(hr);
    c.translate(-A.headCx, -A.headCy);
  }

  /*
   * Squash and stretch — the fourth contributor, and the only one that is not a displacement.
   * A separate call rather than a fourth field on `HeadOffset` because scales multiply where
   * displacements sum and their identity is 1 rather than 0 — see `HeadBeat` in
   * face/motion-model.ts. It pivots at the base of the head rather than at the rotation
   * centre: a thing that squashes keeps its footing and loses height upward.
   *
   * Before the shell, so a body squashes with the face inside it.
   */
  const sq = headSquash(emo, getEmotionStart(), now);
  if (sq.sx !== 1 || sq.sy !== 1) {
    c.translate(SQUASH_PIVOT.x, SQUASH_PIVOT.y);
    c.scale(sq.sx, sq.sy);
    c.translate(-SQUASH_PIVOT.x, -SQUASH_PIVOT.y);
  }

  // The head shell — a body for the face to sit in, off by default. Unlike the 'back'
  // overlays above it goes *after* the head motion, and that is the whole difference between
  // the two: a headphone band stays put while the head nods inside it, whereas a shell is the
  // head and has to nod with it.
  drawShell(c, 'back', now, dt, MAIN, ACC);

  drawEye(c, 'L', now, b);
  drawEye(c, 'R', now, b);

  if (S.showMouth) {
    for (const k of MOUTH_KEYS) M[k] = mouth[k].x;
    // Speaking is a draw-time bias on this scratch, never a spring target: a spring settles in
    // ~120 ms and the fastest speech setting needs a whole open/close in ~125 ms, so routing it
    // through the springs would low-pass the fast mouth into a permanently open gape. It reads
    // the carrier it is given, so the emotion underneath keeps its own curve, skew and offset.
    const talk = speechMouth(M, now);
    c.save();
    // the mouth rides the same breath as the head rather than a sine of its own: two
    // incoherent respiration clocks on one face is a thing you can see without knowing why
    c.translate(
      A.mouthCx + (gz.x.x + GB.gbx.x) * A.mouthGaze,
      A.mouthCy + M.mY + (S.headBob ? (breathK() - BREATH.mean) * BREATH.mouthPx : 0),
    );
    const ms = mouthScaleNow();
    c.scale(ms, ms);
    // the whole vocabulary lives in face/mouth.ts now — the two shapes that used to be
    // inlined here (a quadratic and an ellipse) are the rest values of the same outline
    drawMouth(c, M, now, C(MAIN, 1), C(ACC, 1), talk);
    c.restore();
  }

  // The shell's front pass, and this seam is the reason it is a pass of its own: whiskers, a
  // muzzle line, the highlight along a visor's edge belong *over* the face — they are the
  // near side of the same head — but *under* the wardrobe, because glasses and a cap are worn
  // on the shell and not inside it. Between the face and `drawOverlays(c, 'face', …)` is the
  // only place that is both.
  drawShell(c, 'front', now, dt, MAIN, ACC);

  // worn on the face: glasses over the eyes, a cap on the head, the thought bubble
  drawOverlays(c, 'face', now, dt, MAIN, ACC);

  spawnFx(now);
  drawParts(c, dt, now);

  // between the face and the viewer: a tear on the cheek, weather on the glass
  drawOverlays(c, 'front', now, dt, MAIN, ACC);
  c.restore();
}

export function mouthScaleNow(): number {
  return mouthScaleAt(MOUTH_PIN.k || faceV.k);
}
