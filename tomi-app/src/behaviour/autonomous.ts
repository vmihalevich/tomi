import { S } from '@/settings/store';
import { isTransient, getEmotion, randNeutral } from '@/face/state';
import { isOverlayId } from '@/face/overlays';
import type { OverlayId } from '@/face/overlay-types';
import { WEATHER_TRAITS } from '@/i18n/weather';
import { claimFace, faceClaim } from './index';
import { claimOverlays, setAmbientOverlays } from './overlay-channel';
import { playChoreo, activeChoreo, stopChoreo } from './choreo';
import { PRIORITY } from './priority';
import { pickExpression } from './expressions';
import { pickAct } from './acts';
import { onFace, quietAct, quietEnough } from './quiet';
import { choreoLength, isChoreoId } from '@/face/choreography';
import { RULES, ruleCooldown, ruleMood, ruleTags, type Rule } from './rules';
import { refreshSignals, type Signals } from './signals';
import { nudge } from './affect';
import { startSelfActivity, tickLiving } from './living';
import { sleepDue } from './index';
import { ACT_MAX_MS, QUIET } from './autonomous-model';

/**
 * Reaching for a face — and now for an accessory, and for a whole act — without asking a
 * model.
 *
 * The owner's brief has two halves and this is the second one: "teach it to apply these
 * autonomously depending on the situation, without the LLM — and the same for the ordinary
 * emotions." Which is the more valuable half, because the first only works while somebody
 * is paying for tokens, and a companion that is expressionless whenever the credits run out
 * is not a companion.
 *
 * Everything here is local and free. The rules (rules.ts) read behaviour/signals.ts, score,
 * and then go out through the same two arbiters as everything else, at `spontaneous` or
 * `idle` — which is the load-bearing detail: a local hunch must never take the face away
 * from the model, a reaction to the person, or a game, and the priority chain is what
 * guarantees that rather than a promise in a comment.
 *
 * Five things keep it from feeling like a dice roll:
 *
 *   cooldowns   per rule, so nothing fires twice in a row, plus one global gap so the layer
 *               never speaks over itself;
 *   a draw      the winner is drawn from the eligible rules with the score as a strong
 *               weight rather than as a verdict — see `choose`. Argmax with a small random
 *               tilt, which is what this was, means the highest-scoring true rule wins
 *               essentially always, and with forty rules that is a bot with four moods;
 *   fatigue     a rule that fired recently is down-weighted, and one that has not fired in
 *               half an hour is up-weighted. Weighting, never a ban: a hard exclusion is as
 *               obviously mechanical as no exclusion at all;
 *   variety     the face itself is a mood-weighted draw with recent-use suppression over the
 *               *whole* emotion catalogue (behaviour/expressions.ts), and acts are drawn the
 *               same way (behaviour/acts.ts);
 *   continuity  a theme survives the rule that set it for a few minutes and biases later
 *               draws toward the same subject, and the ambient mood drifts with the hour and
 *               the sky rather than being reset by whatever fired last.
 *
 * And one more that is about the picture rather than the choice: hysteresis. A situational
 * overlay has to be true for a while before it appears and false for longer before it goes,
 * so a weather reading flickering between 'overcast' and 'drizzle' does not strobe an
 * umbrella on and off.
 */

/** Only ids the catalogue actually has, so an ambient set may name one that is not there yet. */
const maybe = (id: string): OverlayId[] => (isOverlayId(id) ? [id] : []);

// ---- hysteresis ------------------------------------------------------------------------

interface Latch {
  on: boolean;
  since: number;
}
const latches: Record<string, Latch> = {};

/**
 * True only once `cond` has held for `onMs`; false only once it has been false for `offMs`.
 *
 * `offMs` is deliberately the larger of the two: something that has appeared should be
 * reluctant to leave. An umbrella that vanishes the moment a shower eases and comes back
 * four seconds later is worse than one that stays out a minute too long.
 */
function stable(key: string, cond: boolean, now: number, onMs: number, offMs: number): boolean {
  const l = (latches[key] ??= { on: false, since: now });
  if (cond === l.on) {
    l.since = now;
    return l.on;
  }
  if (now - l.since >= (cond ? onMs : offMs)) {
    l.on = cond;
    l.since = now;
  }
  return l.on;
}

// ---- the ambient layer ------------------------------------------------------------------

const MIN = 60_000;

const ambient: OverlayId[] = [];
let lastDrift = 0;

