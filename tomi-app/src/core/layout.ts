import { out, view, onResize, type Viewport } from './canvas';
import { S } from '@/settings/store';
import { app } from '@/app/state';

export const faceV: Viewport = { cx: 0, cy: 0, k: 1 };
export const contV: Viewport = { cx: 0, cy: 0, k: 1 };
let init = false;

interface Layout {
  /** face is drawn at full size in its own zone */
  fullFace: boolean;
  /** face is shrunk into a corner of the content zone */
  miniMode: boolean;
  hasContent: boolean;
  /** 0 = stacked/overlay, 1 = portrait split, 2 = landscape split, 3 = caption under the centred face */
  textMode: 0 | 1 | 2 | 3;
  /** the face has moved far enough aside for a scene to be drawn without crossing it */
  sceneOn: boolean;
  /** the last reply is drawn dimmed in the column (`stage.echoAlpha`) */
  echo: boolean;
}

/**
 * What the UI tells the layout on every frame. Injected, like the text renderer in
 * core/loop.ts, so the core does not import the chat.
 */
interface StageHooks {
  /** a conversation is alive: the face keeps its place aside between replies */
  conversing(now: number): boolean;
  /**
   * Height the reply on screen needs as a caption wrapped at `w`, in content-logical units;
   * Infinity when it is too long to be a caption at all.
   */
  captionHeight(w: number): number;
  /**
   * Whether the last reply is still there to be shown dimmed beside the face. `keep` false
   * means its conversation is over, or a scene took the column: the UI forgets it for good.
   */
  echo(keep: boolean): boolean;
  /** where the quick-reply keys go in the reply column, CSS px; null = back in the dock */
  placeKeys(r: KeysRect | null): void;
}
export interface KeysRect {
  x: number;
  y: number;
  w: number;
}
let hooks: StageHooks = {
  conversing: () => false,
  captionHeight: () => Infinity,
  echo: () => false,
  placeKeys: () => {},
};
export function setStageHooks(h: StageHooks): void {
  hooks = h;
}

/**
 * Read by the text renderer, in content-logical units: how visible the reply is (0..1), how
 * visible the last one is once it has expired (`echoAlpha`), the caption's box, and where the
 * column's text must end (`colBottom`). The renderer writes back where the text did end.
 */
export const stage = { textAlpha: 1, echoAlpha: 0, capW: 430, capH: 270, colBottom: 264, textBottom: 264 };

/**
 * The last reply stays in the column at this opacity while its conversation holds: an empty
 * column beside a face that waits there reads as broken, and a dimmed line is still readable
 * context for the answer being typed without competing with the face.
 */
const ECHO_ALPHA = 0.35;
/**
 * A landscape phone this short gets its quick-reply keys in the reply column instead of over
 * the input row: across the bottom they took a third of the height from the face and the text.
 * The column keeps one row of keys (44 px + padding) free at its foot whether or not keys are
 * up, so their coming and going never resizes the reply.
 */
const KEYS_COL_MAX_H = 480;
const KEYS_ROW = 56;

/**
 * How much of its 480x270 frame the face actually paints, as an offset from the head anchor
 * at (240, 135).
 *
 * The old portrait estimate was y 30..205, which is the eyes plus the mouth and nothing else.
 * It is what made the face and the scene touch: the gap below was measured from y 205 while
 * the drawing kept going well past it, so the whole gap was spent before the first pixel of
 * content. The numbers below are the ones the drawing modules state for themselves:
 *
 *  - `face/head-shell.ts` — "the head's working space is about y 20..250"; every shell, its
 *    ears and its body live inside that, and hats own y 32..46 at the top;
 *  - `face/motion-model.ts` / `head-shell.ts` — the face's own untouchable box is y 40..215,
 *    so even with no shell the mouth box ends at 215, ten logical px below the old estimate;
 *  - `face/overlays.ts` — props hung off the mouth (a mug, the arc at y 222) reach into
 *    y 165..222.
 *
 * Sky overlays (y 0..52) and the odd prop that leaves the frame on purpose (the sweep below
 * y 232) are outside this box and stay outside it: they are sparse, translucent and ambient,
 * and reserving room for them would push the two zones apart by a third of the face.
 *
 * The horizontal half-extent is the landscape branch's own number, kept as it was: the eyes
 * reach x 344 (±104) and a shell's ears go outward from there.
 */
