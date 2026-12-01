import type { OverlayId } from '@/face/overlay-types';
import { WEATHER_TRAITS, weatherOverlay } from '@/i18n/weather';
import { PRIORITY } from './priority';
import type { Signals } from './signals';

/**
 * When the bot decides, on its own, to show something.
 *
 * One table, read by autonomous.ts. It is data and lives apart from the engine that reads it
 * for the ordinary reason — a scoring loop and forty situations in one file is a file nobody
 * re-reads — and for a second one: this is the part of the project most likely to be argued
 * with. A rule is one line of condition and five numbers, so "the bot yawns too much in the
 * afternoon" is a change to one visible number rather than an archaeology expedition.
 *
 * ## What a rule may ask for
 *
 * Never a face by name, and never an act by name. A rule asks for *tags* and the pools decide
 * (expressions.ts, acts.ts), which is what keeps this table from going stale as the face and
 * choreography catalogues grow: `tags: ['tired']` reaches whatever "tired" means today. The
 * two exceptions are `overlays`, which are named because a specific prop is the point of the
 * rule, and are typed so that a prop removed from the catalogue is a compile error rather
 * than a silent nothing.
 *
 * ## Scores, and why they are not priorities
 *
 * `score` decides which rule *wants it more* — it is an argument between the rules and never
 * leaves this layer. `priority` is where the winner's claim enters the arbiter, and it is
 * only ever `spontaneous` or `idle`: the whole point of the ladder is that nothing here can
 * take the face from the model, from a reaction to the person, from a scene or from sleep.
 * A rule that returns 90 has not become important; it has only become the most interesting
 * thing the bot noticed by itself.
 *
 * `spontaneous` is for a reaction to something that just happened and would look absurd
 * arriving late. `idle` is for everything the bot does to fill a silence.
 */

/**
 * A number, or a draw made afresh on every firing.
 *
 * A fixed cooldown plus a weighted draw still leaves a floor you can feel: something on a
 * ten-minute cooldown reads as a ten-minute habit however random the choice above it. Drawing
 * the cooldown makes the *rhythm* irregular, which is the difference between yawning now and
 * then and yawning on a schedule.
 */
export type RuleMs = number | (() => number);
/**
 * Tags handed to a pool, or a function of the situation.
 *
 * The function form exists for one honest reason: the sky. `WEATHER_TRAITS` in
 * `@/i18n/weather` carries a row per condition with the tags and the mood nudge that
 * condition means, and eleven conditions cannot be expressed as one static tag list. The
 * alternative was a local array naming three of them, which is exactly what this replaces.
 */
export type RuleTags = readonly string[] | ((s: Signals) => readonly string[]);
export type RuleMood = readonly [number, number] | ((s: Signals) => readonly [number, number]);

