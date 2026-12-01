import { S, save, saveNow, setTheme, applyFont } from '@/settings/store';
import { THEMES } from '@/config/themes';
import { PERSONAS } from '@/config/personas';
import { FONTS } from '@/config/fonts';
import { LANG_CODES } from '@/i18n/langs';
import { setRes } from '@/core/grid';
import { HEAD_KEYS, RES_STEPS, REPLY_MODES, type Settings } from '@/settings/types';
import { readerBand } from '@/reading/age';
import { MIN_WPM } from '@/reading/progression';

/**
 * Allow-list of settings the model may change. Provider keys, auth tokens, the backend
 * URL and memory contents are deliberately absent — a model reply must never be able to
 * redirect traffic or exfiltrate credentials.
 */
export const SETTABLE = [
  'theme', 'res', 'pix', 'glowMode', 'glowCustom', 'pixMode', 'pixCustom', 'bg',
  'scan', 'vin', 'textOverlay', 'fpsCap', 'font', 'txtScale',
  'textLife', 'faceScale', 'split', 'showBrows', 'showMouth', 'showBlush',
  'headBob', 'voiceOn', 'hideText', 'soundsOn', 'persona', 'userProfile', 'lang',
  // The overlay layer's switches. Worth the five keys they cost in every prompt: "too much
  // stuff on your face" and "lose the rain" are things people say to a companion rather
  // than go looking for in a settings panel, and this is the difference between the model
  // being able to act on that and having to describe where the switch is.
  'overlays', 'ovlWorn', 'ovlWeather', 'ovlProps', 'ovlActs',
  // Living mode's three, on the same argument. "Stop watching my mouse" and "go to sleep
  // after five minutes" are things people say to a companion; the alternative is the model
  // describing where the switch is instead of reaching it.
  'pointerGaze', 'selfActivity', 'sleepDelay',
  // Which body the face sits in. "Be a cat" is a sentence people say to a companion, and it
  // is one key rather than sixteen. Its sixteen values are checked below: an unknown one is
  // dropped, never stored — a stored `head` nobody can name means a face with no shell and
  // no way to see why.
  'head',
  // Reading: "read to me slower" and "answer me word by word" are sentences, not panel trips.
  // readWpm is the trainer's base, so a change here is a manual change and reaches the server.
  'readWpm', 'replyMode',
] as const satisfies readonly (keyof Settings)[];

type SettableKey = (typeof SETTABLE)[number];
const isSettable = (k: string): k is SettableKey => (SETTABLE as readonly string[]).includes(k);

/**
 * The allow-list says WHICH keys the model may set; these say WHAT it may set them to.
 *
 * Without them every key outside the five with their own branch was assigned raw, so a reply
 * could put a number where a hex colour belongs and freeze the render loop permanently (the
 * value is persisted, and nothing re-validates it on load), or set fpsCap to 0.001 and leave
 * the app drawing one frame every seventeen minutes. Ranges are clamped rather than rejected:
 * a model asking for a bigger face means it, it just does not know the ceiling.
 */
const HEX6 = /^#[0-9a-f]{6}$/i;
/** matches PROMPT_BUDGETS.about on the server; anything longer fails the whole chat request */
const ABOUT_MAX = 1200;
const NUM_RANGE: Record<string, [number, number]> = {
  fpsCap: [10, 240],
  txtScale: [0.6, 2],
  textLife: [0, 60],
  faceScale: [0.5, 2],
};
const ENUM_VALUES: Record<string, readonly string[]> = {
  pix: ['round', 'square', 'circle'],
  glowMode: ['standard', 'custom', 'emotion', 'pixels', 'off'],
  pixMode: ['standard', 'custom', 'emotion', 'pixels', 'off'],
  // Read from the setting's own vocabulary rather than typed out again: a sixteenth shell
  // must not be a name the panel offers and the model may not set. `settings/types.ts` says
  // why the list lives there and not next to the drawings.
  head: HEAD_KEYS,
  replyMode: REPLY_MODES,
};

/**
 * Keys whose only visible effect is on the overlay layer.
 *
 * The layer has to be re-read after one of these changes, and the settings panel already does
 * that on every refresh — but the panel is loaded lazily, so a user who has never opened it
 * would have a model-driven change take effect only on the next claim. The ambient half
 * corrects itself twice a second either way; this is for a gesture the model itself is
 * holding, which would otherwise stay on screen for the rest of its ninety seconds.
 *
 * Imported lazily on purpose: this module is evaluated by scripts/gen-catalogs.mjs under DOM
 * stubs, and a static import of the behaviour tree would drag the renderer's state into that.
 */
