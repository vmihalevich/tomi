import { app } from '@/app/state';
import { battery } from '@/platform/battery';
import { apiFailStreak } from '@/ai/backend';
import { WEATHER_TRAITS, type WeatherCode } from '@/i18n/weather';
/**
 * The scene layer's own channel.
 *
 * Imported from the leaf module rather than through the `@/scenes` barrel, which is what
 * keeps this cycle-free: `scenes/signals.ts` imports nothing from `@/behaviour` by design
 * (its header says so), while the barrel pulls in every scene and several of those reach
 * back here through `scenes/face-link.ts`. The direction of the channel is scenes-publish /
 * behaviour-reads, so nothing has to be pushed the other way.
 */
import { sceneSignals } from '@/scenes/signals';
import { affect } from './affect';
import { shapeOfTurn, turnShape, type TurnShape } from './conversation';

/**
 * Everything the bot can notice without asking anybody anything.
 *
 * This is the input side of behaving autonomously, and its defining constraint is in the
 * note at the top of proactive.ts: initiative must not cost the user credits. So nothing
 * here reaches a model — it is the clock, the weather, which screen is up, whether someone
 * is typing, how the last few requests went, the shape of what was just said, and the mood
 * that all of that has already produced. Free, offline where possible, and useless to
 * anybody trying to talk it into something.
 *
 * One shared mutable object, refreshed once a frame. A fresh object per frame would be
 * 60 allocations a second for a struct that nothing keeps.
 */

export interface Signals {
  now: number;
  /** local hour, 0-23 */
  hour: number;
  night: boolean;
  morning: boolean;
  evening: boolean;
  /** 0 Sunday … 6 Saturday. A Tuesday afternoon is not a Sunday afternoon */
  dow: number;
  weekend: boolean;

  /** since the last pointer, key or typing event */
  idleMs: number;
  /**
   * ms since the pointer last *moved*; `Infinity` before it ever has.
   *
   * Deliberately a separate number from `idleMs`, which counts clicks and keys only. "Sitting
   * at the machine and touching nothing" was not expressible before, and the two must stay
   * apart for a reason written out in `behaviour/gaze.ts`: a mouse on a desk twitches, so
   * folding this into `idleMs` would mean a bot with a mouse plugged in never sleeps.
   * Published by `gaze.ts`, which owns the listener.
   */
  pointerMs: number;
  /** since the last message either way — a conversation that trailed off */
  quietMs: number;
  /** since this page was opened: a five-hour sitting is not a fresh visit */
  sessionMs: number;
  /** since the content scene last changed — how long this screen has been up */
  sceneMs: number;
  /**
   * How long the tab was hidden before the stretch of visibility it is in now, and whether
   * that absence was long enough to be worth noticing. `returning` decays on its own after
   * a minute, so a rule can read it without having to be first.
   */
  awayMs: number;
  returning: boolean;

  typing: boolean;
  busy: boolean;
  speaking: boolean;
  voiceMode: boolean;
  chatActive: boolean;
  onboarding: boolean;
  visible: boolean;
  /**
   * The window has keyboard focus.
   *
   * Different from `visible` and the difference is the useful part: a tab on a second
   * monitor is visible and unfocused for hours, and something that reacts to a person who
   * is demonstrably looking elsewhere is talking to itself.
   */
  focused: boolean;
  /** scene id, or 'face' when the face has the screen to itself */
  scene: string;
  onFace: boolean;

  // ---- what the content zone is doing ----
  //
  // Read straight off `scenes/signals.ts`, which was built for this layer and had no reader
  // outside `src/scenes/` at all. Only the fields a rule or the activity scheduler actually
  // decides with are copied — the test the scene channel sets for itself is "name the
  // decision it informs", and it applies in this direction too.
  /**
   * Who put the current screen up.
   *
   * The difference the whole activity scheduler rests on: a screen the person asked for is
   * theirs and anything done on top of it is an interruption, a screen Tomi started for
   * itself is Tomi's to end.
   */
  sceneBy: 'user' | 'model' | 'self';
  /** the self-started activity now running, or null. Never non-null for a user's screen */
  activity: string | null;
  /**
   * The scene says it is mid-something the person is waiting on — a countdown running, a
   * hand of a game in play. Nothing attention-seeking should land on top of it.
   */
  sceneBusy: boolean;
  /** the scene reached its own end and is now only being looked at */
  sceneDone: boolean;
  /**
   * Within forty minutes either side of sunrise or sunset, from the sun times computed for
   * the reading's own coordinates — right in December in Vilnius and in June in Lisbon,
   * where an hour range is wrong in both. A good moment to go and look at the sky.
   */
  goldenHour: boolean;

