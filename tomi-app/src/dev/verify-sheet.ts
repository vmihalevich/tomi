import { src, DPR, viewT } from '@/core/canvas';
import { stepLayout } from '@/core/layout';
import { S } from '@/settings/store';
import { MAIN, ACC } from '@/settings/store';
import { app } from '@/app/state';
import { setEmotion, getEmotion, stepFace, mouth, MOUTH_KEYS, timing } from '@/face/state';
import { EMOTION_NAMES, variantCount } from '@/face/emotions';
import { drawFace, mouthScaleNow } from '@/face/face';
import { clearParts } from '@/face/particles';
import { drawMouth } from '@/face/mouth';
import { ANCHORS as A, MOUTH_PIN } from '@/face/model';
import { C } from '@/config/themes';
import { startSpeech, endSpeech, speechTrace, speechAt } from '@/face/speech';
import { MOUTH_BASE } from '@/face/params';
import type { MouthAll } from '@/face/types';
import { SPEECH_SPEEDS, SPEECH_MOODS } from '@/face/speech-shape';
import { OVERLAYS, OVERLAY_IDS, EYE_KEEPOUT } from '@/face/overlays';
import type {
  FaceView, OverlayDrawCtx, OverlayId, OverlayInst, OverlayQuery,
} from '@/face/overlay-types';
import { FACES, REST } from './overlay-sheet';

/**
 * The grid-truth sheet: `?vsheet=<mode>`.
 *
 * ## The question this answers and the two others do not
 *
 * `?emocycle` shows one face at a time and `?speech` shows one mouth at a time, both behind
 * the live 64-column downsample — which is the right way to *watch* one of them and a hopeless
 * way to review four hundred and sixty-nine. Worse, both are timed walks inside
 * `requestAnimationFrame`, and this is the environment where a hidden tab records the resting
 * face for every row and files it as a finished report.
 *
 * The headless probes (`gate-table.mjs`, `speech-probe.mjs`) fixed the clock problem by
 * deleting the browser, and in doing so gave up the only thing that actually decides whether
 * a change shipped: **the cells**. The face is a 64-column grid at roughly 7.5 logical px a
 * cell, and five corrections in this session were arithmetically present and visually absent —
 * a mouth measured in tenths of a cell is not a narrow mouth, it is no mouth.
 *
 * So: a real browser, the real `drawFace`, the real downsample — and **not one measurement
 * that depends on an animation frame**. Everything below is synchronous:
 *
 *  - the springs are walked by calling `stepFace` at a fixed 60 Hz, exactly as the headless
 *    probes do, so a throttled or suspended rAF cannot silently flatten a face;
 *  - the frame is painted into this module's own canvas by pointing `core/canvas.src` at it
 *    for the duration of one draw, so the app's compositor, the effects pass and the visible
 *    canvas are all out of the picture;
 *  - `now` is a fixed constant at draw time, so the breath, the sway and the quiver are the
 *    same in every row and two rows can be subtracted from each other;
 *  - `Math.random` is pinned to 0.5 across a draw, which zeroes the tremble offset. A shaking
 *    face otherwise moves a few px between two renders and a diff of two of them measures the
 *    dice rather than the face.
 *
 * The page still measures and stamps the page's own rAF rate (`fps` in every result, red under
 * 40 in the HUD), because a reader has no other way to know whether the tab was awake — but
 * the numbers do not come from it. A run at 3 fps and a run at 144 fps produce the same table
 * here, and that is the point.
 *
 * ## The grid it measures on
 *
 * 64 columns across the face's own 480×270 logical frame → 7.5 logical px a cell, which is the
 * prototype's grid and the number the acceptance criterion is written in. On a wide window the
 * shipped app is *coarser* than this (the face frame covers ~32 of the viewport's 64 columns,
 * so ~15 px a cell), so anything that fails to light a cell here fails to light one anywhere.
 * The conservative direction, deliberately.
 *
 * A cell counts as lit by the same test `grid.pixelate` applies: max(r,g,b)/255 × a/255 > 0.05.
 *
 * ## Modes
 *
 *   ?vsheet=faces      every rendition — 204 emotions, 469 renditions with the variants.
 *                      Per row: lit cells, and the cells the *mouth* is worth, measured as the
 *                      aligned XOR between the face drawn with the mouth and the same face
 *                      drawn without it (`S.showMouth`). Aligned by construction — same face,
 *                      same clock, one thing removed — so there is no band artefact to fall
 *                      for: a positive `mCurve` bows the mouth away from its corners and the
 *                      width of any single raster row of it is a lie about the whole shape.
 *   ?vsheet=hyst       every rendition twice, entered from two different predecessors, XOR'd.
 *                      `mouth.ts:opens()` used to decide between a stroked line and an opening
 *                      on an unquantised comparison, so FURIOUS arriving at mOpen 18 from
 *                      above drew an opening and SOBBING arriving from below drew a 48 px line
 *                      — same authored number, opposite pictures. A flip of that kind moves
 *                      dozens of cells; a settled spring's residual moves none.
 *   ?vsheet=speech     the forty combinations — five speeds × eight moods — each sampled at
 *                      the instant of its own peak amplitude rather than on a round multiple
 *                      of the syllable period, which is the trap that produced a first mood
 *                      sheet of forty shut mouths. Per row: the cells the speech is worth,
 *                      against the same carrier with the engine silent.
 *                      `&carrier=ANGRY` puts an emotion underneath — composition is the whole
 *                      claim of the mood table.
 *   ?vsheet=keepout    every overlay element's clearance from `EYE_KEEPOUT`, in cells, over
 *                      eight synthetic faces × 40 phases, measured off the rasterised art
 *                      rather than off the anchor arithmetic. "Exactly one cell" on a 7.5 px
 *                      grid means "may touch"; a rasterised minimum does not.
 *
 *   &page=N &cols=N &rows=N     which tiles the contact sheet shows, and how many
 *   &only=A,B                   narrow to a few names/ids
 *
 * Every mode publishes `window.__vsheet()` — the whole table as plain numbers, which is what
 * gets pulled out and quoted. The picture is for the eye; the table is the evidence.
 */

/** 64 columns across the face frame: the prototype's grid, 7.5 logical px a cell */
const COLS = 64;
const ROWS = 36;
const CELL_PX = 480 / COLS;

/** supersampling of the logical frame before the downsample — same reason DPR is capped at 2 */
const Z = 2;

/** the fixed instant every row is drawn at, so two rows differ only by what was asked for */
const DRAW_NOW = 100_000;