const FACE_TOP = 20;
const FACE_BOTTOM = 250;
const FACE_ABOVE = 135 - FACE_TOP;
const FACE_BELOW = FACE_BOTTOM - 135;
const FACE_HALF_W = 130;
/** without a head shell nothing hangs below the mouth props (y 222); the caption may start there */
const BARE_BOTTOM = 224;

/**
 * Clearance for the two corner buttons: `.corner` in styles/dock.css sits 12px inside the
 * bezel and is 44px tall, so 68 without a notch; measured on resize because the top safe-area
 * inset pushes the buttons down.
 */
let topClear = 68;

/**
 * How much of the screen's bottom edge the input row owns, in CSS px: from the top of
 * `#chatForm` down, plus room for the one-line `#status` that sits just above it.
 *
 * Measured rather than assumed because the row moves with the safe-area inset (34 px on a
 * home-indicator iPhone). Read on resize only: the quick-reply bar above the form opens and
 * closes on its own and the scene must not jump with it.
 */
const STATUS_ROOM = 34;
let bottomClear = 120;
/** the canvas box, not the window: with an iOS keyboard up both are pinned to the visual viewport */
const screenBox = (): DOMRect => out.cv.getBoundingClientRect();
function measureBottom(): void {
  const f = document.getElementById('chatForm');
  const scr = screenBox();
  const top = (f?.getBoundingClientRect().top ?? 0) - scr.top;
  if (top > 0) bottomClear = Math.max(60, scr.height - top + STATUS_ROOM);
  const cfg = document.getElementById('btnCfg')?.getBoundingClientRect();
  if (cfg && cfg.bottom > scr.top) topClear = Math.max(68, cfg.bottom - scr.top + 12);
  measureQbar();
}
onResize(measureBottom);
let measured = false;

/**
 * The same clearance with the quick-reply keys counted in. Text makes room for them — on a
 * landscape phone they otherwise sit on the reply and the mouth — while a scene keeps
 * `bottomClear` and does not jump when they come and go. The slash-command list is a
 * transient menu over the input and is not reserved for.
 */
let qbarClear = 0;
function measureQbar(): void {
  const q = document.getElementById('qbar');
  if (!q) return;
  const r = q.getBoundingClientRect();
  const keys = q.classList.contains('on') && !q.classList.contains('cmdlist') && r.height > 4;
  qbarClear = keys ? Math.max(0, screenBox().bottom - r.top + STATUS_ROOM) : 0;
}

/**
 * Where the mini face sits inside the content zone, in content-logical units.
 *
 * `core/loop.ts` passes exactly these three to `drawFace(now, dt, k, ox, oy)` while a reply
 * is on screen; they are here because `zoneAt` has to hit-test that face and the two copies
 * must not drift.
 */
export const MINI_FACE = { k: 0.5, ox: 120, oy: 4 } as const;

const fit = (w: number, h: number) => Math.min(w / 520, h / 520);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** zero velocity and acceleration at both ends: no visible start, no overshoot */
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const ramp = (t: number) => smoother(clamp(t, 0, 1));

/**
 * The face alone on screen is the hero: its eyes span about 62% of a phone's width, and the
 * visible face (eyes to mouth, ~125 logical units) about 47% of a desktop's height — inside
 * the band between the corner buttons and the input row, whichever binds first. 208 is the
 * eyes' span (x 136..344).
 */
const HERO_W = 0.62 / 208;
const HERO_H = 0.47 / 125;

/**
 * Three poses: the face alone (hero), a short line set as a caption under it, and the face
 * aside with a reply column or a scene. Every change between them is one eased glide, ms:
 * long and soft at both ends because it is a change of composition, not a reaction. The way
 * back is the slowest, since nothing is waiting for it; the caption's lift is the shortest.
 */