  /** the browser believes it has a network. False is a fact worth showing, not hiding */
  online: boolean;
  /** metered, or 2g/3g: a moment to be still rather than to poll anything */
  slowNet: boolean;

  weather: WeatherCode | null;
  isDay: boolean;
  tempC: number | null;
  /** metres per second, straight off the same reading the widget shows */
  windMs: number | null;
  /** derived from `tempC`, so a rule does not repeat the thresholds */
  cold: boolean;
  hot: boolean;
  /** derived from `windMs`, same reason */
  windy: boolean;

  valence: number;
  arousal: number;

  /** consecutive failed backend calls — a bot that keeps getting refused should look it */
  failures: number;
  /** taps in the last few seconds: one is attention, five is prodding */
  taps: number;
  /** taps in the last minute: being played with, which is a different thing from prodded */
  tapsMinute: number;
  batteryLow: boolean;
  charging: boolean;
  /**
   * The reader asked their system for less movement.
   *
   * Honoured by going quieter rather than by going still: `prefers-reduced-motion` is about
   * motion sickness and distraction, and a companion that answers it by freezing solid is
   * as much of a failure as one that ignores it.
   */
  calm: boolean;

  // ---- the shape of what was just said ----
  /** user turns this session */
  turns: number;
  /** characters in the last user message; 0 before anybody has said anything */
  lastUserLen: number;
  lastUserWords: number;
  lastWasQuestion: boolean;
  /** they have asked something close to this already — a sign the last answer missed */
  repeatedQuestion: boolean;
  /** the last turn was dictated rather than typed */
  lastWasVoice: boolean;
  /** since the subject last visibly changed */
  topicMs: number;
  /** the last turn changed the subject */
  topicShift: boolean;

  // ---- what local memory is holding ----
  /** an unfinished promise is on file and has not been brought up yet */
  openPromise: boolean;
  /** today is a birthday or a holiday the calendar knows about */
  occasion: boolean;
}

export const signals: Signals = {
  now: 0, hour: 12, night: false, morning: false, evening: false, dow: 1, weekend: false,
  idleMs: 0, pointerMs: Infinity, quietMs: 0, sessionMs: 0, sceneMs: 0, awayMs: 0,
  returning: false,
  typing: false, busy: false, speaking: false, voiceMode: false, chatActive: false,
  onboarding: false, visible: true, focused: true, scene: 'face', onFace: true,
  sceneBy: 'user', activity: null, sceneBusy: false, sceneDone: false, goldenHour: false,
  online: true, slowNet: false,
  weather: null, isDay: true, tempC: null, windMs: null, cold: false, hot: false, windy: false,
  valence: 0, arousal: 0.25,
  failures: 0, taps: 0, tapsMinute: 0, batteryLow: false, charging: false, calm: false,
  turns: 0, lastUserLen: 0, lastUserWords: 0, lastWasQuestion: false,
  repeatedQuestion: false, lastWasVoice: false, topicMs: 0, topicShift: false,
  openPromise: false, occasion: false,
};

// ---- what the rest of the app tells us ----

const bootAt = performance.now();

let typingUntil = 0;
let lastTurn = bootAt;
let tapTimes: number[] = [];

/** Someone is writing. Held for a few seconds so a burst of keys is one continuous signal. */
export function noteTyping(): void {
  typingUntil = performance.now() + 3500;
}

/**
 * The live answer, not the once-per-refresh copy.
 *
 * `signals.typing` is written by `refreshSignals`, which runs twice a second — fine for a
 * rule, and not fine for the gaze, which has to let go of the cursor on the *first*
 * keystroke rather than up to half a second later. Same number, read at the caller's cadence.
 */