/**
 * What the situation says should simply be on, with no deadline: the weather, mostly.
 *
 * Kept apart from the rules because it is a different kind of statement. A rule fires and
 * finishes; ambient is a fact about the world that stays true for hours, and it belongs at
 * the bottom of the overlay channel where anything else can be laid over it.
 */
function updateAmbient(s: Signals, now: number): void {
  ambient.length = 0;
  const w = s.weather;

  // `WEATHER_TRAITS.wet` rather than a list of five code names: the table is the one place
  // that says what a condition means, and a list here would go stale the day a twelfth
  // condition is added — silently, which is the whole problem with the list this replaces
  const wet = stable('wet', w !== null && WEATHER_TRAITS[w].wet, now, 20_000, 90_000);
  const snowy = stable('snowy', w === 'snow', now, 20_000, 90_000);

  // Only precipitation, and only when switched on. A clear sky is not news: a sun or a moon
  // with stars parked beside the face for hours is scenery competing with it.
  if (QUIET.ambientWeather) {
    if (wet) ambient.push(...maybe('rain'));
    else if (snowy) ambient.push(...maybe('snow'));
  }

  setAmbientOverlays(ambient);
}

/**
 * The slow half of the mood: where the hour and the sky push it when nothing is happening.
 *
 * affect.ts already gives a mood a half-life, so a nudge fades on its own; what it did not
 * have was any reason to be anywhere in particular at four in the morning. Every few
 * minutes the clock and the weather lean on it — small enough that a conversation still
 * dominates, persistent enough that the small hours feel different from the afternoon.
 *
 * On a timer rather than per tick because it writes to storage through `nudge`.
 */
function moodDrift(s: Signals, now: number): void {
  if (now - lastDrift < 4 * MIN) return;
  lastDrift = now;

  let dv = 0;
  let da = 0;
  if (s.night) da -= 0.05;
  if (s.morning) da += 0.03;
  if (s.weather !== null && WEATHER_TRAITS[s.weather].wet) dv -= 0.04;
  if (s.weather === 'clear' && s.isDay) dv += 0.03;
  if (s.cold) da += 0.02;
  if (s.hot) da -= 0.02;
  // an hour and a half in is tiring whatever the clock says
  if (s.sessionMs > 90 * MIN) da -= 0.02;
  if (dv || da) nudge(dv, da);
}

// ---- choosing ---------------------------------------------------------------------------

const cooldowns: Record<string, number> = {};
/** when each rule last actually fired, for the starvation bonus */
const firedAt: Record<string, number> = {};
/** the last few rules that fired, so the same one is down-weighted while still possible */
const recentRules: string[] = [];
const RECENT_KEEP = 8;

/**
 * How hard the score dominates the draw.
 *
 * At 2.2 a rule scoring 42 beats one scoring 20 about five times out of six — a clear
 * preference that still leaves the quieter rule a real sixth. At 1 the layer feels random;
 * much above 3 it is argmax again with extra arithmetic.
 */
const SHARPNESS = 2.2;

function weightOf(r: Rule, score: number, now: number): number {
  let w = Math.pow(score, SHARPNESS);
  const seen = recentRules.lastIndexOf(r.id);
  if (seen >= 0) w *= seen < RECENT_KEEP - 4 ? 0.5 : 0.25;
  const last = firedAt[r.id];
  // never fired, or not for half an hour: give it a nudge forward. This is what stops the
  // long tail of the table from being decoration
  if (last === undefined || now - last > 30 * MIN) w *= 1.4;
  // continuity: a rule that belongs to the subject the last few minutes were about is
  // preferred, which is what turns a sequence of faces into a stretch of behaviour
  if (theme && r.theme === theme) w *= 1.5;
  return w;
}

function choose(s: Signals, now: number): Rule | null {
  const pool: { rule: Rule; w: number }[] = [];
  let total = 0;
  for (const r of RULES) {
    if (now < (cooldowns[r.id] ?? 0)) continue;
    if (r.priority <= PRIORITY.idle && now < nextLookIn) continue;
    if (s.calm && r.showy) continue;
    const score = r.score(s);
    if (score <= 0) continue;
    const w = weightOf(r, score, now);
    if (w <= 0) continue;
    pool.push({ rule: r, w });
    total += w;
  }
  if (!pool.length) return null;

  let x = Math.random() * total;
  for (const p of pool) {
    x -= p.w;
    if (x <= 0) return p.rule;
  }
  return pool[pool.length - 1].rule;
}

// ---- continuity -------------------------------------------------------------------------