const HERO = 0;
const CAPTION = 1;
const SIDE = 2;
type Pose = typeof HERO | typeof CAPTION | typeof SIDE;
const GLIDE_MS: Record<Pose, number> = { [HERO]: 1150, [CAPTION]: 700, [SIDE]: 850 };
/**
 * After a one-off line too long for a caption fades, the face waits this long before gliding
 * back: an answer often follows, and a glide reversed halfway reads as the head swinging.
 */
const GRACE_MS = 8000;
/** a caption may shrink the hero by this much at most; a longer line goes aside */
const CAPTION_MIN_K = 0.8;

let pose: Pose = HERO;
let last: Pose = HERO;
let prog = 1;
let dur = 0;
let graceUntil = 0;
/** the face target when the current glide started, and the last frame's target */
const snap: Viewport = { cx: 0, cy: 0, k: 1 };
const lastFt: Viewport = { cx: 0, cy: 0, k: 1 };
/** the bottom clearance, low-passed: quick-reply keys resize the hero, and not with a jolt */
let clearS = 0;
/**
 * The side pose's clearance only grows while the face stays aside: quick-reply keys come with
 * each reply and go with it, and following them moved the pair on every turn.
 */
let sideClr = 0;
let echoA = 0;
/** the keys sat in the reply column on the last frame (so the dock's clearance does not count them) */
let keysCol = false;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** the layout the last `stepLayout` settled on — what `zoneAt` hit-tests against */
let cur: Layout = { fullFace: true, miniMode: false, hasContent: false, textMode: 0, sceneOn: true, echo: false };
let capTop = 0;

/**
 * Places the face zone and the content zone, then eases the live viewports toward
 * them so layout changes glide instead of snapping.
 *
 * The pose is chosen with hysteresis: the face moves aside once a conversation starts and
 * stays there while it is alive (`StageHooks.conversing`), not reply by reply. A line Tomi
 * says on its own is set as a caption under the centred face when it fits, so idle chatter
 * at most lifts the face a little instead of pushing it across the screen.
 */