export const typingNow = (): boolean => performance.now() < typingUntil;

/**
 * How long since the pointer moved, published by `behaviour/gaze.ts`.
 *
 * Pushed in rather than pulled out for the same reason as the memory cues below: the
 * listener and the freshness stamp belong to the one module that owns `gz`, and a second
 * `pointermove` subscription here would be a second answer to the same question.
 */
export function publishPointerIdle(ms: number): void {
  signals.pointerMs = ms;
}

/** A message went either way. Resets the "this conversation trailed off" clock. */
export function noteTurn(): void {
  lastTurn = performance.now();
}

function noteTap(): void {
  const now = performance.now();
  tapTimes.push(now);
  // a minute of taps at the rate a person can actually tap; older ones are of no interest
  if (tapTimes.length > 120) tapTimes = tapTimes.slice(-120);
}

/**
 * The user said something. Called from ai/client.ts, which is the one funnel a user turn
 * goes through — the same argument as `apiFailStreak` being counted inside `api()`.
 *
 * Nothing is stored beyond a short ring of normalised token sets (see conversation.ts):
 * this is for deciding what the face does next, not a second transcript.
 */
export function noteUserTurn(text: string, opts: { voice?: boolean } = {}): void {
  // sent: there is nothing being written any more
  typingUntil = 0;
  noteTurn();
  shapeOfTurn(text, opts.voice === true, performance.now());
}

// ---- what local memory is holding ----
//
// Published rather than read: the facts arrive over one authenticated GET in proactive.ts
// and there is no reason for a second copy of that request to live here. Neither flag ever
// reaches a model — see the note at the top of proactive.ts.

/** An unfinished promise / a day worth mentioning. Both local, both free, both optional. */
export function publishMemoryCues(cues: { openPromise?: boolean; occasion?: boolean }): void {
  if (cues.openPromise !== undefined) signals.openPromise = cues.openPromise;
  if (cues.occasion !== undefined) signals.occasion = cues.occasion;
}

// ---- presence ----

let hiddenAt = 0;
let backAt = 0;
let awayMs = 0;
let focused = true;
let online = true;
let calm = false;

/** Scene changes are noticed by comparison rather than by a hook, so nothing has to call us. */
let lastScene = app.scene;
let sceneAt = bootAt;

// ---- the weather ----
//
// Not fetched here. `scenes/weather-source.ts` is the single owner: primed once at boot from
// `scenes/index.ts`, refreshed every fifteen minutes while the tab is visible and on
// `visibilitychange`, and it calls `publishWeather` at the end of every successful read.
//
// This module used to run a quarter-hour poll of its own against the same route, which was
// two requests for one fact and, at boot, a race — `wxNext` started at 0, so it fired on the
// first frame, before the shared fetch could resolve and park it. The poll is gone; the
// setter stays, because somebody has to be told.

/** Feed the weather in from the scene layer, which owns the request. */
export function publishWeather(
  code: WeatherCode,
  isDay: boolean,
  tempC: number | null,
  windMs: number | null = null,
): void {
  // the backend may learn a sky this build has no row for; unknown reads as no weather at all
  signals.weather = Object.hasOwn(WEATHER_TRAITS, code) ? code : null;
  signals.isDay = isDay;
  signals.tempC = tempC;
  signals.windMs = windMs;
}

// ---- the network ----

interface NetInfo {
  effectiveType?: string;
  saveData?: boolean;
  addEventListener?: (t: string, fn: () => void) => void;
}

const SLOW_TYPES = ['slow-2g', '2g', '3g'];

function netInfo(): NetInfo | undefined {
  return (navigator as Navigator & { connection?: NetInfo }).connection;
}

function readNet(): void {
  const c = netInfo();
  signals.slowNet = Boolean(c && (c.saveData === true || SLOW_TYPES.includes(c.effectiveType ?? '')));
}

// ---- the refresh ----

