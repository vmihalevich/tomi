import { hex2rgb, type RGB } from '@/config/themes';
import { sides, mouth, gz, GB, getEmotion, getEmotionStart } from './state';
import { blinkAvg } from './life';
import { OVERLAYS, OVERLAY_IDS, resolveOverlays } from './overlays';
import {
  FACE_VIEW, FADE_DEFAULT, LIVE_EPS, RESET_EPS, lidRoom, setGateInst,
} from './overlay-model';
import type {
  FaceBias, FaceView, OverlayDef, OverlayDrawCtx, OverlayId, OverlayInst, OverlayQuery,
} from './overlay-types';

/** placeholder colours, replaced on the first frame — the draw ctx is built before a theme */
const RESTING_RGB: RGB = hex2rgb('#35f2d3');

/**
 * The live overlay layer: which elements are on, how far each one's own clock has got, and
 * what they are collectively doing to the face this frame.
 *
 * Nothing outside `src/behaviour` should call `setOverlays` — see overlay-types.ts for why
 * the layer has an arbiter of its own rather than letting each subsystem switch things on.
 *
 * Instances are pooled: one per catalogue entry, created at module load and reused for the
 * life of the page. An overlay coming on is a target change, never an allocation, which is
 * what lets the draw path stay free of garbage at 60 fps.
 */

const INSTS: Record<string, OverlayInst> = {};
/**
 * The pool as a flat array, in catalogue order, plus one per band.
 *
 * The step used to walk `OVERLAY_IDS` and look each instance up in a record. That was fine
 * at thirty-five entries and is seventy-three string-keyed lookups a frame now, for no
 * reason: the ids never change, so the array is built once and the frame walks objects.
 */
const POOL: OverlayInst[] = [];
const BAND: { back: OverlayInst[]; face: OverlayInst[]; front: OverlayInst[] } = {
  back: [], face: [], front: [],
};

for (const id of OVERLAY_IDS) {
  const inst: OverlayInst = {
    id, intensity: 0, target: 0, phase: 0, age: 0, gate: 1, s0: 0, s1: 0,
  };
  INSTS[id] = inst;
  POOL.push(inst);
  BAND[OVERLAYS[id].z].push(inst);
}

/** the current legal set, in catalogue order */
let active: OverlayId[] = [];

export const activeOverlays = (): readonly OverlayId[] => active;

export const overlayInst = (id: OverlayId): OverlayInst => INSTS[id];

/**
 * Replace the whole set.
 *
 * A whole-set setter rather than add/remove, because "what is on the face" is one state and
 * two callers toggling their own elements independently is the exact bug the emotion
 * arbiter exists to prevent. The channel above this decides the set; this applies it.
 */
export function setOverlays(ids: readonly OverlayId[]): void {
  const next = resolveOverlays(ids);
  active = next;
  for (const inst of POOL) inst.target = next.includes(inst.id) ? 1 : 0;
}

// ---- the live face, as overlays see it ------------------------------------------------

const view: FaceView = {
  gazeX: 0, gazeY: 0, gazeUp: 0, lookUp: 0, lookX: 0, lidT: 0, lidB: 0, closed: 0,
  blush: 0, mouthOpen: 0, mouthCurve: 0, shake: 0, emotion: 'NEUTRAL', emotionMs: 0,
};

/**
 * Read the face as it is being drawn this frame.
 *
 * Off the springs' current positions, not their targets: an overlay that gated on the
 * target would react the instant an emotion was requested and be a quarter-second ahead of
 * the face the user can see. The blink is folded in here for the same reason the renderer
 * folds it in — as far as an overlay is concerned, a blinking eye is a closed one — and it
 * comes from `life.ts` rather than being recomputed, so the two eyes' lead and trail are the
 * ones actually on screen instead of a second guess at the same curve.
 */
