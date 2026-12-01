/**
 * The speaking mouth, measured headlessly: `node src/dev/speech-probe.mjs`.
 *
 * ## Why this had to exist before anything was looked at
 *
 * `?speech` is the honest check for the *moods* — eight mouths are judged by eye and no
 * number will settle whether one of them reads as a smirk. It cannot settle any of the rest.
 * The fastest setting completes a full open-and-shut in 125 ms, which is seven frames, and a
 * browser cannot be relied on to deliver seven consecutive frames in this working
 * environment: three agents share one Chrome, a background tab is not served
 * `requestAnimationFrame` at all, and a measurement run behind another window does not fail
 * loudly — it records the **resting** mouth for every combination and looks exactly like a
 * finished report. T3 hit that trap on the overlay gate table (128 rows, all of them the
 * same three numbers, filed under 128 names), and the answer there is the answer here: step
 * the real module at a fixed 60 Hz with no browser in the picture.
 *
 * Every number below therefore comes out of `face/speech.ts` itself through `speechAt`, the
 * same arithmetic `speechMouth` runs in the draw path — the clock is the only thing replaced.
 * Deterministic, repeatable, about a second.
 *
 * ## What it asserts, and why each one is here
 *
 *  1. **10 ms does something.** The smallest duration the owner asked for. A fixed release
 *     ramp would have eaten it whole, which is why the ramp is 30 % of the duration.
 *  2. **999999 ms neither drifts nor accumulates.** Sixteen minutes forty seconds of
 *     continuous speech. The deadline is `start + ms` computed once, so this checks that the
 *     *schedule* walking eight thousand syllables never leaves its segment or runs past the
 *     end.
 *  3. **The five speeds differ in shape, not only in rate.** Measured as the length of the
 *     path the normalised mouth shape travels within one syllable — a one-state syllable
 *     travels nothing, a four-state one travels three legs. Scaling a clock cannot change
 *     this number, so it is the one measurement that can tell a caricature from a slowed-down
 *     video.
 *  4. **Every one of the eight moods changes the mouth**, and no two of them agree.
 *  5. **The release ramps.** No frame-to-frame step in the fade bigger than a fraction of the
 *     peak, monotone to zero.
 *  6. **The mouth returns exactly to the emotion's own parameters** — to the bit, not to a
 *     tolerance, because the modulation is never stored and the engine stops writing.
 *  7. **Nothing ever leaves the documented range**, across all forty combinations over four
 *     different carriers including the caricature yawn.
 *  8. **Sleep kills it inside one frame**, and it is refused outright while asleep.
 *  9. **A silent engine writes nothing at all** — the `?emocycle` regression, in one line.
 * 10. **Two identical calls are the same mouth**, which is what makes 1–9 repeatable.
 * 11. **No rendition paints under the house stroke** — the mouth under `MOUTH_STYLE.line`, an
 *     eye, the symbol standing in for one or a brow under `EYE_LINE` — measured on what the real
 *     eye and mouth renderers paint, settled and unblinking, so "thick eyes, thin mouth" cannot
 *     come back through a catalogue value or a renderer change. The eye is held to the same
 *     floor at t = 0.25, 0.5 and 0.75 between every pair of a spread of emotions, where a
 *     linear blend of two arches thins the stroke if nothing stops it, and while an arch blends
 *     in its crown is held to the rest of it (`CROWN_PINCH`), so the blend cannot notch it.
 *     `blend-scan.mjs` walks every variant the same way.
 *
 * Usage:
 *   node src/dev/speech-probe.mjs             every check, both tables, a verdict, exit code
 *   node src/dev/speech-probe.mjs --trace vslow:laughing   one combination, frame by frame
 */
import { createServer } from 'vite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recorder, thinnest, crownPinch, CROWN_PINCH, archBlending } from './stroke-gauge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** Same minimal DOM surface as gate-table.mjs and probe.mjs; see the note there. */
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
  globalThis.location = { hostname: 'localhost', search: '', pathname: '/', href: 'http://localhost/' };
  globalThis.window.location = globalThis.location;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
}

const DT = 1000 / 60;
/** the seed every measurement pins, so two runs of this file agree */
const SEED = 0x5eed;

// ---- assertions ----------------------------------------------------------------------

let pass = 0;
const fails = [];
function ok(cond, what, detail = '') {
  if (cond) {
    pass++;
    return true;
  }
  fails.push(`${what}${detail ? ` — ${detail}` : ''}`);
  return false;
}
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : String(x));

// ---- house stroke weight -------------------------------------------------------------

/**
 * Every rendition of every emotion, drawn through the real eye and mouth renderers into the
 * recorder, settled and unblinking: the thinnest mouth and the thinnest eye stroke each one
 * paints. Brows are measured apart, as the strokes the same eye adds once they are on, so a
 * brow is never mistaken for the eye's thinnest stroke; blush is off, it is a fill, not a line.
 */
