/**
 * Prints the backend's copy of the protocol catalogues from the client's own modules.
 *
 * The system prompt used to be assembled in the browser, because that is where the lists
 * live: 91 emotion names, the scene registry, the sound table, the settings allow-list. The
 * server then had to accept whatever arrived, which made it a general-purpose model proxy
 * on the owner's key — a signed-in user could replace the persona wholesale and the backend
 * would pay for it.
 *
 * Moving the assembly to the server means the server needs those lists. Copying them by
 * hand guarantees they drift: someone adds an emotion, the prompt never mentions it, and
 * nobody notices because the protocol validator silently drops unknown names. So they are
 * generated, and CI re-runs this and fails if the checked-in file differs.
 *
 * Loading happens through Vite's SSR runner rather than plain node: these modules use
 * `import.meta.env` and touch the DOM at import time (the scene registry builds itself as a
 * side effect of importing the scenes). The stubs below are the smallest surface that lets
 * them evaluate — they are not a DOM implementation, and anything that needs more than this
 * should be extracted into a data module instead of taught to this script.
 *
 * Usage: npm run gen:catalogs [-- --check]
 */
import { createServer } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../tomi-backend/src/ai/catalogs.generated.ts',
);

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
    addEventListener() {}, devicePixelRatio: 1, location: { hostname: 'localhost' },
    matchMedia: globalThis.matchMedia,
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'en', languages: ['en'], userAgent: 'node' },
    configurable: true,
  });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  // The bare form as well as `window.addEventListener`, because both are written in this
  // codebase and there is no reason for the generator to care which. It used to only stub the
  // qualified one, which made "subscribe to an event at module scope" a way to break a CI job
  // three directories away — see the note about this in settings/store.ts.
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  // Same trap, same fix, for `location`: bare `location.search` at module scope is written in
  // core/grid.ts, and stubbing only `window.location` let that break this job.
  globalThis.location = { hostname: 'localhost', search: '', href: 'http://localhost/' };
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
}

const list = (xs) => `[\n  ${xs.map((x) => JSON.stringify(x)).join(',\n  ')},\n]`;

