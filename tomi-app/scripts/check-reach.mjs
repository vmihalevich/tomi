/**
 * Every rule in behaviour/rules.ts must be able to say something: a rule whose tags match no
 * face calm enough for its priority, or whose act tags match no quiet act, wins draws and then
 * does nothing. Judged with the same filters `autonomous.ts` fires with (behaviour/quiet.ts).
 * `npm run check:reach`; `--list` prints the pool sizes for every rule.
 *
 * Function-valued tags (the sky rules) are evaluated for every weather code, day and night,
 * in an idle situation, and only where the rule actually scores.
 */
import { createServer } from 'vite';

/** The minimal DOM surface the modules touch at import; same as src/dev/reach-table.mjs. */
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
  globalThis.location = { hostname: 'localhost', search: '', pathname: '/', href: 'http://localhost/' };
  globalThis.window = {
    addEventListener() {}, devicePixelRatio: 1, location: globalThis.location,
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

installStubs();
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { RULES, ruleTags } = await server.ssrLoadModule('/src/behaviour/rules.ts');
const { signals } = await server.ssrLoadModule('/src/behaviour/signals.ts');
const { EXPRESSIONS } = await server.ssrLoadModule('/src/behaviour/expressions.ts');
const { actCandidates } = await server.ssrLoadModule('/src/behaviour/acts.ts');
const { quietAct, quietEnough } = await server.ssrLoadModule('/src/behaviour/quiet.ts');
const { PRIORITY } = await server.ssrLoadModule('/src/behaviour/priority.ts');
const { WEATHER_TRAITS } = await server.ssrLoadModule('/src/i18n/weather.ts');
await server.close();

const IDLE = {
  ...signals,
  idleMs: 900_000, pointerMs: 900_000, quietMs: 900_000, sessionMs: 1_800_000,
  onFace: true, visible: true, online: true,
};

/** Every tag list a rule can hand over, with where it came from. */
function tagSets(r) {
  if (typeof r.tags !== 'function') return r.tags ? [{ where: 'static', tags: r.tags }] : [];
  const out = [];
  for (const code of Object.keys(WEATHER_TRAITS)) {
    for (const isDay of [true, false]) {
      for (const t of [-8, 12, 33]) {
        const s = {
          ...IDLE, weather: code, isDay, hour: isDay ? 13 : 23, night: !isDay,
          tempC: t, cold: t < 3, hot: t > 27, windMs: 9,
        };
        if (r.score(s) > 0) out.push({ where: `${code}/${isDay ? 'day' : 'night'}/${t}C`, tags: ruleTags(r, s) });
      }
    }
  }
  return out;
}

const matches = (e, tags) => tags.length === 0 || tags.some((t) => e.tags.includes(t));

let failed = 0;
const list = process.argv.includes('--list');
for (const r of RULES) {
  if (r.activity) continue;
  const idle = r.priority <= PRIORITY.idle;
  const problems = [];
  const sizes = [];

  const sets = tagSets(r);
  if (typeof r.tags === 'function' && !sets.length) problems.push('never scores in any sky');
  for (const { where, tags } of sets) {
    const n = EXPRESSIONS.filter((e) => matches(e, tags) && (!idle || quietEnough(e.name))).length;
    sizes.push(`faces ${n}${where === 'static' ? '' : ` @${where}`}`);
    if (!n) problems.push(`no ${idle ? 'calm ' : ''}face for [${tags.join(', ')}]${where === 'static' ? '' : ` @${where}`}`);
  }

  if (r.act) {
    const acts = actCandidates(r.act, { avoid: r.actAvoid, accept: quietAct }).map((a) => a.id);
    sizes.push(`quiet acts ${acts.length}${acts.length ? ` (${acts.join(' ')})` : ''}`);
    if (!acts.length) problems.push(`no quiet act for [${r.act.join(', ')}]`);
  }

  if (problems.length) {
    failed++;
    console.log(`  FAIL ${r.id} — ${[...new Set(problems)].join('; ')}`);
  } else if (list) {
    // sky rules list one size per scoring sky; the smallest is the one that matters
    const shown = sizes.length > 4 ? [...sizes.filter((x) => x.startsWith('quiet')), `${sets.length} skies`] : sizes;
    console.log(`  ok   ${r.id.padEnd(20)} ${shown.join(' · ')}`);
  }
}

console.log(`\n${RULES.length} rules, ${failed} unable to say anything`);
process.exit(failed ? 1 : 0);
