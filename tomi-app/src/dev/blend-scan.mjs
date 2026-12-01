/**
 * The eye between every pair of poses: `node src/dev/blend-scan.mjs` (npm run check:face:full).
 *
 * `speech-probe.mjs` holds the eye stroke to the floor at t = 0.25 / 0.5 / 0.75 between the
 * first variant of 26 emotions. This walks every variant of every emotion against every other,
 * both eyes, the same three points: about 75,600 samples and a few minutes. Too slow for
 * check:face; run it before and after a large edit to `face/eye-sdf.ts` or the catalogue.
 *
 * Two things fail it:
 *  - **the floor**: any sample whose eye paints thinner than EYE_LINE (the same quarter px of
 *    slack as speech-probe);
 *  - **the crown waist**: while a ∩ or ∪ arch is blending in, the stroke at the middle of the
 *    eye thinner than CROWN_PINCH × the median thickness across the middle of it. A linear
 *    blend of a band and an arch that do not line up thins where they are furthest apart,
 *    which is the crown; held at the floor there it is still a visible notch in an otherwise
 *    even stroke.
 *
 * As with speech-probe, a straight lerp is not a frame the springs ever show, but it passes
 * near the in-between params a transition does.
 *
 * Usage:
 *   node src/dev/blend-scan.mjs                       every variant, verdict and exit code
 *   node src/dev/blend-scan.mjs --only=SLEEPY,HAPPY   just these emotions (all their variants)
 *   node src/dev/blend-scan.mjs --pair=SLEEPY-v0>HAPPY-v0
 *   node src/dev/blend-scan.mjs --save-rest=a.json    also keep every at-rest contour, then
 *   node src/dev/blend-scan.mjs --check-rest=a.json   after an edit, fail on any that moved > 0.1 px
 */
import { createServer } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recorder, thinnest, crownPinch, CROWN_PINCH, archBlending } from './stroke-gauge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

/** Same minimal DOM surface as speech-probe.mjs; see the note in gate-table.mjs. */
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
const TS = [0.25, 0.5, 0.75];
/** how far an at-rest contour may move under --check-rest, px */
const REST_TOL = 0.1;

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : String(x));

