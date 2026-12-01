import type { ThemeKey } from '@/config/themes';
import type { ProviderKey } from '@/config/providers';
import type { PersonaKey } from '@/config/personas';

export type PixShape = 'round' | 'square' | 'circle';
/**
 * The grid resolutions the display slider offers, in columns; 0 = MAX, no grid at all.
 *
 * Nothing under 128 is offered any more: at 96 columns and below the face stops reading as a
 * face, and five of the nine steps were spent on looks nobody keeps. `settings/store.ts`
 * lifts a stored value that is no longer on the list — see `load`.
 *
 * The list lives here rather than beside the renderer in `core/grid.ts` for the same reason
 * `SHELL_KEYS` does: `settings/store.ts` has to sanitise a stored value and
 * `ai/settings-apply.ts` a model's, and the store cannot import `core/grid.ts` at all — that
 * module reads `S` from the store, so the import would close a cycle.
 */
export const RES_STEPS = [128, 192, 256, 0];
/**
 * The bodies the face can sit in, and the vocabulary of the `head` setting.
 *
 * This list lives here rather than beside the drawings in `face/head-shell-art.ts` for one
 * reason: `settings/store.ts` has to sanitise a stored value and `ai/settings-apply.ts` has
 * to validate a model's, and neither of them may import the renderer to do it — `store.ts`
 * would close an import cycle (the shell reads `S`), and `settings-apply.ts` is evaluated by
 * `scripts/gen-catalogs.mjs` under DOM stubs, where anything that reaches for a canvas at
 * module scope takes a CI job down with it.
 *
 * `face/head-shell.ts` proves at compile time that these fifteen names and the art registry's
 * `ShellId` are the same fifteen, so the split cannot drift silently.
 *
 * The order is the order the settings panel shows: five robots, five animals, five beings.
 */
export const SHELL_KEYS = [
  'bot_classic', 'bot_visor', 'bot_dome', 'bot_boxy', 'bot_capsule',
  'cat', 'bear', 'bunny', 'fox', 'frog',
  'droplet', 'slime', 'star', 'ghost', 'cloud',
] as const;
export type ShellKey = (typeof SHELL_KEYS)[number];
/** `none` is the default and the pre-shell look: a bare face on the background. */
export type HeadKey = 'none' | ShellKey;
export const HEAD_KEYS = ['none', ...SHELL_KEYS] as const satisfies readonly HeadKey[];
export type ColorMode = 'standard' | 'custom' | 'emotion' | 'pixels' | 'off';
export type MemoryMode = 'full' | 'summary' | 'important' | 'off';
/**
 * browser = free Web Speech where it exists; server = /api/stt, billed, works anywhere;
 * hybrid = the free one, falling back to the paid one only when it stumbles
 */
export type SttEngine = 'auto' | 'browser' | 'server' | 'hybrid';
/** browser = the platform synthesiser, free and offline; server = /api/tts, billed */
export type TtsEngine = 'auto' | 'browser' | 'server';
/** how the reading trainer shows text; `auto` picks by age (reading/progression.ts) */
export type ReadMode = 'auto' | 'rsvp' | 'pacer';
export const READ_MODES = ['auto', 'rsvp', 'pacer'] as const satisfies readonly ReadMode[];
/** which shelf of the library to read; `auto` follows the interface language */
export type ReadLang = 'auto' | 'ru' | 'en';
export const READ_LANGS = ['auto', 'ru', 'en'] as const satisfies readonly ReadLang[];
/** `word` shows a reply one word at a time at the reading speed */
export type ReplyMode = 'type' | 'word';
export const REPLY_MODES = ['type', 'word'] as const satisfies readonly ReplyMode[];

export interface UserProfile {
  name: string;
  gender: string;
  age: string;
  /** '0-12' | '13-17' | '18-34' | '35-44' | '45-64' | '65+' | '' — the onboarding answer when no exact age was given; '35-64' on older installs */
  ageRange: string;
}

export interface Settings {
  // ---- display ----
  theme: ThemeKey;
  /** grid columns, one of `RES_STEPS`; 0 = MAX (no grid) */
  res: number;
  pix: PixShape;
  bg: boolean;
  scan: boolean;
  vin: boolean;
  glowMode: ColorMode;
  glowCustom: string;
  pixMode: ColorMode;
  pixCustom: string;
  textOverlay: boolean;
  fpsCap: number;

  // ---- typography & layout ----
  font: string;
  lang: string;
  txtScale: number;
  /**
   * Which reply-typography default this blob has been migrated to (see `load()` in store.ts).
   * Absent in anything saved before the Rubik default, which is how those blobs are found.
   */
  typeRev: number;
  /** Which round of changed defaults this blob has been migrated through (see `migrateFace` in store.ts). */
  faceRev: number;
  faceScale: number;
  split: boolean;
  textLife: number;
  hideText: boolean;

