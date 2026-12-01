import type { WeatherCode } from '@/i18n/weather';
import type { SceneKind } from './registry';

/**
 * What the scene layer knows and the behaviour layer wants.
 *
 * `behaviour/signals.ts` already collects everything the bot can notice for free — the
 * clock, the battery, whether someone is typing — but of the content zone it knew exactly
 * one thing: the scene's id. So a rule could say "not on the face" and nothing more. It
 * could not tell a game being played from a screensaver left running, a countdown from a
 * finished one, or a match won from a match lost, and the weather it did know it fetched
 * for itself on a second timer against the same route the weather widget was already
 * polling.
 *
 * This is that channel, and the direction is deliberate: scenes publish, behaviour reads.
 * Nothing here imports `@/behaviour`, so the file stays a leaf and there is no cycle
 * between the arbiter and the things it arbitrates over. The face is still claimed through
 * `scenes/face-link.ts` and nowhere else — publishing a signal must never *be* a way to
 * move the face, or the priority chain would have found its seventh writer.
 *
 * One shared mutable object, mutated in place. A fresh object per publication would be an
 * allocation on a path a game touches every tap.
 *
 * ## The contract, for whoever reads this
 *
 * As of this pass there is **no consumer outside `src/scenes/`**. The living-mode layer in
 * the next wave is the first, so the surface below was pruned to what an idle-behaviour
 * layer actually decides with, and a field that had no reader and no answer to "who would
 * ask this" was removed rather than left warm. If you are adding a field, the test is the
 * same: name the decision it informs.
 *
 * Three cadences, and they are not interchangeable:
 *
 * - **On the scene change**, synchronously, from the registry hook: `id`, `kind`, `by`,
 *   `activity`, `ambient`, the four `lastExit*` fields, and the reset of everything
 *   per-scene. A consumer sampling at its own rate never misses these, because they are
 *   states rather than events.
 * - **Once a second**, from `scenes/autoreturn.ts`'s clock, and only while a scene is up:
 *   `dwellMs`, `sinceTapMs`, `busy`. So `dwellMs` can be up to a second stale, and `busy`
 *   is published even while the scene is not being drawn — a hidden tab, or a reply covering
 *   the content zone. That is deliberate: it is the one field here worth acting on when
 *   nothing is rendering.
 * - **Per frame, from the scene's draw path**: `progress`, `audio`. These stop updating the
 *   moment the scene stops being drawn, so treat a stale `progress` as "unknown" rather than
 *   as "stalled".
 *
 * Plus `moment`/`momentAt`, written the instant something happens (see `SceneMoment`), and
 * the sky block, written when a fetch lands (see `publishSky`).
 *
 * What a consumer may **not** assume: that `id` names a registered scene (it is `'face'`
 * whenever the content zone is empty), that `progress` is meaningful (−1 means the scene has
 * no arc), or that `moment` is recent (it is never cleared — compare `momentAt`).
 */

/**
 * A notable instant. Not a state — a thing that just happened, with a timestamp, so a rule
 * running at its own cadence can decide for itself whether it is still news.
 *
 * A moment is never cleared, because clearing it would make it a queue, and a queue read
 * twice a second by one consumer either drops events or grows. `momentAt` is the whole
 * mechanism: `signals.momentAt > lastSeen` is "something new", `now - momentAt < 4000` is
 * "just now".
 */
type SceneMoment =
  /** a game against Tomi finished — from the user's side, so `win` means the user won */
  | 'win'
  | 'loss'
  | 'draw'
  /** the user got further than before: a longer sequence, a faster reaction */
  | 'level_up'
  /** a fumble the round survives — a wrong tile, a false start */
  | 'mistake'
  /** a countdown reached zero, or a pomodoro changed phase */
  | 'alarm'
  /** a new track started in the player */
  | 'track'
  /** dice came to rest */
  | 'roll'
  /** doubles, a perfect reaction, a maxed streak — worth a face */
  | 'jackpot'
  /** the bonsai put out new growth */
  | 'grew'
  /** the aquarium was fed */
  | 'feed'
  /**
   * A self-started activity reached its own end: the drawing is finished, the thought
   * landed, the record ran out. The one moment the idle layer needs, because "it stopped
   * because it was done" and "it stopped because you closed it" have to look different.
   */
  | 'done'
  /** a thought came together — the thinking scene's own small event */
  | 'idea'
  /** the sky reading changed to a different condition */
  | 'weather'
  /** the breathing pacer turned */
  | 'inhale'
  | 'exhale';

/** Who put the current scene on screen. */
export type SceneOpener =
  /** the person asked for it — a tap in the abilities list, a slash command */
  | 'user'
  /** the model asked for it inside a reply */
  | 'model'
  /** the bot started it by itself while nobody was talking to it */
  | 'self';