export function refreshSignals(now: number, idleMs: number): Signals {
  const d = new Date();
  const h = d.getHours();
  const a = affect();
  const shape: TurnShape = turnShape();

  signals.now = now;
  signals.hour = h;
  signals.night = h >= 22 || h < 6;
  signals.morning = h >= 6 && h < 11;
  signals.evening = h >= 19 && h < 23;
  signals.dow = d.getDay();
  signals.weekend = signals.dow === 0 || signals.dow === 6;

  signals.idleMs = idleMs;
  signals.quietMs = now - lastTurn;
  signals.sessionMs = now - bootAt;

  if (app.scene !== lastScene) {
    lastScene = app.scene;
    sceneAt = now;
  }
  signals.sceneMs = now - sceneAt;

  signals.awayMs = awayMs;
  // a welcome that is still being offered ten minutes after the person came back is not a
  // welcome; the raw `awayMs` stays readable for anything that wants the number itself
  signals.returning = awayMs > 60_000 && backAt > 0 && now - backAt < 60_000;

  signals.typing = now < typingUntil;
  signals.busy = app.busy;
  signals.speaking = app.speaking;
  signals.voiceMode = app.voiceMode;
  signals.chatActive = app.chatActive;
  signals.onboarding = app.onboarding;
  signals.visible = !document.hidden;
  signals.focused = focused && !document.hidden;
  signals.scene = app.scene;
  signals.onFace = app.scene === 'face';

  signals.sceneBy = sceneSignals.by;
  signals.activity = sceneSignals.activity;
  signals.sceneBusy = sceneSignals.busy;
  signals.sceneDone = sceneSignals.done;
  signals.goldenHour = sceneSignals.goldenHour;

  signals.online = online;

  signals.cold = signals.tempC !== null && signals.tempC <= 2;
  signals.hot = signals.tempC !== null && signals.tempC >= 29;
  // Beaufort 5: the point at which loose things start moving and an umbrella stops being
  // useful. Below it "being blown about" would be a claim the weather does not support.
  signals.windy = signals.windMs !== null && signals.windMs >= 8;

  signals.valence = a.valence;
  signals.arousal = a.arousal;
  signals.failures = apiFailStreak();
  signals.calm = calm;

  // taps inside the last four seconds; older ones are dropped rather than decayed, because
  // "being prodded" is about rate and nothing else
  let taps = 0;
  let minute = 0;
  for (let i = tapTimes.length - 1; i >= 0; i--) {
    const age = now - tapTimes[i];
    if (age < 4000) taps++;
    if (age < 60_000) minute++;
    else break;
  }
  signals.taps = taps;
  signals.tapsMinute = minute;

  signals.turns = shape.turns;
  signals.lastUserLen = shape.chars;
  signals.lastUserWords = shape.words;
  signals.lastWasQuestion = shape.question;
  signals.repeatedQuestion = shape.repeated;
  signals.lastWasVoice = shape.voice;
  signals.topicMs = shape.topicAt ? now - shape.topicAt : 0;
  // "the subject just changed" is about the last turn, not about the last hour
  signals.topicShift = shape.shifted && now - shape.at < 30_000;

  signals.batteryLow = battery.level >= 0 && battery.level < 0.15 && !battery.charging;
  signals.charging = battery.charging;

  return signals;
}

export function initSignals(): void {
  addEventListener('pointerdown', noteTap, { passive: true });

  // Visibility is tracked here as well as in index.ts on purpose: that handler greets the
  // user, this one only measures, and folding the measurement into the greeting would mean
  // the number stops existing the day somebody decides not to greet.
  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (document.hidden) {
      hiddenAt = now;
      return;
    }
    awayMs = hiddenAt ? now - hiddenAt : 0;
    backAt = now;
    hiddenAt = 0;
  });

  focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  addEventListener('focus', () => (focused = true));
  addEventListener('blur', () => (focused = false));

  online = navigator.onLine !== false;
  addEventListener('online', () => (online = true));
  addEventListener('offline', () => (online = false));

  readNet();
  netInfo()?.addEventListener?.('change', readNet);

  try {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    calm = mq.matches;
    mq.addEventListener('change', (e) => (calm = e.matches));
  } catch {
    /* an engine without matchMedia has no opinion, and neither do we */
  }
}