  // ---- face ----
  /**
   * The body drawn around the face — a robot casing, an animal, a shape. `none` is the
   * default and draws nothing at all.
   *
   * A shell is scenery, never a face: the eyes, brows, mouth, overlays, particles and speech
   * all keep working and are drawn on top of it. See face/head-shell.ts.
   */
  head: HeadKey;
  showBrows: boolean;
  showMouth: boolean;
  showBlush: boolean;
  headBob: boolean;
  /** random micro-emotions while nothing is happening */
  idleEmotes: boolean;
  /**
   * may Tomi speak first: local phrases, the occasional line of its own from the model after a
   * long idle, and a late-night nudge towards bed
   */
  proactive: boolean;
  /** doze off after a period of inactivity */
  autoSleep: boolean;

  // ---- living mode ----
  //
  // What Tomi does when nobody is talking to it. Three switches rather than one, because the
  // three behaviours answer three different objections: "it watches me", "stop taking over
  // the screen", and "sleep sooner / later than that".
  /**
   * The eyes follow the mouse cursor while nothing else has claimed them.
   *
   * The one behaviour in the living layer that some people will find uncomfortable rather
   * than charming, so it gets an honest switch — and it is also the switch you want before
   * recording the screen. Never applies to touch: see `behaviour/gaze.ts`.
   */
  pointerGaze: boolean;
  /**
   * Tomi may start something of its own in a real silence: a drawing, a thought, a record.
   *
   * Gates only the two rules that open a *screen*. The scripted acts stay under
   * `overlays`/`ovlActs`, which already own them.
   */
  selfActivity: boolean;
  /**
   * Minutes of nothing before Tomi falls asleep; 0 = auto.
   *
   * Auto is a draw made on every waking — five to fifteen minutes by day, and a fraction of
   * that after dark. A pinned value is exactly that value at any hour. `autoSleep` is still
   * the master switch: this only says *when*.
   */
  sleepDelay: number;
  /**
   * Check the weather every half hour and react to it. Uses geolocation only when the
   * permission is already granted; never prompts on its own.
   */
  senseWeather: boolean;
  /**
   * Now and then listen for ten seconds and react with the face only. Nothing is recorded,
   * stored or sent; the panel asks for the microphone when this is switched on.
   */
  senseSound: boolean;
  /**
   * Privacy switches, both off until the user says yes. Off means the device is never opened:
   * no getUserMedia, no recogniser, no server STT or vision call (platform/senses.ts).
   * Deliberately not in EXPORT_KEYS: importing a file must not turn a sensor on.
   */
  allowMic: boolean;
  allowCam: boolean;

  // ---- the overlay layer ----
  //
  // Props, wearables and weather drawn on top of whatever face is playing. One master switch
  // and three families, because the elements are not one kind of thing: "I like the glasses,
  // the rain is distracting" is a coherent preference. Which element belongs to which family
  // is derived from the catalogue rather than listed — see behaviour/overlay-families.ts.
  /** the layer at all; off takes the three families and the acts with it */
  overlays: boolean;
  /** worn on the body: glasses, headphones, a hat */
  ovlWorn: boolean;
  /** full-frame weather: rain, snow, sun, an umbrella */
  ovlWeather: boolean;
  /** everything else — a tear, a blush, a bulb, a thought bubble, music notes */
  ovlProps: boolean;
  /** scripted acts: a music break, sheltering from the rain, a thought that becomes an idea */
  ovlActs: boolean;

  // ---- reading ----
  /**
   * The reading base, words per minute; 0 = not set yet, use the age default. The trainer's
   * progression writes it, and so may the person and the model — it is the only copy on the
   * client, and the server's `base_wpm` is synced from it (reading/progress.ts).
   */
  readWpm: number;
  readMode: ReadMode;
  /** automatic progression; off = the base moves only by hand */
  readAuto: boolean;
  readLang: ReadLang;
  replyMode: ReplyMode;

  // ---- behaviour ----
  soundsOn: boolean;
  cmdOn: boolean;
  voiceOn: boolean;
  /** provider key → chosen voice; `browser` holds a voiceURI from the platform synthesiser */
  voices: Record<string, string>;
  sttEngine: SttEngine;
  ttsEngine: TtsEngine;

  // ---- memory & profile ----
  memory: string[];
  user: UserProfile;
  onboarded: boolean;
  /** the first-run tour has been offered once and never comes back */
  toured: boolean;
  userProfile: string;
  persona: PersonaKey;
  /** carried across reloads with the time away decayed out — see behaviour/affect.ts */
  affect: { valence: number; arousal: number; at: number } | null;
  /** the calendar day of the last morning greeting — one per day is a ritual, two is a glitch */
  lastHello: string;
  /** the last open-promise fact already mentioned, so it is never brought up twice */
  lastLoopFact: number;
  /** the calendar day a birthday or holiday was last acknowledged — one occasion per day */
  lastOccasion: string;

  // ---- AI ----
  provider: ProviderKey;
  temp: number;
  topK: number;
  topP: number;
  sysOverride: string;
  models: Record<string, string>;

  // ---- backend ----
  backendUrl: string;
  /** route AI calls through the backend proxy; keys never touch the browser */
  useBackend: boolean;
  authToken: string;
  authEmail: string;
  memMode: MemoryMode;
  /**
   * Escape hatch: call provider APIs straight from the browser with keys held in
   * localStorage. Insecure — any XSS or a shared device leaks the key. Off by default,
   * refuses to engage on a non-localhost origin.
   */
  devDirectKeys: boolean;
  keys: Record<string, string>;
}