/** How the previous scene ended. */
type SceneExit =
  /** it ran out its own arc — the drawing finished, the countdown rang */
  | 'done'
  /** something else took the screen while it was still mid-way */
  | 'left';

interface SceneSignals {
  /** active scene id; 'face' when the content zone is empty. Set on every scene change */
  id: string;
  /** kind of the active scene; 'face' when there is none */
  kind: SceneKind | 'face';
  /**
   * ms since the active scene was entered, 0 on 'face'.
   *
   * Advanced by the once-a-second clock, so it is up to a second behind, and it is not a
   * frame counter — it keeps running in a hidden tab, which is what makes it usable for
   * "this has been up long enough".
   */
  dwellMs: number;
  /**
   * Who opened it.
   *
   * The difference the idle layer lives on: a screen the person asked for is theirs, and
   * anything the bot does on top of it is an interruption. A screen the bot started for
   * itself is the bot's own, and it may end it whenever it likes.
   */
  by: SceneOpener;
  /**
   * The self-started activity now running, or null.
   *
   * Equal to `id` while `by === 'self'` and the scene is one of `ACTIVITIES`; null the
   * moment the person opens anything themselves. See `scenes/activities.ts`.
   */
  activity: string | null;

  /**
   * Taps inside the content frame since this scene was entered.
   *
   * Counted by the registry's tap wrapper, so a scene cannot forget to report one and a tap
   * outside the content rect never counts. `taps === 0 && dwellMs > 30_000` is the clearest
   * "being watched, not used" reading on this channel.
   */
  taps: number;
  /** the user has touched this scene at least once — watching is not playing */
  interacted: boolean;
  /**
   * ms since the last tap inside the scene; `Infinity` when it has never been tapped.
   *
   * Advanced by the once-a-second clock, and it counts taps *in the content zone only* — a
   * person typing in the chat is present without ever appearing here, so
   * `behaviour/signals.ts`'s own `idleMs` is the field that answers "is anybody there".
   */
  sinceTapMs: number;

  /**
   * The scene is mid-something the user would not want interrupted: a countdown running, a
   * track playing, a hand of a game in play. The auto-return honours it, and so should any
   * rule that was thinking of doing something attention-seeking.
   */
  busy: boolean;
  /**
   * Nothing to do here — an ambient screen, safe to daydream over.
   *
   * Purely `kind === 'screen'`, decided on entry. A statement about the *category*, not
   * about the moment: an aquarium is ambient even while you are feeding it.
   */
  ambient: boolean;
  /**
   * How far through its own arc the scene is, 0..1 — or −1 for a scene with no arc at all.
   *
   * Only the scenes that genuinely end have one: a drawing being drawn, a countdown, a
   * record playing, a tree growing. A clock is never 40% done, and saying it was would
   * invite a rule to congratulate it.
   */
  progress: number;
  /**
   * The scene finished and is now just being looked at.
   *
   * `busy` false and `done` true is the only combination that means "it is over": `busy`
   * alone cannot say it, because a scene that never started is also not busy.
   */
  done: boolean;

  /**
   * How the *previous* scene ended, so a consumer can react after the screen has changed.
   *
   * `'done'` when the scene had reported `noteSceneDone()` before it was left, `'left'`
   * otherwise; null until the first scene has been closed. Written during the scene change,
   * so it is already correct by the time `id` reads `'face'` again — which is the point,
   * since "the drawing finished" and "you closed the drawing" otherwise arrive identically.
   */
  lastExit: SceneExit | null;
  lastExitScene: string;
  /** `performance.now()` of that exit */
  lastExitAt: number;
  /** how long the previous scene was up, in ms */
  lastDwellMs: number;

  /** the last notable instant, never cleared — always read it against `momentAt` */
  moment: SceneMoment | null;
  /** `performance.now()` of that moment; `-Infinity` before the first one */
  momentAt: number;
  /** the scene the moment came from, which may no longer be the active one */
  momentScene: string;

  /**
   * Session tally, from the user's side. Outlives the scene it was earned in; reset only by
   * a reload.
   *
   * A **level**, not an event, and the distinction is load-bearing: T4's own harness found
   * that treating a level as a trigger produced three hundred stricken faces in one run,
   * because a level is true on every tick. Use it to colour a decision the `win`/`loss`
   * moments have already triggered — "the third loss in a row" — never as the trigger.
   */
  wins: number;
  losses: number;
  draws: number;

