/**
 * The gate table, measured headlessly: `node src/dev/gate-table.mjs`.
 *
 * Every gate in the overlay layer is a function of the live face, so writing an act means
 * knowing what each emotion does to `lookUp`, `closed`, `mouthOpen` and `shake`. Guessing
 * does not work: SCARED, for one, has the widest-open eyes in the catalogue.
 *
 * ## Why this is not the browser page next door
 *
 * `?ovltable` measures the same numbers in the real app and it is still the honest check —
 * it reads the springs the renderer reads, through the arbiter the model uses. It also cannot
 * be relied on to finish, for two reasons that have nothing to do with the code:
 *
 *  - **a background tab does not animate.** The springs advance in the app's
 *    `requestAnimationFrame` loop, and Chrome suspends rAF and clamps `setTimeout` to a
 *    second in a hidden tab. A run behind another tab does not slow down — it records the
 *    *resting* face for every emotion and looks like a completed table. That is precisely how
 *    a previous pass at these numbers came to be wrong, and how it came to be wrong in a way
 *    nobody could see: 128 rows, all of them `0.00 / 0.06 / 7.00`, filed under 128 names.
 *  - **five agents share this repository.** Every edit any of them makes to a module the app
 *    imports reloads the page, and a two-minute walk never once reached the end.
 *
 * So: same springs, same `faceView`, no browser. `state.stepFace` is called by hand at a
 * fixed 60 Hz, which makes the result *deterministic* as well as fast — the same emotion
 * measured twice gives the same row, which the browser version cannot promise because the
 * blink lands wherever it lands.
 *
 * ## What it does about the blink
 *
 * `faceView` folds the blink into `closed` on purpose — as far as an overlay is concerned a
 * blinking eye is a shut one — but a blink landing on the sample frame reports SCARED at 1.0
 * and turns the table into noise. So `closed` and `lidT` are the **minimum** over the sample
 * window: the emotion's own lid position with every blink removed. The mouth is reported as a
 * range, because `face/drive.ts` oscillates it for the talking and chewing faces and one
 * number is a lie about half the catalogue.
 *
 * ## Reading it
 *
 * The thresholds the gates in face/overlays.ts actually use:
 *
 *   lookUp   > +0.16  opens the thinking gates (thoughts, idea)
 *   closed   > 0.28   a tear rolls · > 0.55 a dream drifts
 *   mouthMax > 10     `song` is producing something
 *   lookX    |x| > .3 the question mark bobs, the halo slides
 *   heat     > 0.15   `fever`, on max(blush, shake × 2.2) — a flush or a tremble
 *
 * Usage:
 *   node src/dev/gate-table.mjs                  every emotion, TSV on stdout
 *   node src/dev/gate-table.mjs --acts           only the emotions the acts name, plus a
 *                                                per-act verdict on whether its gates move
 *   node src/dev/gate-table.mjs --only A,B,C
 */
import { createServer } from 'vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The smallest DOM surface these modules evaluate against.
 *
 * Kept in step with `scripts/gen-catalogs.mjs` by hand rather than shared, because that file
 * belongs to the prompt pipeline and importing a dev harness into a CI job is how a harness
 * ends up gating a release. Anything that needs more than this belongs in a data module.
 */
function installStubs() {
  const store = new Map();
  const el = () => ({
    style: {},
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    appendChild() {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, remove() {},
    getContext: () => ({
      setTransform() {}, scale() {}, fillRect() {}, clearRect() {}, save() {}, restore() {},
      drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData() {},
      canvas: { width: 0, height: 0 },
    }),
    querySelector: () => el(), querySelectorAll: () => [],
    width: 0, height: 0, dataset: {},
  });
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.AudioContext = class { resume() {} };
  globalThis.document = {
    createElement: el, body: el(), documentElement: el(),
    getElementById: () => el(), querySelector: () => el(), querySelectorAll: () => [],
    addEventListener() {}, fonts: { load: async () => {}, ready: Promise.resolve() },
  };
  globalThis.window = {
    addEventListener() {}, devicePixelRatio: 1, location: { hostname: 'localhost', search: '' },
    matchMedia: globalThis.matchMedia,
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'en', languages: ['en'], userAgent: 'node' },
    configurable: true,
  });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
}

/** frames of settling before the window opens, and frames sampled in it */
// 4 s. The old value was 54 frames (0.9 s) on the belief that "the slowest face spring is
// well inside that", and a measurement disproved it: 241 of 469 renditions still render
// differently depending on which emotion preceded them at 0.9 s, 94 of them by more than
// three grid cells, the worst by a hundred (FEVERISH out of FURIOUS reads 119 lit cells with
// arched eyes against 208 with solid ones). The plateau is at 4 s. That matters more here
// than the runtime it costs, because acts are authored against this table: a settle that has
// not finished measures the previous face, and nothing in the output says so.
const SETTLE_FRAMES = 240;
const WINDOW_FRAMES = 36; // 0.6 s: long enough to see the trough of a 2 Hz mouth