/**
 * Frames of `stepFace` before a face is drawn — 4 s, the same as `gate-table.mjs` and
 * `probe.mjs`. Any shorter and the slow springs (lids, shape swaps) can still be mid-way, so
 * a cell shows a half-faded ghost that no settled face has.
 *
 * `&settle=N` overrides it, and that override earns its keep: the hysteresis mode found
 * ninety-cell differences between two predecessors, and "a branch flipped" and "a spring had
 * not arrived yet" are the two explanations. Re-running one row at 0.9 s and at 8 s tells them
 * apart in one measurement, and a difference that survives eight seconds is not a spring.
 */
let SETTLE = 240;
const DT = 1 / 60;

/** the seed every speech row pins */
const SEED = 0x5eed;

/**
 * `grid.pixelate`'s own test for a lit cell.
 *
 * `&lit=N` lowers it, and that is a diagnostic rather than a knob: when a row reports zero
 * cells, re-running at 0.001 separates "drawn too faintly for the grid" from "not drawn". Two
 * renditions came back at zero and stayed at zero all the way down, which is the second.
 */
let LIT = 0.05;

/** `&canon`: only index 0 of each emotion in the faces mode, for judging the catalogue itself */
let CANON_ONLY = false;

interface Row {
  label: string;
  /** 64×36 lit/unlit, one byte a cell */
  mask: Uint8Array;
  cells: number;
  /** cells this row's subject is worth, when the mode has a reference to subtract */
  diff: number;
  /** free-form numbers the mode wants in the table */
  n: Record<string, number>;
  note?: string;
  /**
   * Several instants of the same row, concatenated — what "are these two tellable apart"
   * is answered against when one still frame is not the whole subject.
   *
   * The eight speech moods are a bias applied over a whole syllable, so two of them can land
   * on the same cells at the instant of peak opening and still be different mouths: `fast`
   * neutral and `fast` smiling do exactly that. Comparing the peak frame alone would report
   * them as one mouth, and comparing the peak frame alone is also the only comparison a person
   * looking at a contact sheet can make — so both numbers are worth having, and they are
   * different numbers. `diff` and the picture are the still; this is the motion.
   */
  fp?: Uint8Array;
  /** `&color`: the cells' own colours (RGBA per cell), so blush and accents can be judged */
  rgb?: Uint8ClampedArray;
  /** `&raw`: the full-resolution frame, cropped to the face — what RES MAX shows */
  img?: HTMLCanvasElement;
}

/** `&color`: tiles show each cell in the colour the grid downsample gave it */
let COLOR = false;

/**
 * `&raw`: tiles show the frame itself instead of its cells, with the same blur glow the
 * compositor adds at RES MAX. The grid hides sub-cell defects (a cusp, a hairline, a seam);
 * this is the view that shows them. `&crop=x,y,w,h` picks the logical region (default: the face).
 */
let RAW = false;
let CROP = [115, 12, 250, 215];

function snapRaw(): HTMLCanvasElement {
  const { big: b } = surfaces();
  const [x, y, w, h] = CROP;
  const cv = document.createElement('canvas');
  cv.width = w * Z;
  cv.height = h * Z;
  // CPU-backed: ninety GPU canvases kept alive at once get evicted and draw blank
  cv.getContext('2d', { willReadFrequently: true })!.drawImage(b, x * Z, y * Z, w * Z, h * Z, 0, 0, w * Z, h * Z);
  return cv;
}

// ---- the render surface ----------------------------------------------------------------

let big: HTMLCanvasElement | null = null;
let bigC: CanvasRenderingContext2D | null = null;
let down: HTMLCanvasElement | null = null;
let downC: CanvasRenderingContext2D | null = null;

function surfaces(): { big: HTMLCanvasElement; bigC: CanvasRenderingContext2D; downC: CanvasRenderingContext2D } {
  if (!big || !bigC || !down || !downC) {
    big = document.createElement('canvas');
    big.width = 480 * Z;
    big.height = 270 * Z;
    const b = big.getContext('2d', { willReadFrequently: true });
    down = document.createElement('canvas');
    down.width = COLS;
    down.height = ROWS;
    const d = down.getContext('2d', { willReadFrequently: true });
    if (!b || !d) throw new Error('2d context unavailable');
    bigC = b;
    downC = d;
  }
  return { big, bigC, downC };
}

/**
 * The viewport that makes the face's logical frame fill the render surface exactly.
 *
 * `viewT` composes `DPR * k`, so `k = Z / DPR` cancels the device ratio out and leaves a clean
 * scale of `Z` with no offset. Reading the app's own `faceV` instead would tie every number in
 * this file to the window the browser happened to open at.
 */
const frameV = (): { cx: number; cy: number; k: number } => {
  const k = Z / DPR;
  return { cx: 240 * k, cy: 135 * k, k };
};

/**
 * Downsample the render surface to the grid and return one byte a cell.
 *
 * The same two steps `grid.pixelate` takes — one `drawImage` scale, one `getImageData`, one
 * brightness test — against the same threshold. Nothing here reimplements the rasteriser; the
 * cells come out of the browser's own resampler, which is the one that will be doing it on the
 * reader's machine.
 */
/**
 * The brightness behind the last mask, kept because "no cell lit" has two very different
 * causes and the mask cannot tell them apart.
 *
 * A mouth that draws nothing and a mouth that draws something too faint to pass the threshold
 * look identical in a binary mask, and the fix for them is not the same: the first is a missing
 * shape, the second is a shape too thin for the grid. So the raw per-cell brightness stays
 * around for one row at a time and the band peak goes into the table next to the cell count.
 */
let lastBright = new Float32Array(COLS * ROWS);
let lastRGB = new Uint8ClampedArray(COLS * ROWS * 4);

function maskOf(): Uint8Array {
  const { big: b, downC: dc } = surfaces();
  dc.globalCompositeOperation = 'copy'; // overwrites alpha too, so no clear is needed
  dc.drawImage(b, 0, 0, COLS, ROWS);
  dc.globalCompositeOperation = 'source-over';
  const d = dc.getImageData(0, 0, COLS, ROWS).data;
  if (COLOR) lastRGB = d.slice();
  const m = new Uint8Array(COLS * ROWS);
  lastBright = new Float32Array(COLS * ROWS);
  for (let i = 0; i < m.length; i++) {
    const o = i * 4;
    const br = (Math.max(d[o], d[o + 1], d[o + 2]) / 255) * (d[o + 3] / 255);
    lastBright[i] = br;
    m[i] = br > LIT ? 1 : 0;
  }
  return m;
}

/**
 * The brightest cell in the mouth's own rows of the grid.
 *
 * The mouth sits at logical y ~165..205, which on a 7.5 px grid is rows 22..27; two rows of
 * slack either side covers a yawn and a lip. Nothing else in the face reaches down there, so
 * a peak of zero means nothing was drawn and a peak below 0.05 means something was drawn too
 * faint for a cell to show.
 */
const MOUTH_ROW0 = 20;
const MOUTH_ROW1 = 30;