export interface Rule {
  id: string;
  /** 0 = does not apply. Higher wants it more; the winner is drawn, not decreed */
  score: (s: Signals) => number;
  /** tags handed to the expression pool; the face is drawn from them, never named here */
  tags?: RuleTags;
  /**
   * An overlay claim to go with the face — offered, not guaranteed.
   *
   * Read this as "if this rule ever does reach for a prop, this is the prop", because the
   * face is the statement and the accessory is an occasional event on top of it.
   * `autonomous.ts` puts every list here behind one gap and one draw (`QUIET.propGapMs`,
   * `QUIET.propOdds`), shared across the whole table, and an `idle` rule keeps only the marks
   * drawn on the face itself — a sweat drop, a blush, a tear, an idea — so glasses, umbrellas
   * and thought bubbles here are reached only when a `spontaneous` rule reacts to the person.
   */
  overlays?: readonly OverlayId[];
  /** tags handed to the act pool instead of a face — a performance, not an expression */
  act?: readonly string[];
  /** acts carrying any of these tags are left out of this rule's pool */
  actAvoid?: readonly string[];
  /**
   * When a rule carries both `act` and `tags`: the chance it says it as an act rather than
   * as a face, 0..1.
   *
   * One rule uses it, and it is the yawn. "Yawn now and then" reads as a habit rather than
   * as a loop precisely because it is not always the same size of statement — sometimes the
   * caricature act with the wide mouth, more often just a tired face. Whichever half comes
   * up empty falls through to the other, so neither can silently become the only one.
   */
  actOdds?: number;
  /**
   * Start something of Tomi's own instead of pulling a face: a drawing, a thought, a record.
   *
   * Which one is `scenes/activities.ts`'s decision, not this table's — the rule only says
   * that now is a good moment to be doing something. See `behaviour/living.ts`.
   */
  activity?: true;
  holdMs?: number;
  cooldownMs: RuleMs;
  priority: number;
  /** side effect on the mood — rain is depressing, being charged is a relief */
  mood?: RuleMood;
  /**
   * The tag this rule leaves behind, biasing the next few minutes of draws toward the same
   * subject. Continuity: three unrelated faces in a row is a slideshow, three faces about
   * the same thing is a mood.
   */
  theme?: string;
  /**
   * Big, showy movement. Skipped entirely when the reader's system asks for reduced motion —
   * everything else only slows down.
   */
  showy?: boolean;
}

const MIN = 60_000;

/*
 * The sky, read from the table instead of from local arrays.
 *
 * There used to be `RAINY` and `CLEAR` here, naming five codes and two: they answered three
 * of the eleven conditions the app can actually receive and let the other eight fall through
 * to nothing at all, so `overcast` and `fog` said exactly as much about the face as a clear
 * blue sky did. `WEATHER_TRAITS` has one row per condition with the tags, the mood nudge and
 * a severity, and adding a twelfth condition fails the build until it has a row — which is
 * the reminder a chain of `includes` never gives you.
 */
const traits = (s: Signals): (typeof WEATHER_TRAITS)[keyof typeof WEATHER_TRAITS] | null =>
  s.weather === null ? null : WEATHER_TRAITS[s.weather];

/** wet enough that an umbrella is not a joke — the table's own column, not a code list */
const wet = (s: Signals): boolean => traits(s)?.wet === true;
/**
 * Bright enough to squint at.
 *
 * `weatherOverlay` resolves the table's `when` column, so "is the sun high" is decided in
 * one place — and a low winter sun, which does not make anybody squint, is excluded there
 * rather than by an hour range copied into this file.
 */
const sunny = (s: Signals): boolean =>
  s.weather !== null && weatherOverlay(s.weather, { isDay: s.isDay, hour: s.hour }) === 'sun';

/** what this sky means, in the expression pool's own vocabulary */
const skyTags = (s: Signals): readonly string[] => traits(s)?.tags ?? ['idle'];
const skyMood = (s: Signals): readonly [number, number] => traits(s)?.mood ?? [0, 0];
/** 0 unremarkable … 3 stay indoors. A thunderstorm should be louder than a drizzle */
const severity = (s: Signals): number => traits(s)?.severity ?? 0;

/** a turn that just landed — near enough to react to without looking delayed */
const fresh = (s: Signals): boolean => s.quietMs < 20_000 && s.turns > 0;