  /**
   * 0..1 smoothed loudness the scene is producing, attack-fast and release-slow.
   *
   * Only ever non-zero for **real** sound: the microphone equaliser while the mic is open,
   * and the local-file player while a track is actually decoding. The scenes that animate
   * music without playing any — the equaliser's demo fallback and the whole of `vinyl` —
   * deliberately do not publish here, because a consumer reading this is entitled to assume
   * there is something to hear.
   *
   * Updated every frame while a publisher is drawing, and reset to 0 on any scene change.
   * A consumer may assume `audio > 0` means "audible right now", and may not assume the
   * converse — a paused player is silent and still `busy`.
   */
  audio: number;

  // ---- the sky, fetched once by the scene layer and shared ----
  //
  // Written by `publishSky` when a fetch lands: at boot, then every fifteen minutes while
  // the tab is visible, plus whenever a weather scene is opened. `null` genuinely means "we
  // cannot see the sky" — no reading is ever invented — so a consumer that falls through on
  // null is behaving correctly rather than degrading.
  //
  // `WEATHER_TRAITS` in `@/i18n/weather` is the row that says what a condition *means*:
  // which element to wear, expression tags, a mood nudge, a light level, a severity. Read it
  // from there rather than re-deriving anything from the code.
  /** the condition, or null when there is no current reading */
  weather: WeatherCode | null;
  /** what the provider said about daylight at the reading's own coordinates */
  isDay: boolean;
  tempC: number | null;
  /**
   * `performance.now()` of the last time `weather` became a *different* condition;
   * `-Infinity` until the second distinct reading. A refresh returning the same sky does not
   * touch it, so `now - weatherChangedAt` is "how long it has been like this".
   */
  weatherChangedAt: number;
  /**
   * Minutes to the next sun event, or minus the minutes since it just passed; null when the
   * place is unknown. Computed on the device from the reading's coordinates — no request.
   */
  sunMinutes: number | null;
  sunEvent: 'sunrise' | 'sunset' | null;
  /**
   * Within forty minutes either side of a sun event — the derived form of `sunMinutes`, and
   * the single most useful fact about the time of day for anything choosing what to do.
   * `scenes/activities.ts` weights the window scene on it.
   */
  goldenHour: boolean;
}

export const sceneSignals: SceneSignals = {
  id: 'face',
  kind: 'face',
  dwellMs: 0,
  by: 'user',
  activity: null,
  taps: 0,
  interacted: false,
  sinceTapMs: Infinity,
  busy: false,
  ambient: false,
  progress: -1,
  done: false,
  lastExit: null,
  lastExitScene: '',
  lastExitAt: -Infinity,
  lastDwellMs: 0,
  moment: null,
  momentAt: -Infinity,
  momentScene: '',
  wins: 0,
  losses: 0,
  draws: 0,
  audio: 0,
  weather: null,
  isDay: true,
  tempC: null,
  weatherChangedAt: -Infinity,
  sunMinutes: null,
  sunEvent: null,
  goldenHour: false,
};

// ---- what the registry tells us ---------------------------------------------------------

let enteredAt = 0;
let lastTapAt = -Infinity;

/**
 * Called by the registry on every scene change. Nothing else may call it.
 *
 * `by` comes from `showScene`, which is the only caller of `setScene`, so the opener and the
 * scene it opened can never disagree — the alternative was a second setter that could be
 * called out of order with this one.
 */
export function noteSceneEnter(id: string, kind: SceneKind | 'face', by: SceneOpener): void {
  const now = performance.now();

  // How the scene that is leaving ended. Recorded here rather than in an `exit` hook of its
  // own because the fact worth publishing is a comparison — did it get to the end of its own
  // arc? — and this is the moment both halves of it are still known.
  if (sceneSignals.id !== 'face') {
    sceneSignals.lastExit = sceneSignals.done ? 'done' : 'left';
    sceneSignals.lastExitScene = sceneSignals.id;
    sceneSignals.lastExitAt = now;
    sceneSignals.lastDwellMs = now - enteredAt;
  }

  sceneSignals.id = id;
  sceneSignals.kind = kind;
  sceneSignals.by = by;
  sceneSignals.activity = by === 'self' && id !== 'face' ? id : null;
  enteredAt = now;
  sceneSignals.dwellMs = 0;
  sceneSignals.taps = 0;
  sceneSignals.interacted = false;
  sceneSignals.sinceTapMs = Infinity;
  lastTapAt = -Infinity;
  sceneSignals.busy = false;
  sceneSignals.ambient = kind === 'screen';
  sceneSignals.progress = -1;
  sceneSignals.done = false;
  // the audio belongs to the scene that was making it
  sceneSignals.audio = 0;
}

