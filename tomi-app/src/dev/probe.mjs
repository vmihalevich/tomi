/**
 * The interaction probe, run headlessly: `node src/dev/probe.mjs`.
 *
 * The same claims as `?ovlprobe` and the same specifications (`dev/overlay-probes.ts`),
 * against the same modules — but stepping `stepFace` and `stepOverlays` by hand at a fixed
 * 60 Hz instead of waiting on the browser's animation loop.
 *
 * ## Why it had to exist
 *
 * `?ovlprobe` is the honest check: it drives the real app through `claimOverlays`, the arbiter
 * the model uses. It is also, in this working environment, unable to produce a number. The
 * springs and the overlay clocks advance inside `requestAnimationFrame`; Chrome suspends rAF
 * in a background tab; and with five agents sharing one browser the tab is in the background
 * most of the time. A run behind another tab does not fail loudly — it reports every phase as
 * 0.000 and every gate at its resting value, which reads as sixteen broken interactions
 * instead of as a stopped clock. That is worse than no check at all, and it is exactly the
 * trap the previous pass at the emotion table fell into.
 *
 * Headless, every reading is deterministic: the same composition measured twice gives the
 * same number, there is no blink landing where it should not, and the whole suite takes about
 * three seconds. So this is what to run after touching a gate or a bias, and `?ovlprobe` is
 * what to open when you want to *watch* one of them happen.
 *
 * ## The gate trace
 *
 * `--trace <id>` prints the full phase series for one element across the open/shut/open
 * sequence, which is the only actual evidence that the layer's central claim is true: a shut
 * gate freezes the phase where it is, and the animation carries on from the same place rather
 * than restarting. A pen that restarted looks almost identical in motion, and "almost
 * identical in motion" is what nobody notices.
 */
import { createServer } from 'vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** Same minimal DOM surface as gate-table.mjs; see the note there about not sharing it. */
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

const DT = 1 / 60;
/**
 * Frames of settling before a composition is measured.
 *
 * 96 frames is 1.6 s, comfortably past the slowest fade in the catalogue (`gloom` at 1.1 s)
 * and past every face spring. Every reading here is a comparison between two compositions
 * measured the same way, so any shortfall would cancel — but there is no reason to accept one
 * when frames are free.
 */
