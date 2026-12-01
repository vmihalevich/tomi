/**
 * Reachability, measured headlessly: `node src/dev/reach-table.mjs`.
 *
 * ## The question
 *
 * A face in the catalogue that no rule can ask for is a face nobody will ever see unless the
 * model names it. That is not automatically wrong — the model names faces all day — but it is
 * always worth knowing, and it is the difference between "we added twenty-one expressions" and
 * "we added twenty-one entries to a table".
 *
 * The sharper question is *how* reachable. A face the local layer can only reach through one
 * rule is one edit away from unreachable, and a rule that almost never scores is not a route.
 * This layer has already shipped that exact shape once: the only snow act was reachable only
 * while it was raining, because the rule that asked for it read a wet-weather trait.
 *
 * ## Why headless, and why not just read the table
 *
 * The rules ask for *tags*, never for names — `tags: ['tired']` reaches whatever "tired" means
 * today — so reachability is not readable off `rules.ts`. It is the composition of three
 * tables: which rules can score above zero, which tags those rules then hand over, and which
 * entries in `expressions.ts` / `acts.ts` carry them. That composition is arithmetic, so it
 * belongs in Node with no browser and no clock: the same run gives the same answer, and there
 * is nothing here an animation frame could flatten.
 *
 * ## What it does about the signal space
 *
 * `score` and (for the sky rules) `tags` are functions of `Signals`, which has more fields than
 * can be enumerated. So the sweep is over the axes the rules actually decide on, one at a time
 * against a quiet baseline, plus every weather code crossed with day/night — about six hundred
 * situations. A rule that never scores above zero across all of them is reported as such rather
 * than assumed dead: it may simply need a combination this sweep does not build, and saying
 * "not reached by this sweep" is honest where "unreachable" would not be.
 *
 * Usage:
 *   node src/dev/reach-table.mjs             coverage, the thin routes, and the newest group
 *   node src/dev/reach-table.mjs --tags      also every tag with its rule count and pool size
 *   node src/dev/reach-table.mjs --rules     also every rule with the tags it can hand over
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
  globalThis.location = { hostname: 'localhost', search: '', pathname: '/', href: 'http://localhost/' };
  globalThis.window.location = globalThis.location;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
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

  const rulesMod = await server.ssrLoadModule('/src/behaviour/rules.ts');
  const sigMod = await server.ssrLoadModule('/src/behaviour/signals.ts');
  const exprMod = await server.ssrLoadModule('/src/behaviour/expressions.ts');
  const actsMod = await server.ssrLoadModule('/src/behaviour/acts.ts');
  const emo = await server.ssrLoadModule('/src/face/emotions.ts');
  const extra = await server.ssrLoadModule('/src/face/emotions-extra.ts');
  const weather = await server.ssrLoadModule('/src/i18n/weather.ts');

  const { RULES, ruleTags } = rulesMod;
  const { signals } = sigMod;
  const { EXPRESSIONS, expressionCoverage } = exprMod;
  const { ACTS } = actsMod;

  /**
   * The newest group, derived rather than typed in.
   *
   * The five `*_EXTRA` tables in `emotions-extra.ts` are the last block that was added, so the
   * group is their union — which stays right when somebody adds a twenty-second face to one of
   * them, and a hand-written list of names would not.
   */
  const NEWEST = [
    ...Object.keys(extra.FEAR_EXTRA),
    ...Object.keys(extra.INTEREST_EXTRA),
    ...Object.keys(extra.THOUGHT_EXTRA),
    ...Object.keys(extra.JOY_EXTRA),
    ...Object.keys(extra.AGREE_EXTRA),
  ].filter((n) => emo.EMOTION_NAMES.includes(n));

  // ---- the signal sweep ----------------------------------------------------------------

  const BASE = { ...signals };
  /**
   * One axis at a time against a quiet baseline.
   *
   * Deliberately not a cross product: forty-odd fields cannot be crossed, and a rule that
   * needs two coincidences is rare enough to be worth naming by hand rather than worth
   * ten million evaluations. Every value here is one a rule in the table actually tests.
   */
  const AXES = {
    hour: [0, 3, 6, 8, 10, 12, 14, 17, 19, 21, 23],
    idleMs: [0, 30_000, 120_000, 600_000, 3_600_000],
    pointerMs: [0, 60_000, 900_000, Infinity],
    quietMs: [0, 5000, 60_000, 600_000, 7_200_000],
    sessionMs: [0, 60_000, 1_800_000, 18_000_000],
    sceneMs: [0, 30_000, 600_000],
    awayMs: [0, 120_000, 3_600_000],
    taps: [0, 1, 3, 6, 12],
    tapsMinute: [0, 5, 30, 90],
    turns: [0, 1, 5, 40],
    lastUserLen: [0, 12, 200, 3000],
    lastUserWords: [0, 2, 40, 400],
    topicMs: [0, 60_000, 900_000],
    failures: [0, 1, 3, 8],
    tempC: [null, -20, -5, 4, 18, 27, 36],
    windMs: [null, 0, 4, 12, 25],
    valence: [-1, -0.5, 0, 0.5, 1],
    arousal: [0, 0.25, 0.6, 1],
    dow: [0, 1, 3, 5, 6],
    scene: ['face', 'sky', 'bonsai', 'vinyl', 'games'],
    sceneBy: ['user', 'model', 'self'],
    activity: [null, 'draw', 'ponder'],
  };
  const FLAGS = [
    'night', 'morning', 'evening', 'weekend', 'returning', 'typing', 'busy', 'speaking',
    'voiceMode', 'chatActive', 'onboarding', 'visible', 'focused', 'onFace', 'sceneBusy',
    'sceneDone', 'goldenHour', 'online', 'slowNet', 'isDay', 'cold', 'hot', 'windy',
    'lastWasQuestion', 'repeatedQuestion', 'lastWasVoice', 'topicShift', 'batteryLow',
    'charging', 'calm', 'openPromise', 'occasion',
  ];

  /**
   * The contexts every axis is crossed with, and why one axis at a time was not enough.
   *
   * The first version of this sweep moved one field at a time off a dead-quiet baseline, and
   * thirty-nine of fifty-five rules never scored above zero — so its "unreachable" lists were
   * mostly a report on the sweep. Almost every rule in the table is a conjunction: the sky
   * rules want a sky *and* an idle face, the activity rules want a long silence *and* nobody
   * typing, the reply-shape rules want a turn that has just landed. Crossing a handful of
   * plausible situations with each axis costs six times as many evaluations — still under two
   * thousand — and turns the output from a statement about this file into one about `rules.ts`.
   */
  const CONTEXTS = {
    quiet: {},
    idle: { idleMs: 900_000, pointerMs: 900_000, quietMs: 900_000, sessionMs: 1_800_000, onFace: true },
    idleNight: {
      idleMs: 900_000, pointerMs: 900_000, quietMs: 900_000, hour: 1, night: true, isDay: false,
      sessionMs: 7_200_000, onFace: true,
    },
    fresh: { turns: 3, quietMs: 4000, lastUserLen: 90, lastUserWords: 16, chatActive: true },
    played: { taps: 4, tapsMinute: 24, idleMs: 500, onFace: true, focused: true },
    working: { scene: 'sketch', sceneBy: 'self', activity: 'draw', sceneMs: 300_000, idleMs: 300_000 },
  };

  /** every situation the sweep builds */
  const cases = [];
  const push = (label, patch) => cases.push({ label, s: { ...BASE, ...patch } });
  for (const [cname, ctx] of Object.entries(CONTEXTS)) {
    push(`${cname}`, ctx);
    for (const [k, vals] of Object.entries(AXES)) {
      for (const v of vals) push(`${cname}+${k}=${String(v)}`, { ...ctx, [k]: v });
    }
    for (const f of FLAGS) {
      push(`${cname}+${f}=true`, { ...ctx, [f]: true });
      push(`${cname}+${f}=false`, { ...ctx, [f]: false });
    }
    // the sky: every code the app can receive, day and night, with the derived flags set the
    // way `publishWeather` would set them — a code alone reaches nothing if `cold`/`hot` stay
    // false, and a sky reaches nothing at all unless the face is idle enough to look at it
    for (const code of Object.keys(weather.WEATHER_TRAITS)) {
      for (const isDay of [true, false]) {
        for (const t of [-8, 12, 33]) {
          push(`${cname}+weather=${code}/${isDay ? 'day' : 'night'}/${t}C`, {
            ...ctx,
            weather: code, isDay, tempC: t, cold: t < 3, hot: t > 27, hour: isDay ? 13 : 23,
            night: !isDay, windMs: 9, windy: true,
          });
        }
      }
    }
  }

  // ---- which rule can fire, and what it then asks for ----------------------------------

  const perRule = new Map();
  for (const r of RULES) perRule.set(r.id, { fires: 0, tags: new Set(), acts: new Set(), where: '' });

  for (const c of cases) {
    for (const r of RULES) {
      let sc = 0;
      try {
        sc = r.score(c.s);
      } catch {
        // a rule that throws on a synthetic situation is a finding of its own, but not this
        // tool's: treat it as not firing and let `--rules` show the zero
        sc = 0;
      }
      if (!(sc > 0)) continue;
      const e = perRule.get(r.id);
      e.fires++;
      if (!e.where) e.where = c.label;
      const tg = ruleTags(r, c.s);
      if (tg) for (const t of tg) e.tags.add(t);
      if (r.act) for (const t of r.act) e.acts.add(t);
    }
  }

  // ---- compose: tag -> faces, tag -> acts ----------------------------------------------

  const faceRoutes = new Map(); // name -> Set(ruleId)
  const actRoutes = new Map(); // act id -> Set(ruleId)
  for (const e of EXPRESSIONS) faceRoutes.set(e.name, new Set());
  for (const a of ACTS) actRoutes.set(a.id, new Set());

  for (const r of RULES) {
    const e = perRule.get(r.id);
    if (!e.fires) continue;
    for (const x of EXPRESSIONS) {
      if (x.tags.some((t) => e.tags.has(t))) faceRoutes.get(x.name).add(r.id);
    }
    for (const a of ACTS) {
      if (a.tags.some((t) => e.acts.has(t))) actRoutes.get(a.id).add(r.id);
    }
  }

  await server.close();

  // ---- report ---------------------------------------------------------------------------

  const args = process.argv.slice(2);
  const cov = expressionCoverage();
  const deadRules = RULES.filter((r) => !perRule.get(r.id).fires).map((r) => r.id);
  const faceNames = [...faceRoutes.keys()];
  const unreached = faceNames.filter((n) => faceRoutes.get(n).size === 0);
  const thin = faceNames.filter((n) => faceRoutes.get(n).size === 1);
  const actIds = [...actRoutes.keys()];
  const actUnreached = actIds.filter((a) => actRoutes.get(a).size === 0);
  const actThin = actIds.filter((a) => actRoutes.get(a).size === 1);

  console.log('reachability — headless, deterministic, no clock');
  console.log(`${cases.length} synthetic situations · ${RULES.length} rules`
    + ` · ${cov.catalogue} faces in the catalogue · ${ACTS.length} acts\n`);

  console.log(`catalogue ${cov.catalogue} · placed in the pool ${cov.reachable}`
    + ` (authored ${cov.authored}, derived ${cov.derived}) · reserved ${cov.reserved}`);
  console.log(`unplaced (in the catalogue, absent from the pool): `
    + `${cov.unplaced.length ? cov.unplaced.join(', ') : 'none'}`);
  console.log(`rules that never scored above zero in this sweep: `
    + `${deadRules.length ? deadRules.join(', ') : 'none'}`);
  console.log(`faces no firing rule can ask for: ${unreached.length ? unreached.join(', ') : 'none'}`);
  console.log(`faces reachable through exactly one rule (${thin.length}):`);
  for (const n of thin) {
    const id = [...faceRoutes.get(n)][0];
    const e = perRule.get(id);
    console.log(`  ${n.padEnd(18)} via ${id} — scored in ${e.fires}/${cases.length} situations, first at ${e.where}`);
  }
  console.log(`\nacts no firing rule can ask for: ${actUnreached.length ? actUnreached.join(', ') : 'none'}`);
  console.log(`acts reachable through exactly one rule (${actThin.length}):`);
  for (const a of actThin) {
    const id = [...actRoutes.get(a)][0];
    const e = perRule.get(id);
    console.log(`  ${a.padEnd(18)} via ${id} — scored in ${e.fires}/${cases.length} situations, first at ${e.where}`);
  }

  console.log(`\n# the newest group — ${NEWEST.length} faces`);
  console.log('face                routes  rules');
  for (const n of NEWEST) {
    const set = faceRoutes.get(n);
    const list = set ? [...set] : null;
    console.log(
      `${n.padEnd(20)}${String(list ? list.length : -1).padStart(6)}  `
      + (list === null ? 'NOT IN THE POOL (reserved or unplaced)' : list.join(', ') || '— nothing'),
    );
  }
  const newestThin = NEWEST.filter((n) => (faceRoutes.get(n)?.size ?? 0) <= 1);
  console.log(`\n${newestThin.length} of the newest ${NEWEST.length} sit on one route or none`
    + `${newestThin.length ? `: ${newestThin.join(', ')}` : ''}`);

  if (args.includes('--tags')) {
    const tagRules = new Map();
    for (const r of RULES) {
      for (const t of perRule.get(r.id).tags) {
        if (!tagRules.has(t)) tagRules.set(t, []);
        tagRules.get(t).push(r.id);
      }
    }
    console.log('\n# tags a firing rule can hand over');
    console.log('tag              rules  faces');
    for (const [t, ids] of [...tagRules].sort()) {
      const n = EXPRESSIONS.filter((e) => e.tags.includes(t)).length;
      console.log(`${t.padEnd(16)}${String(ids.length).padStart(6)}${String(n).padStart(7)}`
        + `   ${ids.join(', ')}`);
    }
    const orphanTags = [...new Set(EXPRESSIONS.flatMap((e) => e.tags))]
      .filter((t) => !tagRules.has(t)).sort();
    console.log(`\ntags carried by a face but asked for by no firing rule (${orphanTags.length}): `
      + `${orphanTags.join(', ') || 'none'}`);
  }

  if (args.includes('--rules')) {
    console.log('\n# every rule');
    console.log('rule                fires  tags it can hand over');
    for (const r of RULES) {
      const e = perRule.get(r.id);
      console.log(`${r.id.padEnd(20)}${String(e.fires).padStart(6)}  ${[...e.tags].join(', ') || '—'}`
        + (r.act ? `   [acts: ${[...e.acts].join(', ')}]` : ''));
    }
  }
}

await main();