let theme: string | null = null;
let themeUntil = 0;
const THEME_MS = 4 * MIN;

// ---- the tick ---------------------------------------------------------------------------

let nextConsider = 0;
let nextAllowed = 0;
/** idle-priority firings only; a reaction to the person is not held back by a look-in */
let nextLookIn = 0;
let enabled = true;

/*
 * Gaps between two things the layer does on its own (`QUIET` in autonomous-model.ts).
 *
 * A claim at `idle` does not outrank another claim at `idle`, so without a gap two rules
 * coming true in the same second produce two faces 480 ms apart. A reaction to the person
 * gets a short gap so it still reads as a reaction; an idle look-in gets a long, drawn one,
 * because with forty rules eligible after a few quiet minutes a short gap means a new face
 * every few seconds for as long as nobody is there.
 *
 * Props and acts are gated harder still, each by a draw and a gap of its own: the draw sets
 * the rate (a rarity you can predict is a habit), the gap stops a coin toss from coming up
 * twice in twenty seconds. A gap is spent only on a claim the channel actually accepted.
 */
let nextPropAt = 0;
let nextActAt = 0;

let actUntil = 0;

/** A face for an idle look-in: a few draws for one calm enough, or nothing. */
function quietFace(tags: readonly string[]): string | null {
  for (let i = 0; i < 3; i++) {
    const name = pickExpression(tags, { theme });
    if (!name) return null;
    if (quietEnough(name)) return name;
  }
  return null;
}

/**
 * The one gap between idle look-ins, shared with the idle rotation in `index.ts`: two
 * schedulers each keeping their own gap put two look-ins seconds apart.
 */
export const lookInAllowed = (now: number): boolean => now >= nextAllowed && now >= nextLookIn;

export function noteLookIn(now: number): void {
  nextLookIn = now + QUIET.idleGapMs + Math.random() * QUIET.idleJitterMs;
}

/**
 * Switch the whole layer off.
 *
 * Only the ?emocycle harness uses it: a visual regression walk that the bot can interrupt
 * with a spontaneous yawn is measuring the wrong thing. Not a user setting — S.idleEmotes
 * is already that, and is checked below.
 */
export function setAutonomous(on: boolean): void {
  enabled = on;
}

/**
 * One look at the world, roughly twice a second.
 *
 * Not every frame: nothing here changes at 60 Hz, and `refreshSignals` reads the clock and
 * the battery. Twice a second is faster than any of these signals can meaningfully move and
 * three orders of magnitude cheaper than the frame rate.
 */
export function tickAutonomous(now: number, idleMs: number): void {
  if (!enabled || now < nextConsider) return;
  nextConsider = now + 480;

  const s = refreshSignals(now, idleMs);
  if (!s.visible) return;

  updateAmbient(s, now);
  moodDrift(s, now);

  /*
   * Supervise an activity of Tomi's own, before the layer's own gate rather than after it.
   *
   * Both things it does are about *ending* something — giving up on a wedged scene and
   * handing the screen back when the sleep clock is due — and neither may be skipped because
   * the user has since switched idle behaviour off or because an act happens to be playing.
   * Starting one is the opposite case and lives in `fire()`, which is reached only after the
   * `activeChoreo()` return below.
   */
  tickLiving(now, sleepDue(now));

  if (theme && now > themeUntil) theme = null;

  // The settings switch for idle behaviour governs this too. Somebody who turned off idle
  // micro-expressions asked for a still face, and answering that with forty new ways to
  // move would be a bug wearing a feature's clothes.
  if (!S.idleEmotes) return;
  if (s.onboarding) return;
  if (now < nextAllowed) return;

  // never step on a stronger hand: the model, a reaction, a scene or auto-sleep
  const held = faceClaim();
  if (now < held.until && held.priority > PRIORITY.idle) return;
  // An act owns the performance while it runs and nothing here interrupts it, so a runaway
  // act would freeze this whole layer behind it. Its own laps, or seventy-five seconds,
  // whichever is shorter.
  if (activeChoreo()) {
    if (now > actUntil) stopChoreo();
    return;
  }
  if (getEmotion() === 'SLEEPING' || getEmotion() === 'SNOOZY') return;
  if (s.chatActive || s.voiceMode) return;
  // reduced motion is honoured by doing less, not by doing nothing: skip most look-ins
  if (s.calm && Math.random() < 0.55) return;

  const best = choose(s, now);
  if (!best) return;

  if (!fire(best, s)) {
    // not the rule's full cooldown, but not the next tick either: a rule that keeps winning
    // the draw and keeps finding nothing calm enough would otherwise crowd out the rest
    cooldowns[best.id] = now + QUIET.retryMs;
    return;
  }

  cooldowns[best.id] = now + ruleCooldown(best);
  firedAt[best.id] = now;
  recentRules.push(best.id);
  if (recentRules.length > RECENT_KEEP) recentRules.shift();
  if (best.priority > PRIORITY.idle) nextAllowed = now + QUIET.reactGapMs;
  else {
    noteLookIn(now);
    nextAllowed = nextLookIn;
  }

  if (best.theme) {
    theme = best.theme;
    themeUntil = now + THEME_MS;
  }
  const mood = ruleMood(best, s);
  if (mood) nudge(mood[0], mood[1]);
}