async function houseStrokes(server) {
  const emo = await server.ssrLoadModule('/src/face/emotions.ts');
  const state = await server.ssrLoadModule('/src/face/state.ts');
  const face = await server.ssrLoadModule('/src/face/face.ts');
  const mouthMod = await server.ssrLoadModule('/src/face/mouth.ts');
  const model = await server.ssrLoadModule('/src/face/model.ts');
  const life = await server.ssrLoadModule('/src/face/life.ts');
  const sdf = await server.ssrLoadModule('/src/face/eye-sdf.ts');
  const ovl = await server.ssrLoadModule('/src/face/overlay-state.ts');
  const { S } = await server.ssrLoadModule('/src/settings/store.ts');
  const { app } = await server.ssrLoadModule('/src/app/state.ts');

  S.showBrows = false;
  S.showBlush = false;
  app.idleBlink = false;
  ovl.setOverlays([]);
  const bias = ovl.overlayBias();
  const MOUTH = '#mouth';
  const ACC = '#tongue';

  const rows = [];
  let now = 0;
  for (const name of emo.EMOTION_NAMES) {
    for (let v = 0; v < emo.variantCount(name); v++) {
      state.setEmotion(name, v);
      for (let i = 0; i < 120; i++) {
        now += DT;
        state.stepFace(DT / 1000, now);
      }
      // a blink squashes the eye toward a slit on purpose; wait it out
      for (let i = 0; i < 60 && (life.blinkL() > 0.002 || life.blinkR() > 0.002); i++) {
        now += DT;
        state.stepFace(DT / 1000, now);
      }

      const m = {};
      for (const k of state.MOUTH_KEYS) m[k] = state.mouth[k].x;
      const mr = recorder();
      mouthMod.drawMouth(mr.ctx, m, now, MOUTH, ACC, 0);
      const mouthW = thinnest(mr.ops.filter((op) => op.kind === 'stroke' || op.style === MOUTH), 0.5);

      let eyeW = Infinity;
      let browW = Infinity;
      for (const side of ['L', 'R']) {
        const er = recorder();
        face.drawEye(er.ctx, side, now, bias);
        // a symbol fading in or out across its spring is not the eye at rest
        eyeW = Math.min(eyeW, thinnest(er.ops.filter((op) => op.alpha >= 0.5), 0.6));
        // the brow is whatever the same eye paints on top once brows are allowed
        S.showBrows = true;
        const br = recorder();
        face.drawEye(br.ctx, side, now, bias);
        S.showBrows = false;
        for (const op of br.ops.slice(er.ops.length)) {
          if (op.kind === 'stroke' && op.alpha >= 0.5) browW = Math.min(browW, op.width);
        }
      }
      rows.push({ id: `${name}-v${v}`, mouthW, eyeW, browW, blinking: life.blinkL() > 0.002 || life.blinkR() > 0.002 });
    }
  }

  // Mid-blend: every pair of a spread of emotions, part way across. The springs carry every
  // key at its own pace, so a straight lerp is not a frame the face shows, but it covers the
  // in-between params a transition passes near. Seeded, because settling draws on Math.random.
  const BLEND = ['NEUTRAL', 'HAPPY', 'LAUGHING', 'GIGGLING', 'COZY', 'SERENE', 'SLEEPY', 'SLEEPING',
    'SNOOZY', 'SICK', 'STRETCHING', 'YAWNING', 'MORTIFIED', 'BUFFERING', 'MINDBLOWN', 'ANGRY',
    'FURIOUS', 'CRYING', 'SAD', 'SURPRISED', 'KISSING', 'EXCITED', 'SMILE', 'SINGING', 'GLOATING',
    'NODDING'].filter((n) => emo.EMOTION_NAMES.includes(n));
  const random = Math.random;
  let seed = 7;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const poses = BLEND.map((name) => {
    state.setEmotion(name, 0);
    for (let i = 0; i < 120; i++) {
      now += DT;
      state.stepFace(DT / 1000, now);
    }
    const p = {};
    for (const s of ['L', 'R']) {
      p[s] = {};
      for (const k of state.FACE_KEYS) p[s][k] = state.sides[s][k].x;
    }
    return { name, p };
  });
  const blends = [];
  for (let i = 0; i < poses.length; i++) {
    for (let j = i + 1; j < poses.length; j++) {
      for (const t of [0.25, 0.5, 0.75]) {
        let w = Infinity;
        let pinch = Infinity;
        for (const s of ['L', 'R']) {
          const a = poses[i].p[s];
          const b = poses[j].p[s];
          for (const k of state.FACE_KEYS) state.sides[s][k].x = a[k] + (b[k] - a[k]) * t;
          const r = recorder();
          face.drawEye(r.ctx, s, now, bias);
          const ops = r.ops.filter((op) => op.alpha >= 0.5);
          w = Math.min(w, thinnest(ops, 0.6));
          if (archBlending(sdf.EYE)) pinch = Math.min(pinch, crownPinch(ops)?.ratio ?? Infinity);
        }
        blends.push({ id: `${poses[i].name}>${poses[j].name}@${t}`, w, pinch });
      }
    }
  }
  Math.random = random;

  const eyeMin = model.EYE_LINE;
  const line = model.MOUTH_STYLE.line;
  ok(rows.length > 200, 'the stroke walk saw the whole catalogue', `${rows.length} renditions`);
  // the two floors are one hand's: a mouth line under the eye's thinnest stroke is the
  // "thick eyes, thin mouth" face
  ok(line >= eyeMin, 'MOUTH_STYLE.line is not under EYE_LINE', `${line} < ${eyeMin}`);
  for (const r of rows) {
    ok(!r.blinking, `${r.id} measured with the eyes open`);
    ok(r.mouthW >= line - 0.05, `${r.id} paints its mouth at the house weight`,
      `${f2(r.mouthW)} px < MOUTH_STYLE.line ${line}`);
    ok(r.eyeW >= eyeMin - 0.25, `${r.id} paints its eyes at the house weight`,
      `${f2(r.eyeW)} px < EYE_LINE ${eyeMin}`);
    ok(r.browW >= eyeMin - 0.05, `${r.id} paints its brows at the house weight`,
      `${f2(r.browW)} px < EYE_LINE ${eyeMin}`);
  }
  ok(model.BROW.w >= eyeMin, 'BROW.w is not under EYE_LINE', `${model.BROW.w} < ${eyeMin}`);
  ok(rows.some((r) => r.browW < Infinity), 'the brow walk saw a brow');
  ok(blends.length > 900, 'the blend walk saw every pair', `${blends.length} samples`);
  for (const b of blends) {
    ok(b.w >= eyeMin - 0.25, `${b.id} holds the eye at the house weight`, `${f2(b.w)} px < EYE_LINE ${eyeMin}`);
    ok(b.pinch >= CROWN_PINCH, `${b.id} keeps the crown as thick as the arch`,
      `crown/median ${f2(b.pinch)} < ${CROWN_PINCH}`);
  }
  ok(blends.some((b) => b.pinch < Infinity), 'the blend walk saw an arch blending in');
  return { rows, blends, line, eyeMin };
}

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

  const sp = await server.ssrLoadModule('/src/face/speech.ts');
  const shape = await server.ssrLoadModule('/src/face/speech-shape.ts');
  const params = await server.ssrLoadModule('/src/face/params.ts');
  const state = await server.ssrLoadModule('/src/face/state.ts');
  const chan = await server.ssrLoadModule('/src/behaviour/speech-channel.ts');

  const { SPEECH_SPEEDS, SPEECH_MOODS, SPEEDS, LIMITS, SPEECH_KEYS } = shape;
  const KEYS = state.MOUTH_KEYS;
  /** the keys speech must never write */
  const UNTOUCHED = KEYS.filter((k) => !SPEECH_KEYS.includes(k));

  /** the range each key is normalised by, so a distance over the vector means something */
  const SCALE = {
    mOpen: 34, mW: 60, mCorner: 1, mCornerA: 1, mLip: 1.2,
    mTeeth: 1, mTongue: 1, mRound: 1, mTaper: 1,
  };
  for (const k of SPEECH_KEYS) if (!SCALE[k]) throw new Error(`SCALE has no entry for ${k}`);

  /** the carriers every combination is measured over */
  function carrierOf(name) {
    if (name === 'BASE') return { ...params.MOUTH_BASE };
    state.setEmotion(name, 0);
    // settle: 0.9 s is well past the slowest mouth spring
    let now = 0;
    for (let i = 0; i < 54; i++) {
      now += DT;
      state.stepFace(DT / 1000, now);
    }
    const m = {};
    for (const k of KEYS) m[k] = state.mouth[k].x;
    return m;
  }

  /**
   * Step one combination at a fixed 60 Hz and record everything.
   *
   * `speechAt` is fed the pinned time directly, so nothing here depends on the wall clock or
   * on how long the process took.
   */
  function run(ms, speed, mood, carrier, stepMs = DT) {
    // Hard-stop anything still live first. `startSpeech` glides the first 70 ms down from the
    // outgoing claim's amplitude so a replacement does not click, and that glide would leak the
    // *previous* measurement into the start of this one.
    sp.endSpeech(0);
    sp.startSpeech({ ms, speed, mood, at: 0, seed: SEED });
    const frames = [];
    for (let t = 0; t < ms; t += stepMs) {
      const m = { ...carrier };
      sp.speechAt(m, t);
      const tr = sp.speechTrace(t);
      frames.push({
        t, m, amp: tr.amp, strength: tr.strength, syl: tr.syllable,
        pause: tr.pause, seg: tr.segStart, dur: tr.segDur, p: tr.p,
      });
    }
    return frames;
  }

  const dev = (m, carrier, k) => m[k] - carrier[k];
  const devMax = (frames, carrier, k) =>
    frames.reduce((a, f) => Math.max(a, Math.abs(dev(f.m, carrier, k))), 0);

  // =====================================================================================
  // 1. the 10 ms extreme
  // =====================================================================================
  const BASE = carrierOf('BASE');
  {
    // sampled at 1 ms, because the question is whether the *engine* produces a mouth, not
    // whether a 60 Hz grid happens to land inside a 10 ms window
    const fr = run(10, 'normal', 'neutral', BASE, 1);
    const peak = devMax(fr, BASE, 'mOpen');
    ok(peak > 8, '10 ms produces a visible clap', `peak mOpen deviation ${f2(peak)} px`);
    ok(fr.some((x) => x.amp > 0.6), '10 ms reaches most of full amplitude',
      `max amp ${f3(Math.max(...fr.map((x) => x.amp)))}`);
    // one syllable, compressed to fit, so it opens and shuts rather than being cut off
    ok(fr[fr.length - 1].amp < 0.35, '10 ms closes again before it ends',
      `last amp ${f3(fr[fr.length - 1].amp)}`);
    const at60 = run(10, 'normal', 'neutral', BASE, DT);
    ok(at60.length >= 1, '10 ms is at least one frame on a 60 Hz grid', `${at60.length} frame(s)`);
  }

  // =====================================================================================
  // 2. the 999999 ms extreme: no drift, no accumulation, exact end
  // =====================================================================================
  {
    const MS = 999999;
    sp.startSpeech({ ms: MS, speed: 'vfast', mood: 'neutral', at: 0, seed: SEED });
    let worstLeft = 0;
    let worstP = 0;
    let lastSyl = -1;
    let monotone = true;
    // sparse across the whole run (a prime step so samples do not land on a syllable rhythm)
    for (let t = 0; t < MS; t += 997) {
      const m = { ...BASE };
      sp.speechAt(m, t);
      const tr = sp.speechTrace(t);
      worstLeft = Math.max(worstLeft, Math.abs(tr.left - (MS - t)));
      if (tr.p < 0 || tr.p >= 1) worstP = Math.max(worstP, 1);
      if (tr.syllable < lastSyl) monotone = false;
      lastSyl = tr.syllable;
    }
    ok(worstLeft < 1e-6, '999999 ms: the deadline never drifts', `worst error ${worstLeft}`);
    ok(worstP === 0, '999999 ms: the cursor never leaves its segment');
    ok(monotone, '999999 ms: the syllable index only ever grows');
    ok(lastSyl > 6000, '999999 ms: the whole schedule was walked', `${lastSyl} segments at 8 syl/s`);

    // the last segment is compressed so the schedule ends exactly on the deadline
    const m = { ...BASE };
    sp.speechAt(m, MS - 0.5);
    const end = sp.speechTrace(MS - 0.5);
    ok(Math.abs(end.segStart + end.segDur - MS) < 1e-6,
      '999999 ms: the final segment ends exactly on the deadline',
      `${(end.segStart + end.segDur).toFixed(6)}`);

    // and past it, nothing is written at all
    const after = { ...BASE };
    sp.speechAt(after, MS);
    ok(KEYS.every((k) => after[k] === BASE[k]), '999999 ms: past the deadline the mouth is the carrier');
  }

  // =====================================================================================
  // 3. the five speeds differ in SHAPE
  // =====================================================================================
  /**
   * Length of the path the *normalised* shape walks inside one syllable.
   *
   * The deviation from the carrier is divided by the frame's own amplitude, which removes the
   * envelope and leaves only the shape. Summing the steps then measures how far the mouth
   * travelled through shape space — three legs for a four-state syllable, nothing at all for
   * a one-state one. No clock multiplier can change it, which is the point.
   */
  function shapeMetrics(frames, carrier) {
    const peak = Math.max(...frames.map((f) => f.amp));
    // one representative syllable from the middle, clear of the attack and the release
    const mid = frames.filter((f) => !f.pause && f.t > frames[frames.length - 1].t * 0.35
      && f.t < frames[frames.length - 1].t * 0.65);
    const syls = [...new Set(mid.map((f) => f.syl))];
    const target = syls[Math.floor(syls.length / 2)];
    const one = frames.filter((f) => f.syl === target);
    const strong = one.filter((f) => f.amp >= 0.5 * peak);

    let travel = 0;
    let prev = null;
    for (const f of strong) {
      const v = SPEECH_KEYS.map((k) => dev(f.m, carrier, k) / (SCALE[k] * (f.amp || 1)));
      if (prev) travel += v.reduce((a, x, i) => a + Math.abs(x - prev[i]), 0);
      prev = v;
    }

    /*
     * The longest stretch over which the composed mouth does not move at all.
     *
     * Word pauses and syllable boundaries are excluded, and that exclusion is the whole
     * measurement. A pause holds a shut mouth by definition, so counting it made *every* speed
     * report a 200-470 ms hold - which is how the first run of this file reported `vfast` as
     * holding its shape for 150 ms. The criterion is about whether the *peak* is held, and
     * only the plateau envelope does that.
     */
    let hold = 0;
    let runLen = 0;
    for (let i = 1; i < frames.length; i++) {
      if (frames[i].pause || frames[i - 1].pause || frames[i].syl !== frames[i - 1].syl) {
        runLen = 0;
        continue;
      }
      const same = KEYS.every((k) => Math.abs(frames[i].m[k] - frames[i - 1].m[k]) < 1e-9);
      runLen = same ? runLen + 1 : 0;
      hold = Math.max(hold, runLen);
    }

    // where in the syllable the peak sits: an asymmetric envelope opens faster than it shuts
    const oneP = one.length ? one.reduce((a, f) => (f.amp > a.amp ? f : a), one[0]) : null;
    const risePart = oneP && oneP.dur ? (oneP.t - oneP.seg) / oneP.dur : 0;

    const sylCount = new Set(frames.filter((f) => !f.pause).map((f) => f.syl)).size;
    const span = frames[frames.length - 1].t + DT;
    return {
      travel,
      holdMs: hold * DT,
      risePart,
      peak,
      sps: (sylCount * 1000) / span,
      trough: Math.min(...frames.filter((f) => !f.pause).map((f) => f.m.mOpen)),
      openMax: Math.max(...frames.map((f) => f.m.mOpen)),
    };
  }

  const table = {};
  for (const s of SPEECH_SPEEDS) {
    table[s] = shapeMetrics(run(6000, s, 'neutral', BASE), BASE);
  }

  ok(table.vslow.travel > table.slow.travel * 1.25,
    'vslow walks a longer shape path than slow',
    `${f2(table.vslow.travel)} vs ${f2(table.slow.travel)}`);
  ok(table.slow.travel > Math.max(table.normal.travel, table.fast.travel) * 1.25,
    'slow walks a longer shape path than normal/fast',
    `${f2(table.slow.travel)} vs ${f2(table.normal.travel)}/${f2(table.fast.travel)}`);
  ok(table.vfast.travel < Math.min(table.normal.travel, table.fast.travel) * 0.5,
    'vfast walks no shape path worth the name - one clap, one state',
    `${f3(table.vfast.travel)} against ${f3(table.normal.travel)}/${f3(table.fast.travel)};`
    + ' the residue is the trough dipping below the carrier, which is not a shape change');
  ok(table.vslow.holdMs >= 300,
    'vslow holds its peak shape for at least 300 ms per syllable',
    `${f2(table.vslow.holdMs)} ms`);
  for (const s of ['slow', 'normal', 'fast', 'vfast']) {
    ok(table[s].holdMs <= 34, `${s} holds no shape`, `${f2(table[s].holdMs)} ms`);
  }
  ok(table.fast.risePart < 0.45 && table.fast.risePart > 0.15,
    'fast opens faster than it shuts (asymmetric envelope)',
    `peak at ${f2(table.fast.risePart * 100)} % of the syllable`);
  ok(Math.abs(table.slow.risePart - 0.5) < 0.12,
    'slow is symmetric', `peak at ${f2(table.slow.risePart * 100)} %`);
  ok(table.vslow.peak > 1.1, 'vslow overshoots on arrival', `peak amp ${f3(table.vslow.peak)}`);
  ok(table.vfast.peak < 0.82, 'vfast never reaches full amplitude', `peak amp ${f3(table.vfast.peak)}`);
  ok(table.fast.peak < 0.86, 'fast does not open all the way either', `peak amp ${f3(table.fast.peak)}`);
  /*
   * The one rendering threshold that matters. `face/mouth.ts` draws a stroked line rather than
   * an opening below mOpen 18, so a speed whose peak never crosses it is not a talking mouth at
   * all - it is a thick line pulsing in width. The first version of the viseme table failed
   * exactly here, on `fast` (17.4) and `vfast` (15.9), and nothing on screen would have said why.
   */
  for (const s of SPEECH_SPEEDS) {
    ok(table[s].openMax >= 19, `${s} actually opens the mouth on a resting face`,
      `peak mOpen ${f2(table[s].openMax)} against an 18 px line/opening threshold`);
    ok(table[s].trough < 8, `${s} closes it again`, `trough ${f2(table[s].trough)}`);
  }
  for (const s of SPEECH_SPEEDS) {
    const want = SPEEDS[s].sps;
    ok(Math.abs(table[s].sps - want) / want < 0.35,
      `${s} runs at about ${want} syllables a second`, `measured ${f2(table[s].sps)}`);
  }

  // =====================================================================================
  // 4. every mood changes the mouth, and no two agree
  // =====================================================================================
  {
    const sig = {};
    for (const mood of SPEECH_MOODS) {
      const fr = run(6000, 'normal', mood, BASE);
      const v = SPEECH_KEYS.map((k) => {
        let s = 0;
        for (const f of fr) s += dev(f.m, BASE, k) / SCALE[k];
        return s / fr.length;
      });
      sig[mood] = v;
    }
    for (const mood of SPEECH_MOODS) {
      if (mood === 'neutral') continue;
      const d = Math.max(...sig[mood].map((x, i) => Math.abs(x - sig.neutral[i])));
      ok(d > 0.02, `mood ${mood} differs from neutral`, `max normalised deviation ${f3(d)}`);
    }
    let worst = [1e9, '', ''];
    for (let i = 0; i < SPEECH_MOODS.length; i++) {
      for (let j = i + 1; j < SPEECH_MOODS.length; j++) {
        const a = sig[SPEECH_MOODS[i]];
        const b = sig[SPEECH_MOODS[j]];
        const d = Math.max(...a.map((x, k) => Math.abs(x - b[k])));
        if (d < worst[0]) worst = [d, SPEECH_MOODS[i], SPEECH_MOODS[j]];
      }
    }
    ok(worst[0] > 0.015, 'no two moods produce the same mouth',
      `closest pair ${worst[1]}/${worst[2]} at ${f3(worst[0])}`);
  }

  // =====================================================================================
  // 5. the release is a ramp, and 6. the mouth comes back exactly
  // =====================================================================================
  {
    const MS = 2000;
    const fr = run(MS, 'normal', 'happy', BASE);
    const fade = Math.min(180, MS * 0.3);
    const tail = fr.filter((f) => f.t > MS - fade);
    ok(tail.length >= 8, 'the release ramp is several frames long', `${tail.length} frames`);
    let mono = true;
    for (let i = 1; i < tail.length; i++) {
      if (tail[i].strength > tail[i - 1].strength + 1e-9) mono = false;
    }
    ok(mono, 'the release strength only decreases');
    ok(tail[tail.length - 1].strength < 0.12,
      'the release reaches ~0 before the deadline', `${f3(tail[tail.length - 1].strength)}`);
    const peak = Math.max(...fr.map((f) => Math.abs(dev(f.m, BASE, 'mOpen'))));
    let biggestStep = 0;
    for (let i = 1; i < tail.length; i++) {
      const d = dev(tail[i].m, BASE, 'mOpen') - dev(tail[i - 1].m, BASE, 'mOpen');
      biggestStep = Math.max(biggestStep, Math.abs(d));
    }
    ok(biggestStep < peak * 0.5, 'the release does not snap',
      `biggest step ${f2(biggestStep)} px against a peak of ${f2(peak)}`);

    // 6: the frame after the deadline
    const after = { ...BASE };
    sp.speechAt(after, MS);
    let worst = 0;
    for (const k of KEYS) worst = Math.max(worst, Math.abs(after[k] - BASE[k]));
    ok(worst === 0, 'after the ramp the mouth is the carrier, to the bit', `worst |diff| ${worst}`);

    // and the four keys the emotion owns are never written, at any point in the run
    let touched = '';
    for (const f of fr) for (const k of UNTOUCHED) if (f.m[k] !== BASE[k]) touched = k;
    ok(!touched, `speech never writes ${UNTOUCHED.join('/')}`, touched && `wrote ${touched}`);
  }

  // =====================================================================================
  // 7. nothing leaves its range, over all 40 combinations and four carriers
  // =====================================================================================
  {
    const carriers = ['BASE', 'ANGRY', 'YAWNING', 'GASP'].map((n) => [n, carrierOf(n)]);
    const bad = [];
    let apertureBad = 0;
    let widest = 0;
    let openest = 0;
    for (const [cname, carrier] of carriers) {
      for (const s of SPEECH_SPEEDS) {
        for (const mood of SPEECH_MOODS) {
          // 40 Hz sampling here: this is a range sweep over 160 runs, not an envelope
          const fr = run(2600, s, mood, carrier, 25);
          for (const f of fr) {
            for (const k of SPEECH_KEYS) {
              const [lo, hi] = LIMITS[k];
              const l = Math.min(lo, carrier[k]);
              const h = Math.max(hi, carrier[k]);
              if (f.m[k] < l - 1e-9 || f.m[k] > h + 1e-9) {
                bad.push(`${cname}/${s}/${mood} ${k}=${f2(f.m[k])} outside [${f2(l)},${f2(h)}]`);
              }
            }
            widest = Math.max(widest, f.m.mW);
            openest = Math.max(openest, f.m.mOpen);
            /*
             * `face/mouth.ts` takes its *open* branch when mTeeth, mTongue or mRound pass
             * 0.15. A mood holding teeth through the trough of a syllable would therefore
             * render a nearly shut mouth as a hole — which is why teeth and tongue are gated
             * on the opening this frame composed.
             */
            const shut = f.m.mOpen < 18 && !(f.m.mW < 26 && f.m.mOpen >= 12);
            if (shut && carrier.mTeeth <= 0.15 && f.m.mTeeth > 0.15) apertureBad++;
            if (shut && carrier.mTongue <= 0.15 && f.m.mTongue > 0.15) apertureBad++;
          }
        }
      }
    }
    ok(bad.length === 0, 'all 40 combinations stay inside the documented ranges',
      bad.length
        ? `${bad.length} violations, first: ${bad[0]}`
        : `4 carriers × 40, widest mW ${f2(widest)}, widest mOpen ${f2(openest)}`);
    ok(apertureBad === 0,
      'teeth and a tongue never appear on a mouth too shut to hold them',
      apertureBad ? `${apertureBad} frames` : '');
  }

  // =====================================================================================
  // 8. sleep, and 9. silence
  // =====================================================================================
  {
    state.setEmotion('NEUTRAL', 0);
    const got = chan.speakMouth({ ms: 4000, speed: 'normal', mood: 'neutral' });
    ok(got === 4000, 'speakMouth grants what it was asked for', `${got}`);
    ok(state.getEmotion() === 'NEUTRAL', 'speakMouth claims no emotion', state.getEmotion());
    chan.tickSpeech(performance.now());
    ok(chan.mouthSpeaking(), 'a tick while awake leaves the mouth alone');

    state.setEmotion('SLEEPING', 0);
    chan.tickSpeech(performance.now());
    ok(!chan.mouthSpeaking(), 'SLEEPING kills the speech inside one tick');
    ok(chan.speakMouth({ ms: 4000 }) === 0, 'a sleeping face refuses to speak');
    state.setEmotion('SNOOZY', 0);
    ok(chan.speakMouth({ ms: 4000 }) === 0, 'SNOOZY refuses too — the asymmetry that bit noteActivity');

    state.setEmotion('NEUTRAL', 0);
    chan.stopMouth();
    const silent = { ...BASE };
    sp.speechMouth(silent, performance.now());
    ok(KEYS.every((k) => silent[k] === BASE[k]),
      'a silent engine writes nothing — the ?emocycle regression');

    // clamping, at both ends of the owner's range
    ok(chan.speakMouth({ ms: 1 }) === 10, 'ms below 10 clamps to 10');
    chan.stopMouth();
    ok(chan.speakMouth({ ms: 5_000_000 }) === 999999, 'ms above 999999 clamps to 999999');
    chan.stopMouth();

    // single slot, ranked inside itself
    chan.stopMouth();
    chan.speakMouth({ ms: 4000, priority: 80, tag: 'a' });
    ok(chan.speakMouth({ ms: 4000, priority: 20, tag: 'b' }) === 0,
      'a quieter claim is refused while a louder one runs');
    ok(chan.speechOwner() === 'a', 'the louder claim still owns the mouth', chan.speechOwner());
    ok(chan.speakMouth({ ms: 1500, priority: 80, tag: 'c' }) === 1500,
      'an equal claim replaces');
    ok(chan.speechOwner() === 'c', 'and takes ownership', chan.speechOwner());
    chan.stopMouth('nobody');
    ok(chan.speechLeft() > 200, 'a tagged stop for someone else is a no-op',
      `${f2(chan.speechLeft())} ms still to run`);
    chan.stopMouth('c');
    // a stop is a ramp, not a cut: the mouth stays live for the length of the fade, which is
    // the whole point of having a fade
    ok(chan.mouthSpeaking() && chan.speechLeft() <= 90,
      'a tagged stop for the owner starts the release ramp',
      `${f2(chan.speechLeft())} ms left`);
  }

  // =====================================================================================
  // 10. determinism
  // =====================================================================================
  {
    const a = run(3000, 'fast', 'smirk', BASE);
    const b = run(3000, 'fast', 'smirk', BASE);
    let same = a.length === b.length;
    for (let i = 0; same && i < a.length; i++) {
      for (const k of KEYS) if (a[i].m[k] !== b[i].m[k]) same = false;
    }
    ok(same, 'the same call twice is the same mouth frame for frame');

    const c = run(3000, 'fast', 'smirk', BASE);
    sp.startSpeech({ ms: 3000, speed: 'fast', mood: 'smirk', at: 0, seed: SEED + 1 });
    const d = [];
    for (let t = 0; t < 3000; t += DT) {
      const m = { ...BASE };
      sp.speechAt(m, t);
      d.push(m.mOpen);
    }
    ok(d.some((x, i) => Math.abs(x - c[i].m.mOpen) > 1e-9),
      'a different seed is a different mouth — the prosody is not a constant');
    chan.stopMouth();
  }

  const strokes = await houseStrokes(server);

  await server.close();

  // ---- report -------------------------------------------------------------------------
  const args = process.argv.slice(2);
  const traceArg = (args.find((a) => a.startsWith('--trace')) ?? '').split('=')[1]
    ?? (args[args.indexOf('--trace') + 1] || '');

  console.log('\nspeed   syl/s  states  envelope   travel  hold(ms)  peak   rise%  mOpen min..max');
  for (const s of SPEECH_SPEEDS) {
    const t = table[s];
    const d = SPEEDS[s];
    console.log([
      s.padEnd(7),
      f2(t.sps).padStart(5),
      String(d.paths[0].length).padStart(6),
      d.env.padStart(9),
      f2(t.travel).padStart(7),
      f2(t.holdMs).padStart(8),
      f3(t.peak).padStart(6),
      f2(t.risePart * 100).padStart(6),
      `  ${f2(t.trough)}..${f2(t.openMax)}`,
    ].join('  '));
  }

  /*
   * The mood table, printed because the eight moods are the half of this feature that has to
   * be judged by eye and the eye needs somewhere to start. Every column is the *deviation from
   * the carrier*, which is the only honest way to show a bias: the peak opening, the widest the
   * mouth gets, and the mean corner lift, teeth and tongue over a whole run.
   */
  console.log();