export function faceView(now: number): FaceView {
  const blink = blinkAvg();

  const lidT = Math.max((sides.L.lidT.x + sides.R.lidT.x) / 2, blink);
  const lidB = Math.max((sides.L.lidB.x + sides.R.lidB.x) / 2, blink * FACE_VIEW.blinkLidB);
  const cres = (sides.L.cres.x + sides.R.cres.x) / 2;
  const cl = FACE_VIEW.clamp;

  view.gazeX = gz.x.x + GB.gbx.x;
  view.gazeY = gz.y.x + GB.gby.x;
  // ±11 / ±6 are the saccade limits the loop uses; the bias can push a little past them
  view.gazeUp = Math.max(-cl, Math.min(cl, -view.gazeY / FACE_VIEW.gazePitchPx));
  view.lookUp = Math.max(-cl, Math.min(cl, -GB.gby.x / FACE_VIEW.gazePitchPx));
  view.lookX = GB.gbx.x / FACE_VIEW.gazeSidePx;
  view.lidT = lidT;
  view.lidB = lidB;
  view.closed = Math.min(
    1,
    lidT + lidB * FACE_VIEW.closedLidB + cres * FACE_VIEW.closedCres,
  );
  view.blush = (sides.L.blush.x + sides.R.blush.x) / 2;
  view.mouthOpen = mouth.mOpen.x;
  view.mouthCurve = mouth.mCurve.x;
  view.shake = sides.L.shake.x;
  view.emotion = getEmotion();
  view.emotionMs = now - getEmotionStart();
  return view;
}

// ---- the other overlays, as an overlay sees them --------------------------------------

/**
 * The sibling query handed to every gate, bias and draw.
 *
 * One object, built once, closing over the pool — so an element asking "is the umbrella up?"
 * costs one record lookup and no allocation. See `OverlayQuery` in overlay-types.ts for why
 * the answer is an intensity rather than a boolean, and for the one-frame staleness the
 * catalogue order can introduce.
 */
const query: OverlayQuery = {
  live: (id) => INSTS[id]?.intensity ?? 0,
};

// ---- the combined bias ----------------------------------------------------------------

const bias: Required<FaceBias> = {
  lidT: 0, lidB: 0, blush: 0, browY: 0, headX: 0, headY: 0, headRot: 0, eyeHide: 0,
};

/**
 * What the active overlays are asking the renderer to do to the face this frame.
 *
 * Additive and transient — read by `drawFace`, never written to a spring. Contributions are
 * summed rather than max-ed so two overlays that both squint really do squint more, except
 * `eyeHide`, where the largest wins (two things in front of the eyes do not hide them twice)
 * and the lid pair, which is summed and then **capped** — see the note at the foot of
 * `stepOverlays` and `BIAS_SUM` in overlay-model.ts.
 */
export const overlayBias = (): Required<FaceBias> => bias;

/** True while something is actually on screen — lets the renderer skip the pass entirely. */
let overlaysLive = false;

// ---- the step -------------------------------------------------------------------------

/**
 * Advance every instance one frame.
 *
 * Called from `drawFace`, so overlay clocks run exactly once per frame regardless of how
 * many times the face gets drawn (the mini face during a reply is a second draw of the same
 * frame, and a phase advanced there would run at double speed while a reply is on screen).
 */