async function main() {
  installStubs();
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });

  const emotions = await server.ssrLoadModule('/src/face/emotions.ts');
  const overlays = await server.ssrLoadModule('/src/face/overlays.ts');
  const choreo = await server.ssrLoadModule('/src/face/choreography.ts');
  const scenes = await server.ssrLoadModule('/src/scenes/index.ts');
  const sounds = await server.ssrLoadModule('/src/audio/sounds.ts');
  const settings = await server.ssrLoadModule('/src/ai/settings-apply.ts');
  const personas = await server.ssrLoadModule('/src/config/personas.ts');
  const themes = await server.ssrLoadModule('/src/config/themes.ts');
  const fonts = await server.ssrLoadModule('/src/config/fonts.ts');
  const langs = await server.ssrLoadModule('/src/i18n/langs.ts');
  const moments = await server.ssrLoadModule('/src/behaviour/moment-words.ts');
  await server.close();

  const body = `// GENERATED by tomi-app/scripts/gen-catalogs.mjs — do not edit by hand.
//
// These are the client's own catalogues, copied here so the server can build the system
// prompt itself. Regenerate with \`npm run gen:catalogs\` in tomi-app after adding an
// emotion, scene, sound or settable key; CI fails if this file is out of date.

export const EMOTION_NAMES = ${list(emotions.EMOTION_NAMES)} as const;

/**
 * The subset offered to the model, which is not the same list.
 *
 * The face can pull every name in \`EMOTION_NAMES\`; the prompt carries this one, because the
 * whole catalogue goes into every single request and most of it is renditions the model
 * cannot usefully choose between, plus states only the app itself may claim. See the note on
 * \`PROMPT_EMOTIONS\` in tomi-app/src/face/emotions.ts for what is dropped and why.
 */
export const PROMPT_EMOTIONS = ${list(emotions.PROMPT_EMOTIONS)} as const;

/** surface elements worn on top of an emotion — several at once, any with any face */
export const OVERLAY_IDS = ${list(overlays.OVERLAY_IDS)} as const;

/** what each element is, one clause each. The prompt quotes only the non-obvious ones */
export const OVERLAY_HINTS: Record<string, string> = ${JSON.stringify(
    Object.fromEntries(overlays.OVERLAY_IDS.map((id) => [id, overlays.OVERLAYS[id].hint])),
    null,
    2,
  )};

/**
 * The catalogue grouped by mutually exclusive position: at most one id from each slot may be
 * worn at a time.
 *
 * Emitted as a grouping rather than as a flat list plus a separate exclusion list, because
 * the prompt says both things at once with it — see overlayRules() in prompt.ts. Slots with a
 * single occupant are kept: they cost eight characters and they are what tells the model that
 * a future second hat would conflict with this one.
 */
export const OVERLAY_BY_SLOT: readonly { slot: string; ids: readonly string[] }[] = ${JSON.stringify(
    Object.entries(overlays.OVERLAY_SLOTS)
      .filter(([, ids]) => ids.length > 0)
      .map(([slot, ids]) => ({ slot, ids })),
  )};

/** Elements with no slot at all: they conflict with nothing and stack with anything. */
export const OVERLAY_FREE = ${list(
    overlays.OVERLAY_IDS.filter((id) => !overlays.OVERLAYS[id].slot),
  )} as const;

/** how many elements may be on at once */
export const MAX_OVERLAYS = ${overlays.MAX_ACTIVE};

/** scripted acts: a sequence of faces and elements that plays on the device's own clock */
export const ACTS: Record<string, string> = ${JSON.stringify(
    Object.fromEntries(choreo.CHOREO_IDS.map((id) => [id, choreo.CHOREO[id].hint])),
    null,
    2,
  )};

export const AI_WIDGETS = ${list(scenes.AI_WIDGETS)} as const;
export const AI_APPS = ${list(scenes.AI_APPS)} as const;
export const AI_GAMES = ${list(scenes.AI_GAMES)} as const;
export const AI_SCREENS = ${list(scenes.AI_SCREENS)} as const;

export const SOUND_NAMES = ${list(sounds.SOUND_NAMES)} as const;

/** settings a model reply may change — no keys, no token, no backend URL */
export const SETTABLE = ${list([...settings.SETTABLE])} as const;

export const THEME_IDS = ${list(Object.keys(themes.THEMES))} as const;
export const FONT_IDS = ${list(fonts.FONTS.map((f) => f.k))} as const;

/** persona id → the personality line injected into the prompt */
export const PERSONAS: Record<string, string> = ${JSON.stringify(
    Object.fromEntries(Object.entries(personas.PERSONAS).map(([k, v]) => [k, v.p])),
    null,
    2,
  )};

/** language code → English name, for "reply in X" */
export const LANG_NAMES: Record<string, string> = ${JSON.stringify(
    Object.fromEntries(langs.LANGS.map((l) => [l.code, l.english])),
    null,
    2,
  )};

/** regex sources that recognise a crisis, a blow, a goodbye and a nod, in every app language */
export const MOMENT_WORDS = ${JSON.stringify(moments.MOMENT_WORDS, null, 2)} as const;
export const MOMENT_LEAD = ${JSON.stringify(moments.MOMENT_LEAD)};
`;

  if (process.argv.includes('--check')) {
    const current = readFileSync(OUT, 'utf8');
    if (current !== body) {
      console.error(
        `${OUT} is out of date.\nRun "npm run gen:catalogs" in tomi-app and commit the result.`,
      );
      process.exit(1);
    }
    console.log('catalogs are up to date');
    return;
  }

  writeFileSync(OUT, body);
  console.log(
    `wrote ${OUT}: ${emotions.EMOTION_NAMES.length} emotions, ` +
      `${overlays.OVERLAY_IDS.length} overlays, ${choreo.CHOREO_IDS.length} acts, ` +
      `${scenes.AI_WIDGETS.length + scenes.AI_APPS.length + scenes.AI_GAMES.length + scenes.AI_SCREENS.length} scenes, ` +
      `${sounds.SOUND_NAMES.length} sounds, ${settings.SETTABLE.length} settable keys`,
  );
}

await main();