/** A tap that landed inside the content zone, before the scene decided what to do with it. */
export function noteSceneTap(): void {
  if (sceneSignals.id === 'face') return;
  lastTapAt = performance.now();
  sceneSignals.taps++;
  sceneSignals.interacted = true;
  sceneSignals.sinceTapMs = 0;
}

/** The scene says whether it is mid-something. Cheap enough to set every frame. */
export function setSceneBusy(busy: boolean): void {
  sceneSignals.busy = busy;
}

/** How far through its arc the scene is, 0..1. Safe to call every frame. */
export function setSceneProgress(p: number): void {
  sceneSignals.progress = p < 0 ? 0 : p > 1 ? 1 : p;
}

/**
 * The scene reached its own end.
 *
 * Idempotent, and it fires the `done` moment exactly once — a scene that called this from
 * its draw path (which is the natural place to notice the last stroke) would otherwise
 * report a finished drawing sixty times a second.
 */
export function noteSceneDone(): void {
  if (sceneSignals.done) return;
  sceneSignals.done = true;
  sceneSignals.progress = 1;
  noteSceneMoment('done');
}

/**
 * Report a notable instant.
 *
 * `win` / `loss` / `draw` also move the session tally, which is the one piece of state here
 * that outlives the scene: coming back to a game you lost three times is a different
 * situation from opening it for the first time, and it is the kind of thing a companion
 * ought to know.
 */
export function noteSceneMoment(m: SceneMoment): void {
  sceneSignals.moment = m;
  sceneSignals.momentAt = performance.now();
  sceneSignals.momentScene = sceneSignals.id;
  if (m === 'win') sceneSignals.wins++;
  else if (m === 'loss') sceneSignals.losses++;
  else if (m === 'draw') sceneSignals.draws++;
}

/**
 * Publish the loudness a scene is producing.
 *
 * `level` is the current frame's amplitude, 0..1. The smoothing is done here rather than by
 * each caller, so the equaliser and the player agree on what "loud" means and a consumer
 * gets the same shape from either.
 *
 * This used to also derive a `beat` envelope. It had no reader — nothing outside this folder
 * consumed the channel at all — and a field nobody reads is a field nobody maintains, so it
 * is gone rather than kept warm on the chance somebody wants a head-bob later. It was three
 * lines (a rise above the running level, decayed), and the right time to write it again is
 * when something is bobbing.
 */
export function publishSceneAudio(level: number, dt: number): void {
  const v = level < 0 ? 0 : level > 1 ? 1 : level;
  const k = v > sceneSignals.audio ? 14 : 3.2; // attack fast, release slow
  sceneSignals.audio += (v - sceneSignals.audio) * (1 - Math.exp(-k * dt));
}

/** Silence, immediately — a track paused, the mic released. */
export function clearSceneAudio(): void {
  sceneSignals.audio = 0;
}

// ---- the sky ----------------------------------------------------------------------------

interface SkyReading {
  code: WeatherCode;
  isDay: boolean;
  tempC: number | null;
  /** minutes to the next sun event, and which one; null when the place is unknown */
  sunMinutes: number | null;
  sunEvent: 'sunrise' | 'sunset' | null;
}

/**
 * The one place the sky enters the behaviour layer.
 *
 * `behaviour/signals.ts` used to poll `/api/weather` on a timer of its own while the weather
 * widget polled the same route on another — two requests for one fact, and the two copies
 * free to disagree about what the sky was doing. The widget's fetch is now the only one, and
 * this is where it lands.
 */
export function publishSky(r: SkyReading): void {
  if (r.code !== sceneSignals.weather) {
    sceneSignals.weatherChangedAt = performance.now();
    // a changed sky is worth a look even when the widget is not on screen
    if (sceneSignals.weather !== null) noteSceneMoment('weather');
  }
  sceneSignals.weather = r.code;
  sceneSignals.isDay = r.isDay;
  sceneSignals.tempC = r.tempC;
  sceneSignals.sunMinutes = r.sunMinutes;
  sceneSignals.sunEvent = r.sunEvent;
  sceneSignals.goldenHour = r.sunMinutes !== null && Math.abs(r.sunMinutes) <= 40;
}

// ---- the refresh ------------------------------------------------------------------------

/**
 * Advance the clocks. Called from the scene layer's own second-resolution timer, not from
 * the frame — nothing here changes faster than a second, and the frame budget belongs to
 * the face.
 */
export function tickSceneSignals(now: number): void {
  if (sceneSignals.id === 'face') {
    sceneSignals.dwellMs = 0;
    return;
  }
  sceneSignals.dwellMs = now - enteredAt;
  sceneSignals.sinceTapMs = lastTapAt === -Infinity ? Infinity : now - lastTapAt;
}