const DT = 1 / 60;

async function main() {
  installStubs();
  const server = await createServer({
    configFile: false,
    root: ROOT,
    resolve: { alias: { '@': join(ROOT, 'src') } },
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });

  const state = await server.ssrLoadModule('/src/face/state.ts');
  const emotions = await server.ssrLoadModule('/src/face/emotions.ts');
  const ovl = await server.ssrLoadModule('/src/face/overlay-state.ts');
  const choreo = await server.ssrLoadModule('/src/face/choreography.ts');
  const overlayModel = await server.ssrLoadModule('/src/face/overlay-model.ts');

  const args = process.argv.slice(2);
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const wantActs = args.includes('--acts');

  const actNames = [
    ...new Set(
      choreo.CHOREO_IDS.flatMap((id) =>
        choreo.CHOREO[id].steps.map((s) => s.emotion).filter(Boolean),
      ),
    ),
  ];
  const names = onlyArg
    ? onlyArg.slice(7).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    : wantActs
      ? actNames
      : emotions.EMOTION_NAMES;

  const rows = new Map();
  let now = 0;

  for (const name of names) {
    state.setEmotion(name, 0);
    for (let i = 0; i < SETTLE_FRAMES; i++) {
      now += DT * 1000;
      state.stepFace(DT, now);
    }
    const r = {
      name, lookUp: 0, lookX: 0, closed: 1, lidT: 1, mouthMin: 1e9, mouthMax: -1e9,
      curve: 0, shake: 0, blush: 0, heat: 0,
    };
    for (let i = 0; i < WINDOW_FRAMES; i++) {
      now += DT * 1000;
      state.stepFace(DT, now);
      const v = ovl.faceView(now);
      // the lids: the minimum is the emotion's own position, blinks excluded
      if (v.closed < r.closed) r.closed = v.closed;
      if (v.lidT < r.lidT) r.lidT = v.lidT;
      if (v.mouthOpen < r.mouthMin) r.mouthMin = v.mouthOpen;
      if (v.mouthOpen > r.mouthMax) r.mouthMax = v.mouthOpen;
      r.lookUp += v.lookUp / WINDOW_FRAMES;
      r.lookX += v.lookX / WINDOW_FRAMES;
      r.curve += v.mouthCurve / WINDOW_FRAMES;
      r.shake += v.shake / WINDOW_FRAMES;
      r.blush += v.blush / WINDOW_FRAMES;
    }
    // `fever`'s real input: heat is a flush *or* a tremble, whichever is stronger. Derived
    // here rather than measured, because it is arithmetic over two measured fields — and it
    // has to be here, or the verdict reports `boil_over` as flat for having no blush in it
    r.heat = Math.min(1, Math.max(r.blush, r.shake * 2.2));
    rows.set(name, r);
  }

  await server.close();

  const f = (x) => x.toFixed(2);
  console.log('emotion\tlookUp\tlookX\tclosed\tlidT\tmouthMin\tmouthMax\tcurve\tshake\tblush');
  for (const r of rows.values()) {
    console.log([
      r.name, f(r.lookUp), f(r.lookX), f(r.closed), f(r.lidT),
      f(r.mouthMin), f(r.mouthMax), f(r.curve), f(r.shake), f(r.blush),
    ].join('\t'));
  }

  const all = [...rows.values()];
  const list = (xs, k) => xs.map((r) => `${r.name} ${f(r[k])}`).join(' · ');
  console.log(`\n# lifts the gaze (>0.2):  ${list(all.filter((r) => r.lookUp > 0.2).sort((a, b) => b.lookUp - a.lookUp), 'lookUp')}`);
  console.log(`\n# lowers it (<-0.2):      ${list(all.filter((r) => r.lookUp < -0.2).sort((a, b) => a.lookUp - b.lookUp), 'lookUp')}`);
  console.log(`\n# shuts the eyes (>0.4):  ${list(all.filter((r) => r.closed > 0.4).sort((a, b) => b.closed - a.closed), 'closed')}`);
  console.log(`\n# eyes wide (<0.12):      ${list(all.filter((r) => r.closed < 0.12).sort((a, b) => a.closed - b.closed), 'closed')}`);
  console.log(`\n# mouth opens (max>13):   ${list(all.filter((r) => r.mouthMax > 13).sort((a, b) => b.mouthMax - a.mouthMax), 'mouthMax')}`);
  console.log(`\n# sideways gaze (|x|>.3): ${list(all.filter((r) => Math.abs(r.lookX) > 0.3).sort((a, b) => Math.abs(b.lookX) - Math.abs(a.lookX)), 'lookX')}`);
  console.log(`\n# trembles (>0.15):       ${list(all.filter((r) => r.shake > 0.15).sort((a, b) => b.shake - a.shake), 'shake')}`);
  console.log(`\n# flushed (>0.15):        ${list(all.filter((r) => r.blush > 0.15).sort((a, b) => b.blush - a.blush), 'blush')}`);

  if (!wantActs) return;

  /*
   * The per-act verdict.
   *
   * The specific failure this catches is an act whose gated prop never changes speed, because
   * every emotion in the script happens to sit on the same side of the gate's threshold, which
   * is hard to spot by reading the full table by hand.
   */
  /**
   * Which face quantity opens each gated element, and on which side of what.
   *
   * `dir` matters and getting it wrong makes the verdict lie in both directions: an element
   * whose gate runs the other way (the blanket) is open on the *low* side of its threshold.
   *
   * Left out on purpose: `notes` and `bubbles`. Both are driven by the mouth and neither ever
   * reaches zero from it — `notes` has a floor of 0.55 because music in the room does not stop
   * when you close your mouth. Listing them here reported `music_break` as broken for having
   * a stream that never stops, which is the behaviour.
   */
  const GATED = {
    thoughts: ['lookUp', 0.16, 'above'], idea: ['lookUp', 0.16, 'above'],
    tear: ['closed', 0.28, 'above'], sobbing: ['closed', 0.28, 'above'],
    dream: ['closed', 0.55, 'above'],
    // the blanket runs the other way: it settles as the eyes close
    blanket: ['closed', 0.4, 'below'],
    // 10, not 4: `gateMouth` is (open−4)/13, so a resting mouth at 7 gives 0.23 and a
    // humming one 0.10 — technically non-zero and visually nothing
    song: ['mouthMax', 10, 'above'],
    question: ['lookX', 0.3, 'above'],
    thermometer: ['blush', 0.15, 'above'], fever: ['heat', 0.15, 'above'],
    // hangs off `GATES.mouth`, the same named gate `song` uses
    party_horn: ['mouthMax', 10, 'above'],
  };

  /*
   * What this table does not cover, said out loud.
   *
   * The rows above are hand-written because a gate is an `Expr` and reducing one to a
   * (field, threshold, direction) triple is a judgement, not a transform. That is defensible;
   * *silence* about the ones nobody judged is not. Fourteen elements arrived in one pass and
   * the verdict loop skipped every act that used them without a word — an act with a prop
   * that never moves and an act whose prop this file cannot measure printed the same thing:
   * nothing.
   *
   * So the gated set is read from the layer itself and the difference is reported. An element
   * listed here is either genuinely floored (its gate never reaches zero, like `notes` and
   * `bubbles` — see the note above) or waiting for somebody to measure it.
   */
  const gated = new Set(Object.keys(overlayModel.GATE ?? {}));
  const usedByActs = new Set(
    choreo.CHOREO_IDS.flatMap((id) => choreo.CHOREO[id].steps.flatMap((st) => st.overlays ?? [])),
  );
  const uncovered = [...gated].filter((id) => usedByActs.has(id) && !GATED[id]).sort();
  if (uncovered.length) {
    console.log(
      `
# NOT MEASURED — ${uncovered.length} gated element(s) an act uses that this table `
        + `has no row for. Their acts get no verdict below:
  ${uncovered.join(' ')}`,
    );
  }

  console.log('\n\n# per-act gate verdict — does the script actually move each gated prop?');
  let bad = 0;
  for (const id of choreo.CHOREO_IDS) {
    const def = choreo.CHOREO[id];
    const props = new Set();
    for (const s of def.steps) for (const o of s.overlays ?? []) if (GATED[o]) props.add(o);
    if (!props.size) continue;
    for (const prop of props) {
      const [field, thr, dir] = GATED[prop];
      const vals = def.steps
        .map((s) => (s.emotion ? rows.get(s.emotion) : null))
        .filter(Boolean)
        .map((r) => (field === 'lookX' ? Math.abs(r[field]) : r[field]));
      if (!vals.length) continue;
      const isOpen = (v) => (dir === 'above' ? v > thr : v < thr);
      const open = vals.filter(isOpen);
      const shut = vals.filter((v) => !isOpen(v));
      const ok = open.length > 0 && shut.length > 0;
      if (!ok) bad++;
      console.log(
        `${ok ? 'ok  ' : 'FLAT'} ${id.padEnd(14)} ${prop.padEnd(12)} ${field} ${dir} ${thr} ` +
          `[${vals.map((v) => v.toFixed(2)).join(' ')}]  ${open.length} open / ${shut.length} shut`,
      );
    }
  }
  console.log(`\n${bad} act/prop pairs never change state — those props run at one speed all the way through.`);
}

await main();