export function stepLayout(dt: number, hasContent: boolean, isText: boolean): Layout {
  // The settings panel takes a bite out of one axis: height when it docks to the bottom,
  // width when it docks to the side. Both zones are laid out inside what is left, and the
  // panel always sits on the far edge, so the free area still starts at the origin.
  const ah = Math.max(120, view.CH * view.f);
  const aw = Math.max(160, view.CW * view.fx);
  const land = aw > ah;
  const now = performance.now();
  if (!measured) {
    measured = true;
    measureBottom();
    const q = document.getElementById('qbar');
    if (q) new ResizeObserver(measureQbar).observe(q);
  }

  const scene = app.scene !== 'face';
  const clear = scene || keysCol ? bottomClear : Math.max(bottomClear, qbarClear);
  clearS = init && !reduced.matches ? clearS + (clear - clearS) * Math.min(1, dt * 3) : clear;
  const below = (S.head === 'none' ? BARE_BOTTOM : FACE_BOTTOM) - 135;
  const box = FACE_ABOVE + below;

  // ---- hero: the face alone, centred in the band between the buttons and the input row
  const heroAt = (clr: number): Viewport => {
    const bot = view.f < 1 ? ah - 12 : view.CH - clr;
    const k = Math.min(aw * HERO_W * S.faceScale, ah * HERO_H * S.faceScale, Math.max(40, bot - topClear) / box);
    // a little above the middle of the band: the bottom edge carries the input row and reads heavier
    return { cx: aw * 0.5, cy: topClear + FACE_ABOVE * k + Math.max(0, bot - topClear - box * k) * 0.45, k };
  };
  const hero = heroAt(clearS);
  const heroK = hero.k;
  // the side pose is sized from the hero without the quick-reply keys, so keys coming and going
  // during a conversation only move the face where they would otherwise cover it
  const base = heroAt(bottomClear);

  let ft: Viewport = hero;
  let ct: Viewport;
  let textMode: Layout['textMode'] = 0;
  let sceneOn = true;

  if (S.split) {
    const reply = isText && app.chatActive && !scene;

    // ---- caption: the hero lifts (and shrinks a little if it must) for a line under it
    const fpx = clamp(Math.min(aw * 0.055, ah * 0.038), 20, 34);
    const capK = fpx / 28.6; // 28.6 = the body size in content-logical px (26 x 1.1)
    const capBot = view.f < 1 ? ah - 12 : view.CH - clearS;
    const capW = Math.min(aw - 48, fpx * 26) / capK;
    const need = reply ? hooks.captionHeight(capW) * capK + 14 : Infinity;
    const capK0 = Math.min(heroK, (capBot - need - 10 - topClear) / box);
    const capFace: Viewport = { cx: hero.cx, cy: Math.min(hero.cy, capBot - need - 10 - below * capK0), k: capK0 };
    const capOK = Number.isFinite(need) && capK0 >= heroK * CAPTION_MIN_K;
    capTop = capFace.cy + below * capFace.k + 10;

    const conv = hooks.conversing(now);
    const echoUp = hooks.echo(conv && !scene);
    if (reply && !capOK && !conv) graceUntil = now + GRACE_MS;
    // a conversation holds the face aside only while the column has something to hold: the
    // first message being typed leaves it centred, and a short keyboard band is not halved
    const held = conv && (app.busy || app.chatActive || echoUp || pose === SIDE);
    const want: Pose =
      scene || held || (reply && !capOK) || now < graceUntil ? SIDE : reply ? CAPTION : HERO;
    if (want !== pose) {
      if (init) Object.assign(snap, lastFt);
      last = pose;
      pose = want;
      prog = 0;
      dur = reduced.matches ? 0 : GLIDE_MS[want];
    }
    prog = dur > 0 ? Math.min(1, prog + (dt * 1000) / dur) : 1;
    sideClr = pose === SIDE ? Math.max(sideClr, clearS) : clearS;

    // ---- side: the face beside a reply column or a scene
    let fs: Viewport;
    let cs: Viewport;
    let keys: KeysRect | null = null;
    stage.colBottom = 264;
    const gap0 = Math.max(14, Math.min(36, (land ? aw : ah) * 0.03));
    if (land) {
      const gap = gap0;
      // a landscape phone is height-bound: the frame sits between the top pill and the input
      // row, which on a 360 px screen leaves about 200 px, not the full height
      const top = 56;
      const colKeys = view.CH <= KEYS_COL_MAX_H && view.f >= 1 && !scene;
      // keys in the column never reach the dock, so there is nothing for the sticky clearance to hold
      const bot = view.f < 1 ? ah - 8 : view.CH - (colKeys ? clearS : sideClr) + STATUS_ROOM - 8;
      const band = Math.max(60, bot - top);
      // Reply type follows the screen height (body size ~4% of it), not the face: at the
      // face's own scale a desktop reply was set at 40+ px and pushed the face a third of the
      // screen away from the centre.
      const ck = Math.min(fit(aw * 0.5, ah), band / 280, 0.55 + ah * 0.00075);
      // the face keeps the hero's size where the width allows, so the move is mostly a glide
      const fk = Math.min(base.k, (aw - 20 - gap - 480 * ck) / (2 * FACE_HALF_W), band / box);
      const fcy = clamp(base.cy, top + FACE_ABOVE * fk, Math.max(top + FACE_ABOVE * fk, bot - below * fk));
      const ccy = clamp(fcy, top + 135 * ck, Math.max(top + 135 * ck, bot - 135 * ck));
      // face spans ~±130 logical around its anchor; content frame is ±240
      const total = FACE_HALF_W * 2 * fk + gap + 480 * ck;
      const sx = Math.max(10, (aw - total) / 2);
      fs = { cx: sx + FACE_HALF_W * fk, cy: fcy, k: fk };
      cs = { cx: sx + FACE_HALF_W * 2 * fk + gap + 240 * ck, cy: ccy, k: ck };
      if (colKeys) {
        const frameTop = ccy - 135 * ck;
        const keysMax = bot - KEYS_ROW;
        stage.colBottom = Math.min(264, (keysMax - 6 - frameTop) / ck);
        // 16 = the column text's left edge (typewriter, mode 2)
        const x = cs.cx - 224 * ck;
        keys = { x, y: Math.min(keysMax, frameTop + (stage.textBottom + 8) * ck), w: Math.max(120, aw - x - 10) };
      }
    } else {
      let fk = fit(aw, ah * 0.5) * S.faceScale;
      // A portrait phone is width-bound, so the content frame takes the width (a 5 px margin
      // each side) instead of the face's 520-unit allowance for particles beside the head.
      const ck = Math.min(aw / 490, ah / 1040);
      const contH = 270 * ck;
      // The stack lives between the corner buttons and the input row. A bottom-docked settings
      // panel already took the input row's share out of `ah`.
      const bandTop = topClear;
      const bandBot = view.f < 1 ? ah - 12 : view.CH - sideClr;
      // A tall phone has a few hundred px to spare: the face takes up to 10% more of it,
      // fading in from 140 px of slack so a short phone keeps its spacing untouched.
      const slack = bandBot - bandTop - (FACE_ABOVE + FACE_BELOW) * fk - contH;
      if (aw < 560) fk *= 1 + 0.1 * Math.max(0, Math.min(1, (slack - 140) / 120));
      const faceH = (FACE_ABOVE + FACE_BELOW) * fk;
      const free = bandBot - bandTop - faceH - contH;
      // Some of the spare height on a tall phone goes into the gap, the rest is split evenly
      // above and below, so the pair is centred between the buttons and the input row.
      const gap = Math.min(64, gap0 + Math.max(0, free - gap0) * 0.18);
      const sy = bandTop + Math.max(0, (free - gap) / 2);
      fs = { cx: aw * 0.5, cy: sy + FACE_ABOVE * fk, k: fk };
      cs = { cx: aw * 0.5, cy: sy + faceH + gap + 135 * ck, k: ck };
    }

    const goal = pose === SIDE ? fs : pose === CAPTION ? capFace : hero;
    if (!init) Object.assign(snap, goal);
    const e = smoother(prog);
    ft = { cx: lerp(snap.cx, goal.cx, e), cy: lerp(snap.cy, goal.cy, e), k: lerp(snap.k, goal.k, e) };

    // Text never travels with the face: it fades in over the last part of a glide, once the
    // face has mostly settled, and a caption giving way to the column fades out over the first.
    const capFrame: Viewport = { cx: hero.cx, cy: capTop + 135 * capK, k: capK };
    const leaving = pose === SIDE && last === CAPTION && prog < 0.35;
    const cap = pose === CAPTION || leaving;
    if (cap) {
      ct = capFrame;
      stage.capW = capW;
      stage.capH = (capBot - capTop) / capK;
    } else ct = cs;
    stage.textAlpha = !isText
      ? 1
      : leaving
        ? 1 - ramp(prog / 0.35)
        : pose === CAPTION
          ? ramp((prog - 0.6) / 0.4)
          : pose === SIDE
            ? ramp((prog - 0.65) / 0.35)
            : 0;
    textMode = cap ? 3 : land ? 2 : 1;
    sceneOn = pose === SIDE && prog >= 0.8;

    keysCol = pose === SIDE && keys !== null;
    hooks.placeKeys(keysCol ? keys : null);

    // The echo eases down from the reply it was, and leaves with the glide back to the centre.
    const echo = echoUp && pose === SIDE;
    if (reply) echoA = stage.textAlpha;
    else if (reduced.matches) echoA = echo ? ECHO_ALPHA : 0;
    else if (echo) echoA += (ECHO_ALPHA - echoA) * Math.min(1, dt * 2.5);
    else if (pose === HERO && last === SIDE) echoA = Math.min(echoA, ECHO_ALPHA * (1 - ramp(prog / 0.45)));
    else echoA = Math.max(0, echoA - dt * 2.5);
    stage.echoAlpha = reply || scene ? 0 : echoA;
  } else {
    pose = last = HERO;
    prog = 1;
    stage.textAlpha = 1;
    stage.echoAlpha = echoA = 0;
    hooks.echo(false);
    if (keysCol) hooks.placeKeys(null);
    keysCol = false;
    ct = { cx: aw * 0.5, cy: ah * 0.46, k: fit(aw, ah) };
  }
  Object.assign(lastFt, ft);

  if (!init) {
    Object.assign(faceV, ft);
    Object.assign(contV, ct);
    init = true;
  }
  // reduced motion: the composition changes in one cut, no ease left on top of it
  const le = reduced.matches ? 1 : Math.min(1, dt * 9);
  faceV.cx += (ft.cx - faceV.cx) * le;
  faceV.cy += (ft.cy - faceV.cy) * le;
  faceV.k += (ft.k - faceV.k) * le;
  // nothing is drawn in the content zone yet: it starts where it belongs instead of gliding in
  const hidden = !hasContent || (isText ? stage.textAlpha < 0.02 : !sceneOn);
  if (hidden) Object.assign(contV, ct);
  else {
    contV.cx += (ct.cx - contV.cx) * le;
    contV.cy += (ct.cy - contV.cy) * le;
    contV.k += (ct.k - contV.k) * le;
  }

  cur = {
    fullFace: S.split || !hasContent,
    miniMode: !S.split && isText,
    hasContent,
    textMode: S.split ? textMode : 0,
    sceneOn,
    echo: !hasContent && stage.echoAlpha > 0.01,
  };
  return cur;
}