export function stepOverlays(dt: number, now: number): void {
  const v = faceView(now);

  bias.lidT = 0; bias.lidB = 0; bias.blush = 0; bias.browY = 0;
  bias.headX = 0; bias.headY = 0; bias.headRot = 0; bias.eyeHide = 0;
  overlaysLive = false;

  for (const inst of POOL) {
    if (inst.intensity < LIVE_EPS && inst.target === 0) continue;

    const def: OverlayDef = OVERLAYS[inst.id];
    const fade = def.fade ?? FADE_DEFAULT;
    // exponential approach, framerate-independent: 1 - e^(-dt/τ)
    inst.intensity += (inst.target - inst.intensity) * (1 - Math.exp(-dt / fade));

    if (inst.target === 0 && inst.intensity < RESET_EPS) {
      // fully gone: reset the clock so the next appearance starts from the beginning rather
      // than resuming a sentence written twenty minutes ago
      inst.intensity = 0;
      inst.phase = 0;
      inst.age = 0;
      inst.s0 = 0;
      inst.s1 = 0;
      continue;
    }

    overlaysLive = true;
    // the gate is handed the view and the siblings; the instance goes through the model so a
    // gate that reads a clock reads its own — see `setGateInst`
    setGateInst(inst);
    inst.gate = def.gate ? Math.max(0, def.gate(v, query)) : 1;
    inst.phase += dt * inst.gate;
    inst.age += dt * 1000;

    const b = def.bias?.(v, inst, query);
    if (b) {
      const k = inst.intensity;
      if (b.lidT) bias.lidT += b.lidT * k;
      if (b.lidB) bias.lidB += b.lidB * k;
      if (b.blush) bias.blush += b.blush * k;
      if (b.browY) bias.browY += b.browY * k;
      if (b.headX) bias.headX += b.headX * k;
      if (b.headY) bias.headY += b.headY * k;
      if (b.headRot) bias.headRot += b.headRot * k;
      if (b.eyeHide) bias.eyeHide = Math.max(bias.eyeHide, b.eyeHide * k);
    }
  }

  /*
   * The lid budget, applied once, here, where the whole picture is known.
   *
   * Three defects in this layer were the same arithmetic: an element works out how much of the
   * eye it may close from the *emotion's* lids and cannot see what the other live elements are
   * adding, because the contributions are summed right here — afterwards. `sun` on SQUINTING
   * took the pair to 1.02 and the eye band's measured ink went to 0 of 255 with the ground at
   * 10, a face darker than the air around it; `melting` + `sun` shut EXHAUSTED's eyes; a gust
   * took RELIEVED's last readable crescent. Each was fixed in its element, and the fix kept
   * coming back because the level was wrong.
   *
   * `gloom` + `flash` + `lightning` + `wind` + `shiver` is a legal set under the slot rules and
   * asks for 1.00 of lid before the emotion has contributed anything. `lightning` and `flash`
   * are the worst of it — their squints come off a flash curve, they are gone in a tenth of a
   * second, and that is exactly why nobody caught them by looking.
   *
   * So the positive lid contributions are scaled to fit the room the emotion's own lids leave,
   * which preserves the *ratio* each element chose (the sun's four-fifths-to-one-fifth squint
   * stays a squint) while guaranteeing the eye survives. Negative contributions — the coffee
   * lifting the lids, sunglasses relaxing them — are left alone: they open the eye, and there
   * is no budget for that.
   */
  const want = bias.lidT + bias.lidB;
  if (want > 0) {
    const room = lidRoom(v.lidT, v.lidB);
    if (want > room) {
      const k = room / want;
      bias.lidT *= k;
      bias.lidB *= k;
    }
  }
}

// ---- the draw pass --------------------------------------------------------------------

/**
 * Elements that live in a later band but have a half belonging behind the head — the
 * headphone and earmuff bands. Collected once so the back pass is a flat walk.
 */
const BACK_EXTRA = POOL.filter((i) => OVERLAYS[i.id].drawBack && OVERLAYS[i.id].z !== 'back');

/** reused every frame; the draw contract hands overlays one object, not seventy-three */
const ctx: OverlayDrawCtx = {
  c: null as unknown as CanvasRenderingContext2D,
  now: 0, dt: 0, phase: 0, a: 0,
  view,
  q: query,
  main: RESTING_RGB,
  acc: RESTING_RGB,
  inst: POOL[0],
};

function paint(inst: OverlayInst, back: boolean): void {
  const def = OVERLAYS[inst.id];
  ctx.inst = inst;
  ctx.phase = inst.phase;
  ctx.a = inst.intensity;
  if (back) def.drawBack?.(ctx);
  else def.draw(ctx);
}

/**
 * Draw one band. Called three times per face: behind the head, over the eyes, and in front
 * of everything including the particles.
 */
export function drawOverlays(
  c: CanvasRenderingContext2D,
  band: 'back' | 'face' | 'front',
  now: number,
  dt: number,
  main: RGB,
  acc: RGB,
): void {
  if (!overlaysLive) return;
  ctx.c = c;
  ctx.now = now;
  ctx.dt = dt;
  ctx.main = main;
  ctx.acc = acc;

  if (band === 'back') {
    for (const inst of BACK_EXTRA) if (inst.intensity >= RESET_EPS) paint(inst, true);
  }
  for (const inst of BAND[band]) {
    if (inst.intensity < RESET_EPS) continue;
    if (band === 'back') paint(inst, true);
    paint(inst, false);
  }
}
