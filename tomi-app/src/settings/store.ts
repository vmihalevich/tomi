import { HEAD_KEYS, RES_STEPS, READ_MODES, READ_LANGS, REPLY_MODES, type Settings } from './types';
import { THEMES, hex2rgb, type RGB } from '@/config/themes';
import { PROVIDERS, PROVIDER_KEYS } from '@/config/providers';
import { PERSONAS } from '@/config/personas';
import { LANG_CODES } from '@/i18n/langs';
import { FONTS, FALLBACK } from '@/config/fonts';

const STORAGE_KEY = 'tomi_settings_v1';

/**
 * Reply fonts that earlier builds shipped as their default, with the letter spacing and weight
 * they shipped beside. A stored blob still on one of these never chose its font, so it moves to
 * the current default; any other combination was somebody's choice. Spacing and weight are no
 * longer settings, so they are read from the raw blob only to recognise the old defaults.
 */
const TYPE_REV = 1;
const OLD_TYPE_DEFAULTS: [string, number, number][] = [['pt', 0.5, 700], ['onest', 0, 600]];

function migrateType(s: Settings, stored: Record<string, unknown>): void {
  if (((stored.typeRev as number | undefined) ?? 0) >= TYPE_REV) return;
  if (OLD_TYPE_DEFAULTS.some(([f, ls, w]) => s.font === f && stored.letterSp === ls && stored.txtWeight === w)) {
    s.font = DEFAULTS.font;
  }
  // stamped either way, so a later deliberate pick of an old default is never undone
  s.typeRev = TYPE_REV;
}

/**
 * Defaults that changed under people who never touched them, applied once per stored blob;
 * a later deliberate choice survives because the blob is stamped either way.
 * rev 1: the quiet face (no head sway, no screens opening on their own).
 * rev 2: the grid default moved from 128 to 192 columns.
 * rev 3: the default became MAX, no grid at all.
 */
const FACE_REV = 3;

function migrateFace(s: Settings, stored: Partial<Settings>): void {
  const rev = stored.faceRev ?? 0;
  if (rev >= FACE_REV) return;
  if (rev < 1) {
    s.headBob = false;
    s.selfActivity = false;
  }
  if (rev < 2 && s.res === 128) s.res = 192;
  if (rev < 3 && s.res === 192) s.res = 0;
  s.faceRev = FACE_REV;
}

/** Settings that no longer exist; deleted on load so the next save does not carry them forward. */
const RETIRED_KEYS = [
  'ovlHands', 'showPupils',
  'glitch', 'chroma', 'noise', 'flicker', 'roll', 'inter', 'ghost', 'scanText',
  'persist', 'morph', 'letterSp', 'lineSp', 'txtGlow', 'txtWeight',
];

const DEFAULTS: Settings = {
  theme: 'AMBER',
  res: 256,
  pix: 'square',
  bg: true,
  scan: true,
  vin: true,
  glowMode: 'pixels',
  glowCustom: '#35f2d3',
  pixMode: 'emotion',
  pixCustom: '#35f2d3',
  textOverlay: true,
  fpsCap: 0,

  font: 'fira',
  lang: '',
  txtScale: 1,
  typeRev: TYPE_REV,
  faceRev: FACE_REV,
  faceScale: 1.5,
  split: true,
  textLife: 7,
  hideText: false,

  head: 'none',
  showBrows: true,
  showMouth: true,
  showBlush: true,
  headBob: true,
  idleEmotes: true,
  proactive: true,
  autoSleep: true,

  pointerGaze: true,
  selfActivity: true,
  sleepDelay: 0,
  senseWeather: true,
  // heard only once the microphone itself is allowed, see platform/senses.ts
  senseSound: true,
  allowMic: false,
  allowCam: false,

  overlays: true,
  ovlWorn: true,
  ovlWeather: true,
  ovlProps: true,
  ovlActs: true,

  readWpm: 0,
  readMode: 'pacer',
  readAuto: true,
  readLang: 'auto',
  replyMode: 'word',

  soundsOn: true,
  cmdOn: true,
  voiceOn: true,
  voices: { openai: 'nova', google: 'Kore', browser: '' },
  sttEngine: 'browser',
  ttsEngine: 'auto',

  memory: [],
  user: { name: '', gender: '', age: '', ageRange: '' },
  onboarded: false,
  toured: false,
  userProfile: '',
  persona: 'roast',
  affect: null,
  lastHello: '',
  lastLoopFact: 0,
  lastOccasion: '',

  provider: 'openai',
  temp: 0.7,
  topK: 40,
  topP: 0.95,
  sysOverride: '',
  models: {},

  backendUrl: import.meta.env.DEV ? 'http://localhost:3580' : '/api',
  useBackend: true,
  authToken: '',
  authEmail: '',
  memMode: 'summary',
  devDirectKeys: false,
  keys: {},
};