function bandPeak(): number {
  let peak = 0;
  for (let y = MOUTH_ROW0; y <= MOUTH_ROW1; y++) {
    for (let x = 0; x < COLS; x++) {
      const v = lastBright[y * COLS + x];
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/** a copy of the last brightness field, so the mouth-off frame can be subtracted from it */
const brightCopy = (): Float32Array => lastBright.slice();

/**
 * The brightest cell the mouth *itself* is worth, wherever in the band it lands.
 *
 * This is the number that separates the two ways of having no mouth. Subtracting the
 * mouth-off frame removes whatever the eyes and lids contribute down there — several faces
 * have lids that reach into these rows and set the band's peak on their own, which is why the
 * raw peak was not enough: POUTING's band peak is 0.38 with the mouth and 0.38 without it, and
 * that pair of identical numbers says nothing about the mouth at all.
 */
function bandDeltaPeak(on: Float32Array, off: Float32Array): { peak: number; row: number } {
  let peak = 0;
  let row = -1;
  // the whole grid, not the mouth's rows: subtracting the mouth-off frame is what removes the
  // lids, so there is no longer any reason to restrict where the mouth is allowed to be — and
  // a mouth that turned up in the wrong rows is exactly the kind of thing worth catching
  for (let i = 0; i < on.length; i++) {
    const d = on[i] - off[i];
    if (d > peak) {
      peak = d;
      row = (i / COLS) | 0;
    }
  }
  return { peak, row };
}

const count = (m: Uint8Array): number => m.reduce((a, x) => a + x, 0);

/**
 * The bounding box, in logical px, of everything opaque on the render surface.
 *
 * Read at full resolution off the surface `drawFace` just painted into, so it answers the one
 * question the cell grid cannot: was anything drawn at all, and if so, where. `n` is the count
 * of pixels above a hair over zero — a stroke the downsample averages into nothing still shows
 * up here in the thousands.
 */
function bbox(): { x0: number; y0: number; x1: number; y1: number; n: number } {
  const { bigC: bc } = surfaces();
  const d = bc.getImageData(0, 0, 480 * Z, 270 * Z).data;
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1;
  let y1 = -1;
  let n = 0;
  for (let y = 0; y < 270 * Z; y++) {
    for (let x = 0; x < 480 * Z; x++) {
      if (d[(y * 480 * Z + x) * 4 + 3] < 3) continue;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return n
    ? { x0: +(x0 / Z).toFixed(1), y0: +(y0 / Z).toFixed(1), x1: +(x1 / Z).toFixed(1), y1: +(y1 / Z).toFixed(1), n }
    : { x0: -1, y0: -1, x1: -1, y1: -1, n: 0 };
}

const xorCells = (a: Uint8Array, b: Uint8Array): number => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};

/**
 * Paint one frame of the real face into the render surface.
 *
 * `src` is repointed rather than copied: `drawFace` reads `src.ctx` itself, and a harness that
 * re-implements the pipeline to observe it observes its own arithmetic. `setSrcReadback`
 * already swaps these two fields at runtime, so mutating them is the supported move rather
 * than a trick — but it has to be put back, hence the `finally`.
 *
 * The dice are already pinned by `pinClock` for the whole run, which is what keeps the tremble
 * (a random translate of up to ±2.2 px — a third of a cell, drawn afresh every frame) out of
 * every diff in this file.
 */
function paint(fn: () => void): Uint8Array {
  const { bigC: bc } = surfaces();
  const cv = src.cv;
  const cx = src.ctx;
  try {
    src.cv = big!;
    src.ctx = bc;
    bc.setTransform(1, 0, 0, 1, 0, 0);
    bc.clearRect(0, 0, 480 * Z, 270 * Z);
    viewT(bc, frameV());
    fn();
  } finally {
    src.cv = cv;
    src.ctx = cx;
  }
  return maskOf();
}

/**
 * The pinned clock, and why a fixed `now` at draw time was not enough.
 *
 * The first version of this file drew every row at a constant `now` and still produced masks
 * that moved by one or two cells between two page loads of the same URL — which is exactly the
 * size of the deltas being looked for. The leak is `setEmotion`: it stamps `emoStart` off
 * `performance.now()`, and `face.ts` feeds `now - emoStart` to `headMotion`, so the head's
 * position in a sneeze kick or a startle jolt depended on how long the page had been open when
 * the row was measured. In the hysteresis mode that is worse than noise: the two renders being
 * subtracted are taken seconds apart, so the head-motion phase differs between them and the
 * difference shows up as cells nobody asked about.
 *
 * So `performance.now` itself is pinned for the length of the run and advanced by hand. Every
 * clock in the engine then reads the same synthetic timeline, every row starts its emotion at
 * the same offset before `DRAW_NOW`, and two rows differ only by what they were asked to
 * differ by. Restored in a `finally`, because a page left with a frozen clock is a page whose
 * animation loop never advances again.
 */
let clock = 0;
let realNow: (() => number) | null = null;
let realRandom: (() => number) | null = null;
/** what `Math.random` answers while the run is pinned; the keep-out sweep varies it */
let rndValue = 0.5;

/**
 * Pinning the clock alone was still not enough, and the second leak is worth naming.
 *
 * `face/life.ts` composes the breath from a rate that *wanders*, and the wander is driven by
 * `Math.random` — seeded at module load and advanced inside `stepFace`. Pinning the dice only
 * across the draw (which is where the tremble reads them) left the breath starting from a
 * different place on every page load, and the head sits a fraction of a cell higher or lower
 * for it: two runs of the same URL disagreed by one cell on about a third of the rows.
 *
 * So the dice are pinned for the whole run, settle included, and `rndValue` is what they
 * answer. 0.5 is the middle of every range the engine derives from them, which is the right
 * default for a face; the keep-out sweep moves it to both ends instead, because there the
 * question is a worst case rather than a typical one.
 */
let realBob = true;

function pinClock(): void {
  if (realNow) return;
  const p = performance as unknown as { now: () => number };
  realNow = p.now.bind(performance);
  p.now = () => clock;
  realRandom = Math.random;
  Math.random = () => rndValue;
  /*
   * The breath is switched off, and this was the third leak.
   *
   * `face/life.ts` holds a wandering respiration phase which the app's own loop advances — and
   * the app runs a variable number of real frames before this module is reached, because
   * `boot()` awaits the dictionary fetch in between. So the breath is at a different point on
   * every page load whatever this file does with the clock afterwards, and it moves the whole
   * head by a fraction of a cell: two runs of the same URL disagreed on ~15 of 40 rows by
   * exactly one cell.
   *
   * `S.headBob` is the reader's own toggle for that translation, so switching it off is the
   * app's supported way of saying "no breath" rather than a poke at private state. It removes
   * a whole-face offset that is the same for every row and is never the subject of any
   * measurement here — what is being asked is the shape of a mouth in cells, not where the
   * head was in its breath when the shutter opened.
   */
  realBob = S.headBob;
  S.headBob = false;
}

function releaseClock(): void {
  if (!realNow) return;
  (performance as unknown as { now: () => number }).now = realNow;
  realNow = null;
  if (realRandom) Math.random = realRandom;
  realRandom = null;
  S.headBob = realBob;
}

/** Walk the springs to rest without touching an animation frame. */
function settle(frames = SETTLE): void {
  for (let i = 0; i < frames; i++) {
    clock += DT * 1000;
    stepFace(DT, clock);
  }
}

/** Blinks off: a blink landing on the sample frame is 30 cells of lid and no information. */
function noBlink(): void {
  timing.blinkStart = -1e9;
  timing.nextBlink = 1e12;
}

/**
 * One rendition, settled and drawn.
 *
 * The clock is rewound so that the *target* emotion always begins exactly `SETTLE` frames
 * before `DRAW_NOW`, whether or not a predecessor was walked first. Without that the two halves
 * of the hysteresis comparison would sit at different ages and `headMotion` would answer
 * differently for reasons that have nothing to do with the mouth.
 */
function renderFace(name: string, variant: number, pre?: string): Uint8Array {
  const span = SETTLE * DT * 1000;
  clock = DRAW_NOW - span * (pre ? 2 : 1);
  /*
   * Empty the particle pool, and this was the fourth leak.
   *
   * `face.ts` calls `spawnFx` and `drawParts` on every frame, and the pool survives between
   * rows: tears, sparks and hearts spawned while one emotion was being measured were still on
   * screen for the next one. Within a single pass that is merely wrong; across two passes it
   * is *visibly* wrong, because the pool the second pass inherits is not the one the first
   * pass inherited — `__vsheetRerun` reported 58 of 469 rows moving, the worst of them
   * (HOPEFUL) by eight cells, which is a sparkle, not a rounding error.
   */
  clearParts();
  noBlink();
  if (pre) {
    setEmotion(pre, 0);
    settle();
  }
  setEmotion(name, variant);
  settle();
  clock = DRAW_NOW;
  noBlink();
  return paint(() => drawFace(DRAW_NOW, 0));
}

/**
 * `?vsheet=morph&pairs=A>B,C>D`: each pair as a strip of frames taken while B arrives from a
 * settled A — what a transition looks like halfway, which a sheet of settled faces never shows.
 */
const MORPH_FRAMES = [0, 2, 4, 6, 8, 11, 15, 22, 40];

function modeMorph(pairs: readonly string[]): Row[] {
  const rows: Row[] = [];
  for (const pair of pairs) {
    const [a, b] = pair.split('>');
    if (!a || !b) continue;
    for (const f of MORPH_FRAMES) {
      clock = DRAW_NOW - (SETTLE + f) * DT * 1000;
      clearParts();
      noBlink();
      setEmotion(a, 0);
      settle();
      setEmotion(b, 0);
      settle(f);
      clock = DRAW_NOW;
      noBlink();
      const mask = paint(() => drawFace(DRAW_NOW, 0));
      rows.push({
        label: `${a}>${b} ${f}f`, mask, img: RAW ? snapRaw() : undefined, cells: count(mask), diff: 0, n: {},
      });
    }
  }
  return rows;
}

const mouthNow = (): Record<string, number> => {
  const o: Record<string, number> = {};
  for (const k of MOUTH_KEYS) o[k] = +mouth[k].x.toFixed(3);
  return o;
};

// ---- the modes -------------------------------------------------------------------------

/** every rendition, plus what the mouth is worth in cells */
function modeFaces(only: readonly string[]): Row[] {
  const rows: Row[] = [];
  const names = only.length ? EMOTION_NAMES.filter((n) => only.includes(n)) : EMOTION_NAMES;
  for (const name of names) {
    for (let v = 0; v < (CANON_ONLY ? 1 : variantCount(name)); v++) {
      const withMouth = renderFace(name, v);
      const rgb = COLOR ? lastRGB : undefined;
      const img = RAW ? snapRaw() : undefined;
      const peakOn = bandPeak();
      const brOn = brightCopy();
      const m = mouthNow();
      const show = S.showMouth;
      S.showMouth = false;
      // no re-settle: the springs are already where they are, and the only difference between
      // the two frames must be the mouth
      const without = paint(() => drawFace(DRAW_NOW, 0));
      const peakOff = bandPeak();
      const delta = bandDeltaPeak(brOn, lastBright);
      S.showMouth = show;
      rows.push({
        label: v ? `${name}·v${v}` : name,
        mask: withMouth,
        rgb,
        img,
        cells: count(withMouth),
        diff: xorCells(withMouth, without),
        n: {
          mouthCells: xorCells(withMouth, without),
          faceCells: count(withMouth),
          bandPeak: +peakOn.toFixed(4),
          bandPeakOff: +peakOff.toFixed(4),
          mouthPeak: +delta.peak.toFixed(4),
          mouthPeakRow: delta.row,
          mOpen: m.mOpen,
          mW: m.mW,
          mCurve: m.mCurve,
          mCorner: m.mCorner,
          mTeeth: m.mTeeth,
          mRound: m.mRound,
        },
      });
    }
  }
  return rows;
}

/**
 * The mouth on its own, with no face around it: `?vsheet=mouthonly`.
 *
 * `faces` mode reports a mouth's worth in cells by subtracting the same face drawn without it,
 * and two renditions came back at exactly zero — not "faint", zero, over the whole grid. Two
 * very different things produce that: `drawMouth` drawing nothing for those parameters, or
 * something later in `drawFace` covering it. This mode settles the real springs, then paints
 * the mouth alone through the shipped `drawMouth` with the shipped anchor, so whichever it is
 * can be named rather than guessed at.
 */
function modeMouthOnly(only: readonly string[]): Row[] {
  const rows: Row[] = [];
  const names = only.length ? EMOTION_NAMES.filter((n) => only.includes(n)) : EMOTION_NAMES;
  for (const name of names) {
    for (let v = 0; v < variantCount(name); v++) {
      // settle through the real path first, so the springs hold the rendition's own numbers
      renderFace(name, v);
      const m = mouthNow();
      const mask = paint(() => {
        const c = src.ctx;
        for (const k of MOUTH_KEYS) SCRATCH[k] = mouth[k].x;
        c.save();
        c.translate(A.mouthCx, A.mouthCy + SCRATCH.mY);
        const ms = mouthScaleNow();
        c.scale(ms, ms);
        drawMouth(c, SCRATCH, DRAW_NOW, C(MAIN, 1), C(ACC, 1));
        c.restore();
      });
      const peak = bandPeak();
      /*
       * The full-resolution bounding box of what was actually painted.
       *
       * Two renditions report zero cells and a zero band peak even with the lit threshold
       * dropped to 0.0005, which says the grid saw nothing — but the grid is a downsample, and
       * "nothing reached a cell" and "nothing was drawn" are still two different answers. This
       * reads the render surface itself, so the row can say which. Only computed when the run
       * is narrowed with `&only`, because it is half a million pixels a row.
       */
      const bb = only.length ? bbox() : { x0: -1, y0: -1, x1: -1, y1: -1, n: -1 };
      rows.push({
        label: v ? `${name}·v${v}` : name,
        mask,
        cells: count(mask),
        diff: count(mask),
        n: {
          cells: count(mask),
          peak: +peak.toFixed(4),
          rawPx: bb.n,
          rawX0: bb.x0,
          rawY0: bb.y0,
          rawX1: bb.x1,
          rawY1: bb.y1,
          ...m,
        },
      });
    }
  }
  return rows;
}

/**
 * The predecessors the branch used to swing on.
 *
 * FURIOUS settles at mOpen 18 and SOBBING at 18 as well — the pair named in the note on
 * `mouth.ts:opens()`, one approaching every subsequent face's target from a wide mouth and the
 * other from a narrow one. NEUTRAL is the third because it is what the app actually comes from
 * most of the time.
 */
const PRECEDE = ['FURIOUS', 'SOBBING', 'NEUTRAL'] as const;

function modeHyst(only: readonly string[]): Row[] {
  const rows: Row[] = [];
  const names = only.length ? EMOTION_NAMES.filter((n) => only.includes(n)) : EMOTION_NAMES;
  for (const name of names) {
    for (let v = 0; v < variantCount(name); v++) {
      const masks: Uint8Array[] = [];
      const opens: number[] = [];
      for (const p of PRECEDE) {
        masks.push(renderFace(name, v, p));
        opens.push(+mouth.mOpen.x.toFixed(3));
      }
      let worst = 0;
      let pair = '';
      for (let i = 0; i < masks.length; i++) {
        for (let j = i + 1; j < masks.length; j++) {
          const d = xorCells(masks[i], masks[j]);
          if (d > worst) {
            worst = d;
            pair = `${PRECEDE[i]}/${PRECEDE[j]}`;
          }
        }
      }
      const base = v ? `${name}·v${v}` : name;
      if (only.length) {
        // narrowed to a few names: emit one tile per predecessor, because the point of looking
        // at a flip is seeing both pictures side by side rather than a number saying they differ
        PRECEDE.forEach((pre, i) => {
          rows.push({
            label: `${base} ←${pre}`,
            mask: masks[i],
            cells: count(masks[i]),
            diff: worst,
            n: { diffCells: worst, mOpen: opens[i], cells: count(masks[i]) },
            note: worst ? `worst pair ${pair}` : undefined,
          });
        });
        continue;
      }
      rows.push({
        label: base,
        mask: masks[0],
        cells: count(masks[0]),
        diff: worst,
        n: {
          diffCells: worst,
          mOpenFrom: +Math.max(...opens).toFixed(3),
          mOpenSpread: +(Math.max(...opens) - Math.min(...opens)).toFixed(4),
        },
        note: worst ? `worst pair ${pair}` : undefined,
      });
    }
  }
  return rows;
}

/**
 * The instant inside the run where the mouth is most open.
 *
 * The first mood sheet sampled `t` on a round multiple of the syllable period — which is
 * exactly the zero of the envelope — and produced forty shut mouths that all looked plausible
 * and agreed with each other. So the sample point is *found*, per combination, by asking the
 * engine for its own amplitude across the run and taking the peak.
 *
 * **`speechAt` has to be called before the trace is read, and that is not a formality.**
 * `speechTrace` reports `amp`, `syllable` and `pause` as *last written* — they are set inside
 * `sample()` and nowhere else, so a trace taken without a sample in front of it returns the
 * state of the previous frame, and at t 0 that is a silent engine. The first run of this
 * function read the trace on its own and reported all forty combinations at amp 0.000, peak at
 * t 0, zero cells changed: forty identical rows under forty different names, which is the same
 * artefact as the fabricated gate table and just as convincing. Hence the scratch mouth.
 */
const SCRATCH: MouthAll = { ...MOUTH_BASE };

function peakAt(ms: number): number {
  let best = -1;
  let bestT = 0;
  for (let t = 0; t < Math.min(ms, 2500); t += 4) {
    speechAt(SCRATCH, t);
    const tr = speechTrace(t);
    if (!tr.pause && tr.amp > best) {
      best = tr.amp;
      bestT = t;
    }
  }
  return bestT;
}

function modeSpeech(carrier: string): Row[] {
  const rows: Row[] = [];
  const MS = 3000;
  clock = DRAW_NOW - SETTLE * DT * 1000;
  noBlink();
  setEmotion(carrier, 0);
  settle();
  clock = DRAW_NOW;
  noBlink();
  endSpeech(0);
  const silent = paint(() => drawFace(DRAW_NOW, 0));
  const silentCells = count(silent);

  for (const speed of SPEECH_SPEEDS) {
    for (const mood of SPEECH_MOODS) {
      // a hard stop first: `startSpeech` glides the first 70 ms down from the outgoing claim's
      // amplitude, and that glide would leak the previous row into this one
      endSpeech(0);
      startSpeech({ ms: MS, speed, mood, at: 0, seed: SEED });
      const t = peakAt(MS);
      // sample *at* the peak before reading the trace, for the reason spelled out on `peakAt`:
      // the trace's amp/syllable/pause are last-written, so without this line they report the
      // final step of the scan instead of the instant being drawn
      speechAt(SCRATCH, t);
      const tr = speechTrace(t);
      // the origin shift: restart with `at` in the past by exactly `t`, so `speechMouth` inside
      // `drawFace` samples that instant off the wall clock it insists on reading
      const at = (ms: number): Uint8Array => {
        endSpeech(0);
        startSpeech({ ms: MS, speed, mood, at: DRAW_NOW - Math.max(0, ms), seed: SEED });
        return paint(() => drawFace(DRAW_NOW, 0));
      };
      const mask = at(t);
      const img = RAW ? snapRaw() : undefined;
      const m = mouthNow();
      // four instants through the syllable the peak belongs to, so a mood that only differs on
      // the way in or the way out is not filed as a duplicate of its neighbour
      const step = Math.max(20, tr.segDur / 4);
      const fp = new Uint8Array(COLS * ROWS * 4);
      [t - step, t, t + step, t + step * 2].forEach((x, i) => {
        fp.set(at(x), i * COLS * ROWS);
      });
      // leave the engine on the frame the picture was taken at
      at(t);
      rows.push({
        label: `${speed}·${mood}`,
        mask,
        img,
        cells: count(mask),
        diff: xorCells(mask, silent),
        n: {
          speechCells: xorCells(mask, silent),
          faceCells: count(mask),
          silentCells,
          tPeak: t,
          amp: +tr.amp.toFixed(3),
          syllable: tr.syllable,
          carrierOpen: m.mOpen,
        },
        note: tr.path.join('→'),
        fp,
      });
    }
  }
  endSpeech(0);
  return rows;
}

/**
 * Every element's clearance from the eye box, off the pixels rather than off the anchor.
 *
 * `EYE_KEEPOUT` is a vertical line at x 344 between y 53 and 157: the outer edge of the widest
 * eye in the catalogue. Nothing opaque may cross it, because at 64 columns an overlay and an eye
 * that share a cell are one blob. Several elements are documented as sitting "about a cell"
 * clear of it, and a cell is 7.5 logical px — which is not a clearance, it is a coin toss. So
 * this rasterises each element and takes the leftmost lit pixel inside that band, on the
 * right-hand side of the frame, over the eight synthetic faces and a sweep of its clock.
 *
 * ## Why it is two passes on a small canvas
 *
 * The obvious version — every element × 8 faces × 40 phases × both sibling answers × three
 * dice — is a hundred and forty thousand rasterise-and-read cycles, and it did not finish
 * inside a sixty-second navigation. Nothing about it was wrong except its cost, so:
 *
 *  - the surface is a **240 × 130 canvas translated onto the band**, not the full frame. The
 *    clear and the read are the whole expense of a cycle, and this cuts both by sixteen.
 *    Art outside the band is clipped away, which is exactly the art this measurement does not
 *    care about;
 *  - **pass one** is cheap and covers everything: 8 faces × 20 phases, both sibling answers,
 *    the dice at 0.5. It answers "does this element put anything within eight cells of the
 *    line at all", which for most of the catalogue is no;
 *  - **pass two** re-sweeps only the candidates it found, at 40 phases and all three dice
 *    values, and that is the number reported. An element the first pass never saw near the
 *    line is reported from the first pass, which is honest: its clearance is "more than eight
 *    cells", and the exact figure past that is of no interest to anybody.
 */
const RND_SWEEP = [0.02, 0.5, 0.98] as const;

/** how near the line an element has to come in pass one to earn the expensive pass */
const CANDIDATE_PX = 8 * (480 / 64);

/** the band, in logical px: the keep-out box plus a margin for a stroke that overhangs it */
const BAND_X = 240;
const BAND_W = 240;
const BAND_Y = 40;
const BAND_H = 130;

let bandCv: HTMLCanvasElement | null = null;
let bandC: CanvasRenderingContext2D | null = null;

function bandSurface(): CanvasRenderingContext2D {
  if (!bandC) {
    bandCv = document.createElement('canvas');
    bandCv.width = BAND_W;
    bandCv.height = BAND_H;
    const c = bandCv.getContext('2d', { willReadFrequently: true });
    if (!c) throw new Error('2d context unavailable');
    bandC = c;
  }
  return bandC;
}

/**
 * The leftmost logical x this element lights inside the keep-out band, and at what height.
 *
 * The height is reported because the box is a rectangle and the eye is a rounded rectangle:
 * the widest eye reaches x 344 only across its middle, and in the last few pixels of the band
 * (y approaching 157, or 53) its own corner radius pulls it back in. So a pixel crossing the
 * line at y 150 is a clipped *corner of the box* and may well not touch the eye at all, while
 * the same pixel at y 105 is on the eye. One number cannot say which; two can.
 */
function leftmostInBand(
  def: (typeof OVERLAYS)[OverlayId], ctx: OverlayDrawCtx, c: CanvasRenderingContext2D,
): { x: number; y: number } {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, BAND_W, BAND_H);
  // translate the logical frame onto the band, so the art lands where it would on the face
  c.setTransform(1, 0, 0, 1, -BAND_X, -BAND_Y);
  def.drawBack?.(ctx);
  def.draw(ctx);
  const y0 = EYE_KEEPOUT.top - BAND_Y;
  const y1 = EYE_KEEPOUT.bottom - BAND_Y;
  const d = c.getImageData(0, y0, BAND_W, y1 - y0).data;
  let min = Infinity;
  let minY = -1;
  for (let y = 0; y < y1 - y0; y++) {
    for (let x = 0; x < BAND_W; x++) {
      const o = (y * BAND_W + x) * 4;
      const br = (Math.max(d[o], d[o + 1], d[o + 2]) / 255) * (d[o + 3] / 255);
      if (br > LIT) {
        if (BAND_X + x < min) {
          min = BAND_X + x;
          minY = EYE_KEEPOUT.top + y;
        }
        break; // the leftmost on this row is all this row can contribute
      }
    }
  }
  return { x: min, y: minY };
}

function modeKeepout(only: readonly string[]): Row[] {
  const c = bandSurface();
  const rows: Row[] = [];
  const ids = (only.length
    ? OVERLAY_IDS.filter((id) => only.includes(id.toUpperCase()))
    : OVERLAY_IDS) as readonly OverlayId[];

  const v: FaceView = { ...REST };
  const alone: OverlayQuery = { live: () => 0 };
  const allOn: OverlayQuery = { live: () => 1 };

  /** one sweep of one element; `phases` and `dice` decide how expensive it is */
  const sweep = (
    id: OverlayId, phases: number, dice: readonly number[],
  ): { minX: number; minY: number; face: string; phase: number; dice: number } => {
    const def = OVERLAYS[id];
    let minX = Infinity;
    let minY = -1;
    let face = '';
    let phase = 0;
    let die = 0.5;
    for (const rv of dice) {
      rndValue = rv;
      for (const q of [alone, allOn]) {
        for (const f of FACES) {
          Object.assign(v, REST, f.v);
          const inst: OverlayInst = {
            id, intensity: 1, target: 1, phase: 0, age: 4000, gate: 1, s0: 0, s1: 0,
          };
          const ctx: OverlayDrawCtx = {
            c, now: 0, dt: DT, phase: 0, a: 1, view: v, q, main: MAIN, acc: ACC, inst,
          };
          for (let k = 0; k < phases; k++) {
            inst.phase = (k * 12) / phases;
            ctx.phase = inst.phase;
            ctx.now = 1000 + (k * 12000) / phases;
            const hit = leftmostInBand(def, ctx, c);
            if (hit.x < minX) {
              minX = hit.x;
              minY = hit.y;
              face = f.label;
              phase = inst.phase;
              die = rv;
            }
          }
        }
      }
    }
    rndValue = 0.5;
    return { minX, minY, face, phase, dice: die };
  };

  for (const id of ids) {
    let r = sweep(id, 20, [0.5]);
    let refined = false;
    if (Number.isFinite(r.minX) && r.minX < EYE_KEEPOUT.x + CANDIDATE_PX) {
      r = sweep(id, 40, RND_SWEEP);
      refined = true;
    }
    const clearPx = Number.isFinite(r.minX) ? r.minX - EYE_KEEPOUT.x : Infinity;
    rows.push({
      label: id,
      mask: new Uint8Array(COLS * ROWS),
      cells: 0,
      diff: 0,
      n: {
        minX: Number.isFinite(r.minX) ? +r.minX.toFixed(2) : -1,
        clearPx: Number.isFinite(clearPx) ? +clearPx.toFixed(2) : 999,
        clearCells: Number.isFinite(clearPx) ? +(clearPx / CELL_PX).toFixed(2) : 999,
        atY: r.minY,
        phase: +r.phase.toFixed(1),
        refined: refined ? 1 : 0,
      },
      note: Number.isFinite(r.minX)
        ? `worst on "${r.face}" phase ${r.phase.toFixed(1)} dice ${r.dice}`
        : 'nothing in the band',
    });
  }
  return rows;
}

// ---- the page --------------------------------------------------------------------------

/** Draw one row's cell mask as a tile, big enough that one cell is unmistakable. */
function tile(
  c: CanvasRenderingContext2D, r: Row, x: number, y: number, w: number, h: number, dpr: number,
): void {
  if (r.img) {
    tileRaw(c, r, x, y, w, h, dpr);
    return;
  }
  const s = Math.min(w / COLS, (h - 16 * dpr) / ROWS);
  c.save();
  c.strokeStyle = 'rgba(255,255,255,.08)';
  c.lineWidth = 1;
  c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const ox = x + (w - COLS * s) / 2;
  const oy = y + 15 * dpr;
  c.fillStyle = '#0a1014';
  c.fillRect(ox, oy, COLS * s, ROWS * s);
  /*
   * One path, one fill — not a `fillRect` per cell.
   *
   * A full page of tiles is up to forty thousand cells, and a fill each dropped this page's own
   * animation frames to 1.3 fps. That did not corrupt a single number (nothing here reads the
   * clock) and the fps stamp went red exactly as it is meant to — but a harness whose HUD says
   * "under 40" because of its own HUD is a harness that cries wolf, and the next real stall
   * would be read as this one. Cells occupy disjoint slots, so a thousand subpaths fill
   * identically to a thousand fills; `moveTo` per cell is not needed for rectangles.
   */
  if (r.rgb) {
    // the way core/grid.ts lights a cell: the art's own colour at alpha = brightness × 1.15
    for (let i = 0; i < r.mask.length; i++) {
      if (!r.mask[i]) continue;
      const o = i * 4;
      const br = (Math.max(r.rgb[o], r.rgb[o + 1], r.rgb[o + 2]) / 255) * (r.rgb[o + 3] / 255);
      c.globalAlpha = Math.min(1, br * 1.15);
      c.fillStyle = `rgb(${r.rgb[o]},${r.rgb[o + 1]},${r.rgb[o + 2]})`;
      c.fillRect(ox + (i % COLS) * s + s * 0.08, oy + ((i / COLS) | 0) * s + s * 0.08, s * 0.84, s * 0.84);
    }
    c.globalAlpha = 1;
  }
  c.fillStyle = '#35f2d3';
  c.beginPath();
  for (let i = 0; i < (r.rgb ? 0 : r.mask.length); i++) {
    if (!r.mask[i]) continue;
    const cx = (i % COLS) * s;
    const cy = ((i / COLS) | 0) * s;
    c.rect(ox + cx + s * 0.08, oy + cy + s * 0.08, s * 0.84, s * 0.84);
  }
  c.fill();
  c.fillStyle = r.diff > 0 && r.diff < 2 ? '#ff9a6b' : '#eaf6ff';
  c.font = `700 ${10 * dpr}px "JetBrains Mono",monospace`;
  c.fillText(
    `${r.label}  ${r.cells}c  Δ${r.diff}`,
    ox, y + 11 * dpr,
  );
  c.restore();
}

function tileRaw(
  c: CanvasRenderingContext2D, r: Row, x: number, y: number, w: number, h: number, dpr: number,
): void {
  const img = r.img!;
  const s = Math.min(w / img.width, (h - 16 * dpr) / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  const ox = x + (w - dw) / 2;
  const oy = y + 15 * dpr;
  c.save();
  c.fillStyle = '#110f14';
  c.fillRect(ox, oy, dw, dh);
  // the compositor's MAX glow: a 7 px blur of the frame at .85 under the frame itself
  c.filter = `blur(${7 * Z * s}px)`;
  c.globalAlpha = 0.85;
  c.drawImage(img, ox, oy, dw, dh);
  c.filter = 'none';
  c.globalAlpha = 1;
  c.drawImage(img, ox, oy, dw, dh);
  c.fillStyle = '#eaf6ff';
  c.font = `700 ${10 * dpr}px "JetBrains Mono",monospace`;
  c.fillText(r.label, ox, y + 11 * dpr);
  c.restore();
}

export function startVerifySheet(): boolean {
  const p = new URLSearchParams(location.search);
  const mode = p.get('vsheet');
  if (mode === null) return false;

  const only = (p.get('only') ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const cols = Math.max(1, Number(p.get('cols')) || 8);
  const rowsPer = Math.max(1, Number(p.get('rows')) || 5);
  let page = Math.max(0, Number(p.get('page')) || 0);
  // mouths are drawn at a 390 px phone's face scale unless `mk` names another (1.9 = desktop)
  MOUTH_PIN.k = Number(p.get('mk')) || 0.75;

  // the app's own canvas is not what is being looked at, and its loop must not step the
  // springs behind a measurement that steps them itself
  app.paused = true;
  const grid = document.getElementById('cvGrid');
  if (grid) grid.style.display = 'none';
  document.body.style.background = '#06090c';

  // one layout step so `view` and the settings are where the app would have them; the render
  // frame itself is this module's own and does not read faceV
  stepLayout(1, false, false);

  /**
   * The page's rAF rate, measured and stamped.
   *
   * Nothing in this file depends on it — every number above comes off `stepFace` at a fixed
   * 60 Hz and a synchronous draw. It is measured and shown anyway, in red under 40, because
   * the project has twice shipped a table taken in a tab that was not being served animation
   * frames, and a reader of the result deserves to see that this run was not one of them
   * even when the answer is "it could not have been".
   */
  let fps = 0;
  let frames = 0;
  let t0 = performance.now();
  const spin = (now: number): void => {
    frames++;
    if (now - t0 > 500) {
      fps = Math.round((frames * 1000) / (now - t0));
      frames = 0;
      t0 = now;
    }
    requestAnimationFrame(spin);
  };
  requestAnimationFrame(spin);

  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:80';
  document.body.appendChild(cv);
  const c = cv.getContext('2d');
  if (!c) throw new Error('2d context unavailable');

  const hud = document.createElement('div');
  hud.style.cssText =
    'position:fixed;right:8px;bottom:8px;z-index:90;font:700 12px/1.5 "JetBrains Mono",monospace;'
    + 'color:#eaf6ff;background:rgba(0,0,0,.78);padding:6px 10px;border:1px solid rgba(255,255,255,.2);'
    + 'pointer-events:none;white-space:pre';
  document.body.appendChild(hud);

  CANON_ONLY = p.has('canon');
  COLOR = p.has('color');
  RAW = p.has('raw');
  const crop = (p.get('crop') ?? '').split(',').map(Number);
  if (crop.length === 4 && crop.every((n) => Number.isFinite(n))) CROP = crop;
  const litArg = Number(p.get('lit'));
  if (Number.isFinite(litArg) && litArg > 0) LIT = litArg;

  const settleArg = Number(p.get('settle'));
  if (Number.isFinite(settleArg) && settleArg > 0) SETTLE = Math.round(settleArg);

  const carrier = (p.get('carrier') ?? 'NEUTRAL').toUpperCase();
  const t = performance.now();

  /**
   * Run the whole mode again and report how many cells moved.
   *
   * A harness that cannot repeat itself cannot be quoted, and "it agrees with itself" is not
   * something to assume — the first three versions of this file did not, by one cell on about
   * a third of the rows, and every one of those was a real leak of live state into a
   * measurement (the emotion's age, the breath's wander, the dice). So repeatability is a
   * published number: `__vsheetRerun()` gives the per-row delta between two passes taken in
   * the same page, which separates "this file is not deterministic" from "the app is not".
   */
  const runOnce = (): Row[] => {
    try {
      pinClock();
      return mode === 'speech' ? modeSpeech(EMOTION_NAMES.includes(carrier) ? carrier : 'NEUTRAL')
        : mode === 'hyst' ? modeHyst(only)
          : mode === 'keepout' ? modeKeepout(only)
            : mode === 'mouthonly' ? modeMouthOnly(only)
              : mode === 'morph' ? modeMorph((p.get('pairs') ?? 'NEUTRAL>HAPPY').toUpperCase().split(','))
              : modeFaces(only);
    } finally {
      releaseClock();
    }
  };

  const rows = runOnce();
  const took = Math.round(performance.now() - t);

  const dbg = window as unknown as {
    __vsheetRerun?: () => { rows: number; moved: number; worst: number; where: string };
    __vsheetMasks?: () => { label: string; m: string }[];
    __vsheetPairs?: (n?: number) => { a: string; b: string; diff: number; motion: number }[];
    __vsheet?: () => {
      mode: string; fps: number; tookMs: number; cellPx: number; rows: number;
      carrier?: string;
      table: { label: string; cells: number; diff: number; note?: string; n: Record<string, number> }[];
    };
  };
  /**
   * The raw cell masks, and the closest pairs among them.
   *
   * "No two of these are the same" is the second half of the acceptance criterion for both the
   * eight moods and the twenty-one newest faces, and a difference in *cell count* is not it:
   * two different shapes can light the same number of cells. So the masks come out as data and
   * the pair table is the XOR between every two rows, smallest first — the pairs at the top are
   * the ones a person is being asked to tell apart.
   */
  dbg.__vsheetRerun = () => {
    const again = runOnce();
    let moved = 0;
    let worst = 0;
    let where = '';
    for (let i = 0; i < rows.length && i < again.length; i++) {
      const d = xorCells(rows[i].mask, again[i].mask);
      if (d) moved++;
      if (d > worst) {
        worst = d;
        where = rows[i].label;
      }
    }
    return { rows: rows.length, moved, worst, where };
  };

  dbg.__vsheetMasks = () => rows.map((r) => ({ label: r.label, m: Array.from(r.mask).join('') }));
  dbg.__vsheetPairs = (n = 12) => {
    const out: { a: string; b: string; diff: number; motion: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i];
        const b = rows[j];
        out.push({
          a: a.label,
          b: b.label,
          diff: xorCells(a.mask, b.mask),
          motion: a.fp && b.fp ? xorCells(a.fp, b.fp) : xorCells(a.mask, b.mask),
        });
      }
    }
    return out.sort((x, y) => x.diff - y.diff || x.motion - y.motion).slice(0, n);
  };

  dbg.__vsheet = () => ({
    mode: mode || 'faces',
    fps,
    tookMs: took,
    cellPx: CELL_PX,
    rows: rows.length,
    ...(mode === 'speech' ? { carrier } : {}),
    table: rows.map((r) => ({
      label: r.label, cells: r.cells, diff: r.diff, note: r.note, n: r.n,
    })),
  });

  const draw = (): void => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const per = cols * rowsPer;
    const pages = Math.max(1, Math.ceil(rows.length / per));
    page = ((page % pages) + pages) % pages;
    const slice = rows.slice(page * per, page * per + per);

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#06090c';
    c.fillRect(0, 0, cv.width, cv.height);

    const cw = (W * dpr) / cols;
    const ch = ((H - 26) * dpr) / rowsPer;
    slice.forEach((r, i) => {
      tile(c, r, (i % cols) * cw, ((i / cols) | 0) * ch, cw, ch, dpr);
    });

    shown = `${page + 1}/${pages}`;
    hudOnly();
  };

  let shown = '1/1';
  /**
   * The fps stamp, refreshed on its own.
   *
   * Stamped in every mode and reddened under 40 because this project has twice filed a table
   * taken in a tab that was not being served animation frames. The wording is deliberate: the
   * numbers above it do not read the clock at all, so a low reading here is information about
   * the *page*, not a reason to distrust the table — and saying so is better than leaving a
   * reader to guess which of the two it means.
   */
  function hudOnly(): void {
    const flat = rows.filter((r) => r.diff < 1).length;
    hud.textContent =
      `vsheet ${mode || 'faces'} — ${rows.length} rows, page ${shown}, ${took} ms, settle ${SETTLE}f\n`
      + `grid ${COLS}×${ROWS}, cell ${CELL_PX} logical px · rAF ${fps} fps`
      + `${fps < 40 ? '  ← UNDER 40, but nothing here reads it' : ''}\n`
      + `${flat} row(s) with a sub-cell delta · ← → page`;
    hud.style.color = fps < 40 ? '#ff8a6b' : '#eaf6ff';
  }

  draw();
  // the tiles are static; only the fps stamp moves, so the HUD is refreshed on its own and the
  // tiles are repainted only when the page actually changes
  setInterval(hudOnly, 500);

  addEventListener('keydown', (e) => {
    if (e.code === 'ArrowRight') {
      page++;
      draw();
    }
    if (e.code === 'ArrowLeft') {
      page--;
      draw();
    }
  });

  console.info(
    `[vsheet] ${mode || 'faces'}: ${rows.length} rows in ${took} ms, `
    + `cell ${CELL_PX} px, emotion now ${getEmotion()}`,
  );
  return true;
}