const OVERLAY_KEYS: readonly string[] = [
  'overlays', 'ovlWorn', 'ovlWeather', 'ovlProps', 'ovlActs',
];

let onApplied: (() => void) | null = null;
/** the settings panel registers here so it can redraw when the model changes something */
export function onSettingsApplied(fn: () => void): void {
  onApplied = fn;
}

/** Returns how many keys were actually applied. */
export function applySettings(obj: Record<string, unknown> | null): number {
  if (!obj) return 0;
  let n = 0;

  for (const [k, v] of Object.entries(obj)) {
    if (!isSettable(k)) continue;

    if (k === 'theme') {
      // `hasOwn`, not `in`: `in` walks the prototype chain, so `"toString" in THEMES` is
      // true. That let a single reply set S.theme to a Function, which THEMES[…] then failed
      // to destructure — and because the sanitiser in settings/store.ts used the same `in`,
      // the poisoned value survived a reload and threw at module init, so the app never
      // booted again and the RESET button was behind a screen that no longer rendered.
      if (typeof v === 'string' && Object.hasOwn(THEMES, v)) setTheme(v as keyof typeof THEMES);
      else continue;
    } else if (k === 'res') {
      // Only the steps the slider offers, which is what keeps the resolutions that were
      // retired out of reach of a reply. Coerced by hand rather than with a bare `Number(v)`:
      // that turns `null`, `false` and `""` into 0, and 0 is a real step — MAX — so an empty
      // value used to switch the grid off.
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
      if (RES_STEPS.includes(n)) setRes(n);
      else continue;
    } else if (k === 'font') {
      if (typeof v === 'string' && FONTS.some((f) => f.k === v)) {
        S.font = v;
        applyFont();
      } else continue;
    } else if (k === 'persona') {
      if (typeof v === 'string' && Object.hasOwn(PERSONAS, v)) S.persona = v as keyof typeof PERSONAS;
      else continue;
    } else if (k === 'lang') {
      if (typeof v === 'string' && LANG_CODES.includes(v)) {
        S.lang = v;
        // saveNow, not save: the coalesced write would still be pending when the reload
        // tears the page down, and the value is exactly what the next boot reads back
        saveNow();
        location.reload(); // the whole UI is built from the dictionary at boot
        return n + 1;
      }
      continue;
    } else if (k === 'glowCustom' || k === 'pixCustom') {
      if (typeof v === 'string' && HEX6.test(v)) S[k] = v;
      else continue;
    } else if (k in NUM_RANGE) {
      const num = Number(v);
      if (!Number.isFinite(num)) continue;
      const [lo, hi] = NUM_RANGE[k];
      (S as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, num));
    } else if (k in ENUM_VALUES) {
      if (typeof v === 'string' && ENUM_VALUES[k].includes(v)) {
        (S as unknown as Record<string, string>)[k] = v;
      } else continue;
    } else if (k === 'sleepDelay') {
      // Its own branch rather than a NUM_RANGE row, because minutes have to be whole: the
      // panel offers 0/5/10/15/30/60 and "sleep in seven and a half minutes" is a number the
      // readout could not show. 0 means auto; two hours is the ceiling.
      const num = Number(v);
      if (!Number.isFinite(num)) continue;
      S.sleepDelay = Math.min(120, Math.max(0, Math.round(num)));
    } else if (k === 'readWpm') {
      // whole words per minute, inside what the trainer itself allows at this age
      const num = Number(v);
      if (!Number.isFinite(num)) continue;
      S.readWpm = Math.min(readerBand().max, Math.max(MIN_WPM, Math.round(num)));
      void import('@/reading/progress').then((m) => m.noteManualBase());
    } else if (k === 'userProfile') {
      // the server rejects an `about` over 4000 chars, and one oversized value would then
      // fail every future chat request with an error pointing nowhere near this field
      if (typeof v === 'string') S.userProfile = v.slice(0, ABOUT_MAX);
      else continue;
    } else {
      // everything still reachable here is a boolean
      if (typeof v !== 'boolean') continue;
      (S as unknown as Record<string, boolean>)[k] = v;
    }
    n++;
  }

  if (n) {
    save();
    if (Object.keys(obj).some((k) => OVERLAY_KEYS.includes(k))) {
      void import('@/behaviour/overlay-channel').then((m) => m.refreshOverlayGate());
    }
    onApplied?.();
  }
  return n;
}