console.log('mood      peak mOpen  peak mW  mean corner  peak teeth  peak tongue  peak lip');
  for (const mood of SPEECH_MOODS) {
    const fr = run(6000, 'normal', mood, BASE);
    const mean = (k) => fr.reduce((a, f) => a + dev(f.m, BASE, k), 0) / fr.length;
    const peak = (k) => fr.reduce(
      (a, f) => (Math.abs(dev(f.m, BASE, k)) > Math.abs(a) ? dev(f.m, BASE, k) : a), 0,
    );
    console.log([
      mood.padEnd(9),
      f2(BASE.mOpen + peak('mOpen')).padStart(10),
      f2(BASE.mW + peak('mW')).padStart(8),
      f3(mean('mCorner')).padStart(12),
      f3(peak('mTeeth')).padStart(11),
      f3(peak('mTongue')).padStart(12),
      f3(peak('mLip')).padStart(9),
    ].join('  '));
  }

  {
    const { rows, blends, line, eyeMin } = strokes;
    const thin = (list, k) => [...list].sort((a, b) => a[k] - b[k]).slice(0, 6)
      .map((r) => `${r.id} ${f2(r[k])}`).join(', ');
    console.log(`\nhouse strokes over ${rows.length} renditions, thinnest first`);
    console.log(`  mouth (floor ${line}): ${thin(rows, 'mouthW')}`);
    console.log(`  eyes  (floor ${eyeMin}): ${thin(rows, 'eyeW')}`);
    console.log(`  brows (floor ${eyeMin}): ${thin(rows, 'browW')}`);
    console.log(`  eyes mid-blend, ${blends.length} samples: ${thin(blends, 'w')}`);
    console.log(`  crown/median while an arch blends in (floor ${CROWN_PINCH}): ${thin(blends, 'pinch')}`);
  }

  if (traceArg) {
    const [s, mood] = traceArg.split(':');
    if (SPEECH_SPEEDS.includes(s)) {
      console.log(`\ntrace ${s}:${mood || 'neutral'} — t, syl, amp, then the eight driven keys`);
      const fr = run(2400, s, mood || 'neutral', BASE);
      console.log(`t\tsyl\tamp\t${SPEECH_KEYS.join('\t')}`);
      for (const f of fr) {
        console.log([
          f.t.toFixed(0), f.syl, f3(f.amp),
          ...SPEECH_KEYS.map((k) => f2(f.m[k])),
        ].join('\t'));
      }
    } else console.error(`no speed "${s}"`);
  }

  console.log(`\n${pass} checks passed, ${fails.length} failed`);
  for (const x of fails) console.error(`  FAIL ${x}`);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