async function main() {
  installStubs();
  const server = await createServer({
    configFile: false,
    root: ROOT,
    resolve: { alias: { '@': join(ROOT, 'src') } },
    // no HMR socket: the dev server, or another probe, may hold its port
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    logLevel: 'error',
  });
  const emo = await server.ssrLoadModule('/src/face/emotions.ts');
  const state = await server.ssrLoadModule('/src/face/state.ts');
  const face = await server.ssrLoadModule('/src/face/face.ts');
  const sdf = await server.ssrLoadModule('/src/face/eye-sdf.ts');
  const model = await server.ssrLoadModule('/src/face/model.ts');
  const ovl = await server.ssrLoadModule('/src/face/overlay-state.ts');
  const { S } = await server.ssrLoadModule('/src/settings/store.ts');
  const { app } = await server.ssrLoadModule('/src/app/state.ts');

  S.showBrows = false;
  S.showBlush = false;
  app.idleBlink = false;
  ovl.setOverlays([]);
  const bias = ovl.overlayBias();
  const floor = model.EYE_LINE - 0.25;

  // settling draws on Math.random; seeded so two runs give the same poses
  let seed = 7;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const only = arg('only')?.split(',');
  const pairArg = arg('pair');
  const pairNames = pairArg?.split('>').map((id) => id.replace(/-v\d+$/, ''));
  const names = emo.EMOTION_NAMES.filter((n) => (!only || only.includes(n)) && (!pairNames || pairNames.includes(n)));

  let now = 0;
  // setEmotion stamps the wall clock, which a buzzing emotion like ZAPPED reads back as its phase
  performance.now = () => now;
  const step = (n) => {
    for (let i = 0; i < n; i++) {
      now += DT;
      state.stepFace(DT / 1000, now);
    }
  };
  /** one eye as it is drawn now: the ops, and the arch weights the field saw */
  const draw = (side) => {
    const r = recorder();
    face.drawEye(r.ctx, side, now, bias);
    const ops = r.ops.filter((op) => op.alpha >= 0.5);
    return { ops, up: sdf.EYE.up, dn: sdf.EYE.dn };
  };

  const poses = [];
  const rest = {};
  let restPinch = { ratio: Infinity, id: '' };
  for (const name of names) {
    for (let v = 0; v < emo.variantCount(name); v++) {
      state.setEmotion(name, v);
      step(120);
      const p = {};
      for (const s of ['L', 'R']) {
        p[s] = {};
        for (const k of state.FACE_KEYS) p[s][k] = state.sides[s][k].x;
        const e = draw(s);
        rest[`${name}-v${v}/${s}`] = e.ops.filter((op) => op.kind === 'fill').flatMap((op) => op.loops.map((l) => l.pts));
        if (e.up >= 0.97 || e.dn >= 0.97) {
          const pc = crownPinch(e.ops);
          if (pc && pc.ratio < restPinch.ratio) restPinch = { ...pc, id: `${name}-v${v}/${s}` };
        }
      }
      poses.push({ id: `${name}-v${v}`, p });
    }
  }

  const t0 = Date.now();
  let n = 0;
  let thin = { w: Infinity, id: '' };
  let waist = { ratio: Infinity, id: '' };
  let pinched = 0;
  const under = [];
  const pinches = [];
  for (let i = 0; i < poses.length; i++) {
    for (let j = i + 1; j < poses.length; j++) {
      const A = poses[i];
      const B = poses[j];
      if (pairArg && pairArg !== `${A.id}>${B.id}` && pairArg !== `${B.id}>${A.id}`) continue;
      for (const t of TS) {
        n++;
        const id = `${A.id}>${B.id}@${t}`;
        for (const s of ['L', 'R']) {
          const a = A.p[s];
          const b = B.p[s];
          for (const k of state.FACE_KEYS) state.sides[s][k].x = a[k] + (b[k] - a[k]) * t;
          const e = draw(s);
          const w = thinnest(e.ops, 0.6);
          if (w < thin.w) thin = { w, id: `${id}/${s}` };
          if (w < floor) under.push({ w, id: `${id}/${s}` });
          if (!archBlending(e)) continue;
          pinched++;
          const pc = crownPinch(e.ops);
          if (!pc) continue;
          if (pc.ratio < waist.ratio) waist = { ...pc, id: `${id}/${s}` };
          if (pc.ratio < CROWN_PINCH) pinches.push({ ...pc, id: `${id}/${s}` });
        }
      }
    }
  }
  await server.close();

  let moved = [];
  const save = arg('save-rest');
  const check = arg('check-rest');
  if (save) writeFileSync(save, JSON.stringify(rest));
  if (check) {
    const before = JSON.parse(readFileSync(check, 'utf8'));
    moved = Object.keys(before).filter((k) => k in rest).map((k) => ({ id: k, d: drift(before[k], rest[k]) }))
      .filter((r) => r.d > REST_TOL).sort((x, y) => y.d - x.d);
  }

  under.sort((x, y) => x.w - y.w);
  pinches.sort((x, y) => x.ratio - y.ratio);
  console.log(`${poses.length} poses, ${n} samples × 2 eyes in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(`thinnest: ${f2(thin.w)} px at ${thin.id} (floor ${model.EYE_LINE})`);
  console.log(`crown waist over ${pinched} mid-blend eyes: worst ${f2(waist.ratio)} (crown ${f2(waist.crown)} / median ${f2(waist.median)} px) at ${waist.id}; limit ${CROWN_PINCH}`);
  console.log(`settled arches: worst ${f2(restPinch.ratio)} at ${restPinch.id || '-'}`);
  if (check) console.log(`at-rest contours against ${check}: ${moved.length} moved more than ${REST_TOL} px`);
  for (const u of under.slice(0, 10)) console.error(`  FAIL under the floor: ${f2(u.w)} px ${u.id}`);
  for (const p of pinches.slice(0, 10)) console.error(`  FAIL crown waist: ${f2(p.ratio)} (${f2(p.crown)}/${f2(p.median)} px) ${p.id}`);
  for (const m of moved.slice(0, 10)) console.error(`  FAIL at rest moved ${f2(m.d)} px: ${m.id}`);
  const fails = under.length + pinches.length + moved.length;
  console.log(fails ? `${under.length} under the floor, ${pinches.length} pinched, ${moved.length} moved` : 'ok');
  process.exit(fails ? 1 : 0);
}

/** the furthest any point of either contour set lies from the other, px */
function drift(a, b) {
  const pa = a.flat();
  const pb = b.flat();
  if (!pa.length || !pb.length) return pa.length === pb.length ? 0 : Infinity;
  const far = (from, to) => {
    let worst = 0;
    for (const [x, y] of from) {
      let best = Infinity;
      for (const [u, v] of to) best = Math.min(best, (x - u) ** 2 + (y - v) ** 2);
      worst = Math.max(worst, best);
    }
    return Math.sqrt(worst);
  };
  return Math.max(far(pa, pb), far(pb, pa));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