export const RULES: readonly Rule[] = [
  // ---- something is wrong -----------------------------------------------------------
  {
    id: 'failing',
    // `fresh` matters as much as the streak. The streak is a level, not an event: it stays
    // high for as long as the backend is down, so without this the bot pulled a stricken face
    // every forty-five seconds for the rest of the outage. A refusal is only worth reacting to
    // while somebody is waiting on the answer that did not arrive.
    score: (s) => (s.failures >= 2 && fresh(s) ? 90 : 0),
    tags: ['fail'],
    overlays: ['sweatdrop'],
    holdMs: 3200,
    cooldownMs: 3 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [-0.12, 0.15],
    theme: 'fail',
  },
  {
    id: 'offline',
    // the browser says there is no network. Worth showing rather than hiding: a face that
    // looks like it noticed is a better explanation than a reply that never arrives
    // same level-not-event problem as `failing`, and worse: being offline can last all day.
    // Said once while the person is actually here, then not again for a quarter of an hour.
    score: (s) => (!s.online && s.idleMs < 5 * MIN ? 78 : 0),
    tags: ['fail', 'down'],
    overlays: ['thoughts'],
    holdMs: 3600,
    cooldownMs: 15 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [-0.08, 0.05],
  },
  {
    id: 'prodded',
    // five taps in four seconds is not affection
    score: (s) => (s.taps >= 5 ? 85 : 0),
    tags: ['bother'],
    holdMs: 2600,
    cooldownMs: 30_000,
    priority: PRIORITY.spontaneous,
    mood: [-0.08, 0.2],
  },
  {
    id: 'petted',
    score: (s) => (s.taps === 2 || s.taps === 3 ? 60 : 0),
    tags: ['up', 'social'],
    overlays: ['blush'],
    holdMs: 2400,
    cooldownMs: 40_000,
    priority: PRIORITY.spontaneous,
    mood: [0.1, 0.08],
  },
  {
    id: 'played_with',
    // a minute of steady tapping without the burst rate that reads as prodding: somebody is
    // playing with it, which deserves the opposite reaction to being poked
    score: (s) => (s.tapsMinute >= 12 && s.taps < 5 ? 58 : 0),
    tags: ['play', 'up'],
    holdMs: 3000,
    cooldownMs: 2 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [0.12, 0.15],
    theme: 'play',
  },
  {
    id: 'battery_low',
    score: (s) => (s.batteryLow ? 70 : 0),
    tags: ['tired', 'down'],
    overlays: ['sweatdrop'],
    holdMs: 3000,
    cooldownMs: 12 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [-0.1, 0.1],
  },
  {
    id: 'charging',
    score: (s) => (s.charging && s.idleMs < 20_000 ? 55 : 0),
    tags: ['up'],
    holdMs: 2400,
    cooldownMs: 15 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [0.12, 0.05],
  },

  // ---- the person is here -----------------------------------------------------------
  {
    id: 'typing',
    score: (s) => (s.typing && !s.busy ? 50 : 0),
    tags: ['social', 'think'],
    holdMs: 3600,
    cooldownMs: 22_000,
    priority: PRIORITY.idle,
  },
  {
    id: 'waiting_on_model',
    // the chat controller already sets THINKING; this adds the visible working-out on top
    score: (s) => (s.busy ? 45 : 0),
    tags: ['think'],
    overlays: ['thoughts'],
    holdMs: 6000,
    cooldownMs: 25_000,
    priority: PRIORITY.idle,
  },
  {
    id: 'long_message',
    // a wall of text just arrived: the readerly faces exist and nothing ever reached them
    score: (s) => (fresh(s) && s.lastUserLen > 180 ? 62 : 0),
    tags: ['read', 'think'],
    overlays: ['glasses'],
    holdMs: 4200,
    cooldownMs: 3 * MIN,
    priority: PRIORITY.spontaneous,
    theme: 'read',
  },
  {
    id: 'terse_reply',
    // two words into a conversation that was going: not a complaint, just noticed
    score: (s) => (fresh(s) && s.turns >= 3 && s.lastUserWords > 0 && s.lastUserWords <= 2 ? 44 : 0),
    tags: ['social', 'quiet'],
    holdMs: 2800,
    cooldownMs: 4 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'question_asked',
    score: (s) => (fresh(s) && s.lastWasQuestion ? 46 : 0),
    tags: ['think'],
    overlays: ['thoughts'],
    holdMs: 3400,
    cooldownMs: 90_000,
    priority: PRIORITY.idle,
  },
  {
    id: 'repeated_question',
    // asked something close to it already, which usually means the last answer missed
    score: (s) => (s.repeatedQuestion && fresh(s) ? 72 : 0),
    tags: ['fail', 'bother'],
    overlays: ['sweatdrop'],
    holdMs: 3400,
    cooldownMs: 5 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [-0.1, 0.12],
  },
  {
    id: 'dictated',
    // said out loud rather than typed: worth looking like it was listening rather than reading
    score: (s) => (fresh(s) && s.lastWasVoice ? 42 : 0),
    tags: ['social', 'think'],
    holdMs: 3200,
    cooldownMs: 3 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'topic_shift',
    score: (s) => (s.topicShift ? 48 : 0),
    tags: ['think', 'social'],
    overlays: ['idea'],
    holdMs: 3600,
    cooldownMs: 4 * MIN,
    priority: PRIORITY.idle,
    mood: [0.04, 0.08],
  },
  {
    id: 'same_subject_long',
    score: (s) => (s.turns >= 6 && s.topicMs > 12 * MIN ? 30 : 0),
    tags: ['work', 'think'],
    overlays: ['thoughts'],
    holdMs: 4200,
    cooldownMs: 15 * MIN,
    priority: PRIORITY.idle,
    theme: 'work',
  },
  {
    id: 'returning',
    // index.ts already greets a return with one face; this is the layer noticing the same
    // thing a beat later and having a wider vocabulary for it
    score: (s) => (s.returning && s.idleMs < 25_000 ? 66 : 0),
    tags: ['up', 'social'],
    holdMs: 3000,
    cooldownMs: 6 * MIN,
    priority: PRIORITY.spontaneous,
    mood: [0.15, 0.1],
    showy: true,
  },
  {
    id: 'unwatched',
    // on screen, but the window has lost focus for a while: a second monitor. Something
    // small and still is the honest answer — nobody is looking
    score: (s) => (s.visible && !s.focused && s.idleMs > 90_000 ? 26 : 0),
    tags: ['calm', 'quiet', 'idle'],
    holdMs: 4000,
    cooldownMs: 5 * MIN,
    priority: PRIORITY.idle,
  },

  // ---- the clock and the calendar ---------------------------------------------------
  {
    id: 'morning',
    score: (s) => (s.morning && s.idleMs > 40_000 ? 40 : 0),
    tags: ['morning'],
    holdMs: 3000,
    cooldownMs: 40 * MIN,
    priority: PRIORITY.idle,
    mood: [0.1, 0.1],
  },
  {
    id: 'night_wind_down',
    score: (s) => (s.night && s.idleMs > 90_000 ? 44 : 0),
    // `night` used to be in here beside `tired`, and it overlapped `quiet` on three fifths of
    // its pool: winding down in the evening and being left alone drew the same faces, so a
    // viewer could not tell which had fired. Nothing in a face's geometry says "evening" —
    // that is outside knowledge — so the hour stays in the score, where it belongs, and the
    // identity comes from `tired` plus the sleeping prop, which no other rule claims.
    tags: ['tired'],
    overlays: ['sleeping'],
    holdMs: 4200,
    cooldownMs: 8 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'weekend_lull',
    score: (s) => (s.weekend && !s.night && s.idleMs > 3 * MIN ? 32 : 0),
    tags: ['calm', 'quiet', 'play'],
    holdMs: 4000,
    cooldownMs: 25 * MIN,
    priority: PRIORITY.idle,
    theme: 'calm',
  },
  {
    id: 'working_hours',
    score: (s) => (!s.weekend && s.hour >= 10 && s.hour < 18 && s.idleMs > 4 * MIN ? 30 : 0),
    tags: ['work', 'think'],
    holdMs: 3800,
    cooldownMs: 20 * MIN,
    priority: PRIORITY.idle,
    theme: 'work',
  },
  {
    id: 'late_marathon',
    // an hour and a half of this, at night. The one rule that is about the *session* rather
    // than about the moment
    score: (s) => (s.sessionMs > 90 * MIN && s.night && s.idleMs > 60_000 ? 40 : 0),
    tags: ['tired', 'down'],
    holdMs: 4200,
    cooldownMs: 20 * MIN,
    priority: PRIORITY.idle,
    mood: [-0.05, -0.1],
    theme: 'tired',
  },
  {
    id: 'occasion',
    // a birthday or a holiday. proactive.ts says the sentence once at the door; this is the
    // face keeping it up for the rest of the day, with nothing said and nothing spent
    score: (s) => (s.occasion && s.idleMs > 60_000 ? 52 : 0),
    tags: ['up', 'play'],
    holdMs: 3600,
    cooldownMs: 45 * MIN,
    priority: PRIORITY.idle,
    mood: [0.2, 0.2],
    theme: 'play',
    showy: true,
  },
  {
    id: 'open_promise',
    // there is an unfinished promise on file. Only the face mentions it here — the sentence
    // belongs to proactive.ts and is said once, not every eight minutes
    score: (s) => (s.openPromise && s.idleMs > 2 * MIN ? 38 : 0),
    tags: ['think', 'social'],
    overlays: ['idea'],
    holdMs: 3600,
    cooldownMs: 30 * MIN,
    priority: PRIORITY.idle,
  },

  // ---- what is on screen ------------------------------------------------------------
  {
    id: 'in_game',
    score: (s) => (!s.onFace && s.idleMs > 25_000 ? 34 : 0),
    tags: ['play', 'work'],
    holdMs: 2600,
    cooldownMs: 3 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'scene_settled',
    // the same screen has been up for five minutes and nobody has touched it — a widget left
    // on rather than a game being played
    score: (s) => (!s.onFace && s.sceneMs > 5 * MIN && s.idleMs > 60_000 ? 28 : 0),
    tags: ['read', 'calm'],
    overlays: ['glasses'],
    holdMs: 5000,
    cooldownMs: 8 * MIN,
    priority: PRIORITY.idle,
  },

  // ---- a conversation that trailed off ----------------------------------------------
  {
    id: 'quiet_work_act',
    // the owner's own example, reached without anybody asking for it: left alone long
    // enough, it finds something to do. The act itself is drawn, not named — see acts.ts
    score: (s) => (s.onFace && s.quietMs > 9 * MIN && s.idleMs > 4 * MIN && !s.night ? 42 : 0),
    act: ['work', 'think'],
    cooldownMs: 40 * MIN,
    priority: PRIORITY.idle,
    theme: 'work',
    showy: true,
  },
  {
    id: 'quiet_reading',
    score: (s) => (s.onFace && s.idleMs > 7 * MIN && !s.night ? 36 : 0),
    tags: ['read', 'quiet'],
    overlays: ['glasses'],
    holdMs: 6000,
    cooldownMs: 18 * MIN,
    priority: PRIORITY.idle,
    theme: 'read',
  },
  {
    id: 'idea',
    score: (s) => (s.onFace && s.idleMs > 3 * MIN && s.arousal > 0.35 ? 30 : 0),
    tags: ['think'],
    overlays: ['idea', 'thoughts'],
    holdMs: 4200,
    cooldownMs: 14 * MIN,
    priority: PRIORITY.idle,
    mood: [0.06, 0.08],
    theme: 'think',
  },

  // ---- the mood, showing itself -----------------------------------------------------
  {
    id: 'low_mood',
    score: (s) => (s.valence < -0.45 && s.idleMs > 60_000 ? 36 : 0),
    tags: ['down'],
    // The downcast performances had no way in. Twelve acts carry `down` — a doomscroll, a
    // workout run into the ground, a flat refusal — and every act rule in the table asked for
    // some flavour of work, play or weather, so all twelve were reachable only by asking the
    // model for one by name. That is the failure acts.ts exists to fix, and the answer is a
    // rule that wants them rather than a wider tag on the acts: a low mood is exactly when a
    // downcast fifteen seconds is the right size of statement. Mostly still a face, though —
    // an act is a performance and a bad mood is not usually performed. `rare` keeps the
    // fright acts out: they carry `down` from their faces, and a scare is not a low mood.
    act: ['down'],
    actAvoid: ['rare'],
    actOdds: 0.3,
    overlays: ['tear'],
    holdMs: 4600,
    cooldownMs: 9 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'high_mood',
    score: (s) => (s.valence > 0.5 && s.idleMs > 45_000 ? 36 : 0),
    tags: ['up', 'play'],
    holdMs: 3000,
    cooldownMs: 7 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'wired',
    score: (s) => (s.arousal > 0.7 && s.idleMs > 45_000 ? 34 : 0),
    tags: ['play', 'bother'],
    // Restless energy spent on something playful. The wound-up `bother` acts are either too
    // loud for the quiet filter or a fright, and a fright out of nowhere reads as a glitch.
    act: ['play'],
    actAvoid: ['rare'],
    actOdds: 0.1,
    holdMs: 2600,
    cooldownMs: 8 * MIN,
    priority: PRIORITY.idle,
    mood: [0, -0.08],
  },
  {
    id: 'flat',
    score: (s) => (s.arousal < 0.13 && s.idleMs > 2 * MIN && !s.night ? 32 : 0),
    tags: ['calm', 'quiet'],
    holdMs: 4600,
    cooldownMs: 10 * MIN,
    priority: PRIORITY.idle,
  },

  // ---- the weather, as an event rather than as scenery ------------------------------
  //
  // The bot *reacting* to the sky with its face — a timed statement, not scenery. The sky
  // itself goes on screen only when asked for (or with `QUIET.ambientWeather`).
  {
    id: 'rain_mood',
    // severity raises the score rather than adding a rule: a thunderstorm (3) argues harder
    // for the face than a drizzle (1), which is what severity is in the table for
    score: (s) => (wet(s) && s.idleMs > 90_000 ? 30 + 4 * severity(s) : 0),
    // drizzle is quiet, rain is downcast, a thunderstorm is downcast and strange — three
    // different faces off one row each, where this used to ask for the same two tags
    tags: skyTags,
    overlays: ['umbrella'],
    holdMs: 6000,
    cooldownMs: 12 * MIN,
    priority: PRIORITY.idle,
    mood: skyMood,
    theme: 'weather',
  },
  {
    id: 'snow_mood',
    score: (s) => (s.weather === 'snow' && s.idleMs > 90_000 ? 34 : 0),
    tags: skyTags,
    holdMs: 4600,
    cooldownMs: 12 * MIN,
    priority: PRIORITY.idle,
    mood: skyMood,
    theme: 'weather',
  },
  {
    id: 'sun_squint',
    score: (s) => (sunny(s) && s.idleMs > 2 * MIN ? 33 : 0),
    tags: skyTags,
    overlays: ['sunglasses'],
    holdMs: 6000,
    cooldownMs: 14 * MIN,
    priority: PRIORITY.idle,
    mood: skyMood,
    theme: 'weather',
  },
  {
    id: 'sky_mood',
    /*
     * The skies nothing else has a rule for.
     *
     * Defined as "no element resolves for this sky right now", which partitions the eleven
     * conditions cleanly against the three rules above: rain, sleet, drizzle, showers and
     * thunder belong to `rain_mood`, snow to `snow_mood`, a high sun to `sun_squint`, and
     * what is left over is overcast, fog, a partly-cloudy afternoon and a clear sky too low
     * in the day to squint at. Those four used to say nothing about the face at all.
     *
     * Not an event, so it sits low and waits for a real silence — but "it is grey out and
     * Tomi looks it" is the whole reason the table has a row for grey.
     */
    score: (s) =>
      s.weather !== null && s.onFace && s.idleMs > 2 * MIN &&
      weatherOverlay(s.weather, { isDay: s.isDay, hour: s.hour }) === null
        ? 31
        : 0,
    tags: skyTags,
    holdMs: 5000,
    cooldownMs: 16 * MIN,
    priority: PRIORITY.idle,
    mood: skyMood,
    theme: 'weather',
  },
  {
    id: 'chilly',
    score: (s) => (s.cold && s.idleMs > 2 * MIN ? 30 : 0),
    tags: ['cold'],
    // The temperature is a different fact from the sky, so it gets its own reach into the act
    // pool. The `cold` acts all bring weather scenery, which the quiet filter refuses, so `ill`
    // is what actually plays here: a sniffle is how a chill shows on a face alone.
    act: ['cold', 'ill'],
    actOdds: 0.3,
    holdMs: 4000,
    cooldownMs: 18 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'sweltering',
    score: (s) => (s.hot && s.idleMs > 2 * MIN ? 30 : 0),
    tags: ['hot'],
    // same shape as `chilly`: the heat acts are scenery, and heat on a face alone is drowsiness
    act: ['hot', 'tired'],
    actOdds: 0.3,
    holdMs: 4000,
    cooldownMs: 18 * MIN,
    priority: PRIORITY.idle,
  },
  // The weather performances (a storm, a sunbathe, a snow day, autumn blowing past) are not
  // started from here: every one of them puts scenery around the face, and unasked scenery is
  // what the screen has too much of. The model can still ask for any of them by name.

  // ---- living mode: doing something with the silence -------------------------------
  //
  // The brief, in the owner's words: while nobody is talking to it, Tomi should follow the
  // cursor with its eyes, fall asleep after a long stretch of nothing, "or start
  // doing something by itself: thinking about something, drawing, listening to music
  // (animation only, nothing plays), yawning now and then".
  //
  // Two of those four are not here and should not be: the eyes are `behaviour/gaze.ts`, and
  // the sleep timer is `behaviour/index.ts`, which already owned it. What these rules add is
  // the *scenes* — a drawing being drawn, a thought coming together, a record playing — four
  // whole screens the scene layer had built and nothing ever opened by itself. All of them
  // stand down unless `S.selfActivity` is on: a screen taking over the face unasked is the
  // biggest thing this table can do.
  {
    id: 'self_activity',
    // A real silence, measured two ways — nothing touched *and* nothing said — because
    // somebody reading a long reply is idle without being absent. Worth more during the
    // golden hour: that is when the window is worth looking out of, and the scene layer's
    // own draw already leans the same way.
    score: (s) =>
      s.onFace && s.idleMs > 10 * MIN && s.quietMs > 8 * MIN ? (s.goldenHour ? 46 : 40) : 0,
    activity: true,
    cooldownMs: 30 * MIN,
    priority: PRIORITY.idle,
    // taking the whole screen is the showiest thing in this table, so reduced motion drops it
    showy: true,
  },
  {
    id: 'self_activity_long',
    // The second, deeper bet. "Find something to do" on the sixth minute of quiet and on a
    // long afternoon that went quiet twenty minutes ago are not the same wager, and the
    // second one deserves its own line rather than a wider condition on the first.
    //
    // The depth is measured on the session and the conversation rather than on `idleMs`,
    // and that is arithmetic rather than taste: auto-sleep fires between five and fifteen
    // minutes, so an `idleMs > 18 min` rule would be unreachable whenever auto-sleep is on —
    // `idleMs` keeps counting while asleep, and the layer stands down at SLEEPING.
    score: (s) =>
      s.onFace && s.sessionMs > 45 * MIN && s.quietMs > 20 * MIN && s.idleMs > 9 * MIN &&
      !s.night
        ? 34
        : 0,
    activity: true,
    cooldownMs: 45 * MIN,
    priority: PRIORITY.idle,
    theme: 'work',
    showy: true,
  },
  {
    id: 'self_yawn',
    /*
     * Yawning now and then — and "now and then" is three mechanisms, none of them a timer.
     *
     * The hour *gates* rather than schedules: the morning, the after-lunch dip and after
     * ten at night, which is when people yawn. The cooldown is drawn afresh on every firing
     * (7–13 min), because a fixed cooldown under a weighted draw still leaves a floor you
     * can feel. And the statement itself varies in size — usually a tired face, sometimes
     * the caricature act — so the same thing said twice is not said the same way. The idle
     * rotation in `index.ts` leans on the same hour curve from the other side.
     */
    score: (s) =>
      s.onFace && s.idleMs > 3 * MIN &&
      (s.night || s.hour < 9 || (s.hour >= 13 && s.hour < 15))
        ? 30
        : 0,
    tags: ['tired'],
    act: ['tired'],
    actOdds: 0.35,
    holdMs: 3000,
    cooldownMs: () => 12 * MIN + Math.random() * 8 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'self_think',
    // thinking as a performance rather than as a screen: the act catalogue has twenty-seven
    // of them and the scene layer has one, and a five-minute silence is worth the cheaper of
    // the two more often than the dearer one
    score: (s) => (s.onFace && s.idleMs > 5 * MIN && s.arousal > 0.2 ? 32 : 0),
    act: ['think'],
    cooldownMs: 30 * MIN,
    priority: PRIORITY.idle,
    theme: 'think',
    showy: true,
  },

  // ---- the tail: the faces nothing else ever asks for -------------------------------
  {
    id: 'curio',
    // The rule that exists so the catalogue's odd corners are reachable at all. `rare` and
    // `weird` are carried by the hand-placed oddities *and* by every face placed
    // automatically from its own definition (expressions.ts), so this is also the door
    // through which an emotion added upstream first appears without anybody writing a rule
    // for it.
    // scored under `idle_face` so an odd face stays the exception in a long silence
    score: (s) => (s.onFace && s.idleMs > 4 * MIN ? 16 : 0),
    tags: ['rare', 'weird'],
    holdMs: 2800,
    cooldownMs: 35 * MIN,
    priority: PRIORITY.idle,
  },
  {
    id: 'sniffle',
    score: (s) => (s.onFace && s.idleMs > 5 * MIN ? 14 : 0),
    tags: ['ill'],
    // a sniffle, never the performance: a sneeze or a sick day out of nowhere is exactly the
    // big unprompted jump the idle layer must not make. The model can still ask for them
    holdMs: 2600,
    cooldownMs: 90 * MIN,
    priority: PRIORITY.idle,
  },

  // ---- the plain idle rotation, over the whole catalogue ----------------------------
  {
    id: 'idle_face',
    score: (s) => (s.onFace && s.idleMs > 70_000 ? 20 : 0),
    tags: ['idle'],
    holdMs: 3400,
    cooldownMs: 3 * MIN,
    priority: PRIORITY.idle,
  },
];

// ---- reading the three fields that may be functions -------------------------------------
//
// Resolved here rather than at the two call sites in `autonomous.ts`, so the table's shape is
// described in exactly one file and the engine never has to know which form a given rule used.

export const ruleTags = (r: Rule, s: Signals): readonly string[] | undefined =>
  typeof r.tags === 'function' ? r.tags(s) : r.tags;

export const ruleMood = (r: Rule, s: Signals): readonly [number, number] | undefined =>
  typeof r.mood === 'function' ? r.mood(s) : r.mood;

/** Drawn on every firing when the rule asked for a draw — see `RuleMs`. */
export const ruleCooldown = (r: Rule): number =>
  typeof r.cooldownMs === 'function' ? r.cooldownMs() : r.cooldownMs;