/** Which of the two zones owns a point on screen. */
type Zone = 'face' | 'content';

/**
 * Hit-test a screen point against the zones as they are drawn right now.
 *
 * Gestures that mean "talk to the companion" have to be able to tell the face from whatever
 * else is on screen — a double tap on a game's board is a move, not a microphone. The live
 * viewports are used rather than the targets, because during the ease it is the drawn
 * position the finger was aiming at.
 *
 * In a split the answer is decided by the divider rather than by the face's box, so the empty
 * margin beside the face still counts as the face: the zone is the half of the screen it was
 * given, and nothing else is drawn there.
 */
export function zoneAt(clientX: number, clientY: number): Zone {
  const r = out.cv.getBoundingClientRect();
  const x = clientX - r.left;
  const y = clientY - r.top;

  // nothing else on screen — the face has the whole canvas, margins included
  if (!cur.hasContent) return 'face';

  if (cur.textMode === 3) return y < capTop ? 'face' : 'content';
  if (cur.textMode === 1) {
    const edge = (faceV.cy + FACE_BELOW * faceV.k + (contV.cy - 135 * contV.k)) / 2;
    return y <= edge ? 'face' : 'content';
  }
  if (cur.textMode === 2) {
    const edge = (faceV.cx + FACE_HALF_W * faceV.k + (contV.cx - 240 * contV.k)) / 2;
    return x <= edge ? 'face' : 'content';
  }

  // Stacked. With a scene on screen and the split off the face is not drawn at all (see the
  // `fullFace`/`miniMode` pair and where core/loop.ts reads them), so the content owns
  // everything; with a reply on screen the face is the mini inset inside the content frame.
  if (!cur.miniMode) return 'content';
  const lx = (x - (contV.cx - 240 * contV.k)) / contV.k;
  const ly = (y - (contV.cy - 135 * contV.k)) / contV.k;
  const { k, ox, oy } = MINI_FACE;
  return lx >= ox + k * (240 - FACE_HALF_W) &&
    lx <= ox + k * (240 + FACE_HALF_W) &&
    ly >= oy + k * FACE_TOP &&
    ly <= oy + k * FACE_BOTTOM
    ? 'face'
    : 'content';
}