/** Settings safe to hand to the user as a file — no tokens, no provider keys. */
export const EXPORT_KEYS: (keyof Settings)[] = [
  'theme', 'res', 'pix', 'bg', 'scan', 'vin', 'glowMode', 'glowCustom', 'pixMode',
  'pixCustom', 'textOverlay', 'fpsCap', 'font', 'lang', 'txtScale',
  'faceScale', 'split', 'textLife', 'hideText', 'head', 'showBrows',
  'showMouth', 'showBlush', 'headBob', 'idleEmotes', 'proactive', 'autoSleep',
  'pointerGaze', 'selfActivity', 'sleepDelay', 'senseWeather', 'senseSound',
  'overlays', 'ovlWorn', 'ovlWeather', 'ovlProps', 'ovlActs',
  'readWpm', 'readMode', 'readAuto', 'readLang', 'replyMode',
  'soundsOn', 'cmdOn', 'voiceOn',
  'voices', 'sttEngine', 'ttsEngine', 'memory', 'user', 'onboarded', 'toured', 'userProfile',
  'persona',
];

function detectLang(): string {
  const cand = (navigator.languages ?? [navigator.language || 'en']).map((l) =>
    String(l).slice(0, 2).toLowerCase(),
  );
  return cand.find((c) => LANG_CODES.includes(c)) ?? 'en';
}

function load(): Settings {
  const s: Settings = structuredClone(DEFAULTS);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Settings>;
      Object.assign(s, p, {
        keys: { ...p.keys },
        models: { ...p.models },
        voices: { ...DEFAULTS.voices, ...p.voices },
        user: { ...DEFAULTS.user, ...p.user },
      });
      migrateType(s, p as Record<string, unknown>);
      migrateFace(s, p);
      for (const k of RETIRED_KEYS) delete (s as unknown as Record<string, unknown>)[k];
    } else if (!('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) {
      // pinned to the browser recogniser, a browser without one would have no voice input at all
      s.sttEngine = 'auto';
    }
  } catch {
    /* corrupt payload — fall back to defaults rather than bricking the app */
  }

  if (!Array.isArray(s.memory)) s.memory = [];
  // `hasOwn`, not truthiness: `THEMES['toString']` is an inherited Function and therefore
  // truthy, so a stored value of "toString" used to pass this check and then throw on the
  // next line down where the palette is destructured — at module-evaluation time, which
  // means the app simply never started. Same for personas and providers.
  if (!Object.hasOwn(THEMES, s.theme)) s.theme = DEFAULTS.theme;
  if (!Object.hasOwn(PERSONAS, s.persona)) s.persona = DEFAULTS.persona;
  if (!Object.hasOwn(PROVIDERS, s.provider)) s.provider = 'openai';
  if (!FONTS.some((f) => f.k === s.font)) s.font = DEFAULTS.font;
  // A stored resolution the slider no longer offers (the steps under 128 are gone) would render
  // at a size the handle cannot show, so it moves to the default. 0 is MAX and is still a step.
  if (!RES_STEPS.includes(s.res)) s.res = DEFAULTS.res;
  if (!s.lang || !LANG_CODES.includes(s.lang)) s.lang = detectLang();
  // An imported settings file is written straight into S and reloaded (see tab-system.ts),
  // so this is the only thing standing between a hand-edited `"head": "cat "` and a shell
  // that is silently absent for ever. `HEAD_KEYS` rather than the art registry on purpose —
  // importing face/head-shell.ts here would close a cycle, it reads `S`.
  if (!(HEAD_KEYS as readonly string[]).includes(s.head)) s.head = 'none';
  if (!['auto', 'browser', 'server', 'hybrid'].includes(s.sttEngine)) s.sttEngine = 'auto';
  if (!['auto', 'browser', 'server'].includes(s.ttsEngine)) s.ttsEngine = 'auto';
  // 0 is "not set"; anything else is an integer the server would accept (10..1000)
  s.readWpm = Number.isFinite(s.readWpm) && s.readWpm >= 10 ? Math.min(1000, Math.round(s.readWpm)) : 0;
  if (!(READ_MODES as readonly string[]).includes(s.readMode)) s.readMode = DEFAULTS.readMode;
  if (!(READ_LANGS as readonly string[]).includes(s.readLang)) s.readLang = 'auto';
  if (!(REPLY_MODES as readonly string[]).includes(s.replyMode)) s.replyMode = DEFAULTS.replyMode;
  if (typeof s.readAuto !== 'boolean') s.readAuto = true;
  if (typeof s.senseWeather !== 'boolean') s.senseWeather = true;
  if (typeof s.senseSound !== 'boolean') s.senseSound = DEFAULTS.senseSound;
  if (typeof s.allowMic !== 'boolean') s.allowMic = false;
  if (typeof s.allowCam !== 'boolean') s.allowCam = false;
  for (const p of PROVIDER_KEYS) {
    if (!s.models[p]) s.models[p] = PROVIDERS[p].model;
  }
  return s;
}