/**
 * Carry out a rule. Returns false when nothing happened, so the caller does not spend the
 * rule's cooldown on a claim that was refused.
 */
function fire(r: Rule, s: Signals): boolean {
  /*
   * Something of Tomi's own on the whole screen.
   *
   * This branch sits inside `fire()` and nowhere else, which is the structural point rather
   * than a tidiness one: `fire()` is reached only *after* the `activeChoreo()` early return
   * above, so an activity can never be started while an act is mid-performance. A path that
   * reached past that check would re-create the defect where one looping act froze this
   * entire layer until somebody typed at it — and the `ACT_MAX_MS` belt exists because data
   * can regress, not so that the ordering can be skipped.
   */
  if (r.activity) return startSelfActivity(sleepDue(s.now));

  // Both halves may be offered (the yawn is the one rule that does). Draw which one, then
  // let whichever came up empty fall through to the other, so a thin pool cannot silently
  // turn a two-sided statement into a one-sided one.
  const tags = ruleTags(r, s);
  const asAct = r.act !== undefined && (tags === undefined || Math.random() < (r.actOdds ?? 1));
  if (asAct) {
    if (fireAct(r, s.now)) return true;
    if (!tags) return false;
  }

  // a reaction to the person may be as big as the moment; filling a silence may not
  const reacting = r.priority > PRIORITY.idle;
  const name = !tags ? null : reacting ? pickExpression(tags, { theme }) : quietFace(tags);
  if (!name) return !asAct && r.act !== undefined ? fireAct(r, s.now) : false;

  const hold = r.holdMs ?? 3000;
  if (!claimFace(name, { priority: r.priority, holdMs: hold, revertTo: randNeutral() })) return false;
  const props = reacting ? r.overlays ?? [] : (r.overlays ?? []).filter(onFace);
  if (props.length && s.now >= nextPropAt && Math.random() < QUIET.propOdds) {
    // a refused overlay claim is not a failure of the rule: the face is already on, and the
    // most common reason to be refused is that the user switched that family off
    if (claimOverlays(props, { priority: r.priority, holdMs: hold })) {
      nextPropAt = s.now + QUIET.propGapMs;
    }
  }
  // a persistent face has to be handed back; a transient does it itself
  if (!isTransient(name)) {
    setTimeout(() => {
      if (getEmotion() === name) {
        claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
      }
    }, hold);
  }
  return true;
}

/**
 * Play one act for a rule, with the acts' own two switches applied.
 *
 * Unasked, only a quiet act made of the face (`quietAct`) and only once per `actGapMs`.
 * The filter narrows the tag pool rather than replacing it, so the act catalogue stays the
 * one authority on what an act is about.
 */
function fireAct(r: Rule, now: number): boolean {
  // the acts have their own switch, and the master switch takes them too — see the note in
  // ai/overlay-cues.ts for why an act cannot be gated by the overlay channel itself
  if (!S.overlays || !S.ovlActs) return false;
  if (!r.act || now < nextActAt) return false;
  const id = pickAct(r.act, { avoid: r.actAvoid, accept: quietAct });
  if (!id || !playChoreo(id, { priority: r.priority })) return false;
  nextActAt = now + QUIET.actGapMs;
  // Two laps, or seventy-five seconds, whichever comes first. It used to read
  // `Math.max(lap, lap * 2)`, which is `lap * 2` for every positive lap and looked as though
  // it were guarding something; `lap` is the length of a timeline that has just started
  // playing, so it is positive by construction.
  const lap = isChoreoId(id) ? choreoLength(id) : 0;
  actUntil = performance.now() + Math.min(ACT_MAX_MS, lap * 2);
  return true;
}