// 4 s at 60 Hz. 96 frames (1.6 s) was measured to be short: half the catalogue is still
// predecessor-dependent below 4 s — see the note on SETTLE_FRAMES in gate-table.mjs.
const SETTLE = 240;
/** frames a shut gate is watched for, twice, to prove the clock is stopped and not just slow */
const HOLD = 60;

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
  const ovlState = await server.ssrLoadModule('/src/face/overlay-state.ts');
  const overlays = await server.ssrLoadModule('/src/face/overlays.ts');
  const specs = await server.ssrLoadModule('/src/dev/overlay-probes.ts');

  let now = 0;
  const step = (frames) => {
    for (let i = 0; i < frames; i++) {
      now += DT * 1000;
      state.stepFace(DT, now);
      ovlState.stepOverlays(DT, now);
    }
  };

  /**
   * Set a composition.
   *
   * `setOverlays` rather than `claimOverlays`: headless there is no `tickBehaviour` running,
   * so nothing can contend for the channel and the arbiter has nothing to arbitrate. The
   * browser probe deliberately goes the long way round because *there* the drift can steal
   * the face mid-sample — which it did, until a `claimFace` was added in front of it.
   */
  const put = (ids, face) => {
    const list = ids.split('+').map((s) => s.trim()).filter((s) => overlays.isOverlayId(s));
    state.setEmotion(face, 0);
    ovlState.setOverlays(list);
    return list;
  };

  const bias = (field) => +ovlState.overlayBias()[field].toFixed(3);
  const gate = (id) => +ovlState.overlayInst(id).gate.toFixed(3);
  const phase = (id) => +ovlState.overlayInst(id).phase.toFixed(3);

  const traceWanted = (() => {
    const i = process.argv.indexOf('--trace');
    return i >= 0 ? process.argv[i + 1] : null;
  })();

  /*
   * `--act <id>` plays one act and prints its props' clocks beat by beat.
   *
   * The element probes above prove that *an overlay* freezes and resumes. This proves that an
   * *act* makes it happen — that the sequence of faces somebody wrote really does open and
   * shut the gate, and that the phase comes back from where it stopped rather than from zero.
   * Those are two different claims and the second is the one the acts are for; `?emocycle&
   * choreo=<id>` shows it on screen, and this is the same thing as a number you can paste
   * into a report.
   *
   * The synthetic clock starts at the real one, because `playChoreo` reads `performance.now()`
   * for its own step deadlines and `tickChoreo` is handed our clock. Start at zero and the act
   * sits on its first step until the two meet, which is a while.
   */
  const actWanted = (() => {
    const i = process.argv.indexOf('--act');
    return i >= 0 ? process.argv[i + 1] : null;
  })();
  if (actWanted) {
    const choreoMod = await server.ssrLoadModule('/src/behaviour/choreo.ts');
    const chor = await server.ssrLoadModule('/src/face/choreography.ts');
    const prio = await server.ssrLoadModule('/src/behaviour/priority.ts');
    const auto = await server.ssrLoadModule('/src/behaviour/autonomous.ts');
    auto.setAutonomous(false);
    if (!chor.isChoreoId(actWanted)) {
      console.error(`no act ${actWanted}`);
      await server.close();
      return;
    }
    now = performance.now();
    choreoMod.playChoreo(actWanted, { priority: prio.PRIORITY.ai });
    const total = chor.choreoTotal(actWanted);
    const props = [
      ...new Set(chor.CHOREO[actWanted].steps.flatMap((s) => s.overlays ?? [])),
    ].filter((id) => overlays.OVERLAYS[id]?.gate);
    console.log(`act ${actWanted} — ${(total / 1000).toFixed(1)}s over ${chor.choreoLaps(actWanted)} lap(s)`);
    console.log(`gated props: ${props.length ? props.join(', ') : '(none)'}\n`);
    console.log(`   t      emotion         ${props.map((p) => `${p} gate/phase`).join('   ')}`);
    let last = '';
    const t0 = now;
    for (let i = 0; i < Math.ceil((total + 800) / (DT * 1000)); i++) {
      now += DT * 1000;
      choreoMod.tickChoreo(now);
      state.stepFace(DT, now);
      ovlState.stepOverlays(DT, now);
      // one line per 250 ms, and one extra the frame the emotion changes — the step boundary
      // is the interesting moment and it does not land on a round number
      const face = state.getEmotion();
      const tick = i % 15 === 0;
      if (tick || face !== last) {
        console.log(
          `${((now - t0) / 1000).toFixed(2).padStart(6)}  ${face.padEnd(15)} ` +
            props.map((p) => `${gate(p).toFixed(2)}/${phase(p).toFixed(2)}`).join('        ') +
            (face !== last ? '   <- step' : ''),
        );
        last = face;
      }
    }
    await server.close();
    return;
  }

  let pass = 0;
  let fail = 0;
  const out = [];
  const verdict = (ok) => {
    if (ok) pass++;
    else fail++;
    return ok ? 'PASS' : 'FAIL';
  };

  for (const p of specs.PROBES) {
    if (p.kind === 'pair') {
      const [aIds, aFace] = p.a;
      put(aIds, aFace);
      step(SETTLE);
      const x = bias(p.field);
      put('', 'NEUTRAL');
      step(SETTLE);
      const [bIds, bFace] = p.b;
      put(bIds, bFace);
      step(SETTLE);
      const y = bias(p.field);
      out.push(
        `[${verdict(p.want(x, y))}] ${p.label}`,
        `        ${aIds} @${aFace}  ${p.field} ${x}   ->   ${bIds} @${bFace}  ${p.field} ${y}`,
        `        ${p.says}`,
        '',
      );
    } else if (p.kind === 'scale') {
      put(p.ids, p.a);
      step(SETTLE);
      const x = gate(p.watch);
      put(p.ids, p.b);
      step(SETTLE);
      const y = gate(p.watch);
      out.push(
        `[${verdict(p.want(x, y))}] ${p.label}`,
        `        ${p.ids} @${p.a}  gate ${x}   ->   @${p.b}  gate ${y}`,
        `        ${p.says}`,
        '',
      );
    } else if (p.kind === 'ratio') {
      put(p.a, p.on);
      step(SETTLE);
      const x = gate(p.watch);
      put('', 'NEUTRAL');
      step(SETTLE);
      put(p.b, p.on);
      step(SETTLE);
      const y = gate(p.watch);
      out.push(
        `[${verdict(p.want(x, y))}] ${p.label}`,
        `        ${p.a} @${p.on}  gate(${p.watch}) ${x}   ->   ${p.b}  gate(${p.watch}) ${y}`,
        `        ${p.says}`,
        '',
      );
    } else {
      // open the gate, let it run, shut it, prove the clock stopped, open it again
      put('', 'NEUTRAL');
      step(SETTLE);
      put(p.ids, p.open);
      step(SETTLE);
      const g1 = gate(p.watch);
      const p1 = phase(p.watch);

      const trace = traceWanted === p.watch ? [] : null;
      const sampleTrace = (label) => {
        if (trace) trace.push(`  ${label.padEnd(22)} t=${(now / 1000).toFixed(2)}s  gate ${gate(p.watch).toFixed(3)}  phase ${phase(p.watch).toFixed(3)}`);
      };
      sampleTrace(`${p.open} (running)`);

      state.setEmotion(p.shut, 0);
      step(HOLD);
      const g2 = gate(p.watch);
      const p2 = phase(p.watch);
      sampleTrace(`${p.shut} (+1.0s)`);
      step(HOLD);
      const p3 = phase(p.watch);
      sampleTrace(`${p.shut} (+2.0s)`);
      step(HOLD);
      const p3b = phase(p.watch);
      sampleTrace(`${p.shut} (+3.0s)`);

      state.setEmotion(p.open, 0);
      step(HOLD);
      const p4 = phase(p.watch);
      sampleTrace(`${p.open} (+1.0s)`);
      step(HOLD);
      const p5 = phase(p.watch);
      sampleTrace(`${p.open} (+2.0s)`);

      // frozen across two whole seconds, then moved on from where it froze, never restarted
      const froze = Math.abs(p3 - p2) < 0.02 && Math.abs(p3b - p2) < 0.02 && g2 < 0.02;
      const resumed = p4 > p3b + 0.05 && p5 > p4 && p4 > p1;
      out.push(
        `[${verdict(froze && resumed)}] ${p.label}  (${p.ids})`,
        `        ${p.open} gate ${g1} phase ${p1}  ->  ${p.shut} gate ${g2} phase ${p2}/${p3}/${p3b}` +
          `  ->  ${p.open} phase ${p4}/${p5}`,
        `        froze: ${froze}   resumed from where it froze: ${resumed}`,
        `        ${p.says}`,
        '',
      );
      if (trace) out.push(`        trace of ${p.watch}:`, ...trace, '');
    }
  }

  await server.close();

  console.log('overlay interaction probe — headless, deterministic, 60 Hz\n');
  console.log(out.join('\n'));
  console.log(`${pass} pass, ${fail} fail`);
  if (fail) process.exitCode = 1;
}

await main();