export const S: Settings = load();

let pendingSave: ReturnType<typeof setTimeout> | null = null;

/**
 * Write now. For anything that must survive the tab being killed a moment later — an auth
 * token, the end of onboarding.
 */
export function saveNow(): void {
  if (pendingSave) {
    clearTimeout(pendingSave);
    pendingSave = null;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(S));
  } catch {
    /* quota or private mode — settings just won't persist */
  }
}

/**
 * Coalesced write, which is what nearly every caller wants.
 *
 * `setItem` is synchronous and runs on the thread that draws the frames, and `JSON.stringify`
 * walks the whole settings object. A range input fires `input` on every pointer move, so a
 * three-second slider drag used to spend 180–360 full serialisations — each one a dropped
 * frame, in the one part of the app where the user is watching a value change. Every existing
 * `save()` call site keeps working; they just land on one write instead of hundreds.
 */
export function save(): void {
  if (pendingSave) return;
  pendingSave = setTimeout(() => {
    pendingSave = null;
    saveNow();
  }, 300);
}

// A coalesced write must not lose the last 300 ms if the page goes away in between.
// `window.`-qualified deliberately: `scripts/gen-catalogs.mjs` evaluates this module under DOM
// stubs that provide `window.addEventListener` but no bare global, so an unqualified call here
// breaks `npm run check:catalogs` — and that is a CI job, not a runtime problem you would see.
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveNow();
});

// ---- derived colour state, kept in sync with the theme ----
export let MAIN: RGB = hex2rgb(THEMES[S.theme][0]);
export let ACC: RGB = hex2rgb(THEMES[S.theme][1]);

export function setTheme(name: keyof typeof THEMES): void {
  S.theme = name;
  const [m, a] = THEMES[name];
  MAIN = hex2rgb(m);
  ACC = hex2rgb(a);
  document.documentElement.style.setProperty('--acc', m);
  save();
}

export function curFont() {
  return FONTS.find((x) => x.k === S.font) ?? FONTS[0];
}

export function applyFont(): void {
  const f = curFont();
  document.documentElement.style.setProperty('--chatFont', `${f.f},${FALLBACK}`);
  // canvas fillText never triggers webfont loading — warm the cache explicitly
  try {
    for (const w of [400, 500, 600, 700]) {
      void document.fonts.load(`${w} 26px ${f.f}`, 'AaЯя Привет 09');
    }
  } catch {
    /* older browsers without the Font Loading API just render on next frame */
  }
}
