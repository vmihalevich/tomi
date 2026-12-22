import { S } from '@/settings/store';
import { app } from '@/app/state';
import { getEmotion, isTransient, randNeutral, NEUTRALS } from '@/face/state';
import { selectEmotion } from '@/core/loop';
import { stepAffect, nudge, loadAffect, moodFromEmotion } from './affect';
import { pickExpression } from './expressions';
import { initReactions } from './reactions';
import { maybeSpeakFirst, initProactive } from './proactive';
import { initReminders } from './reminders';
import { tickSleepTalk } from './sleeptalk';
import { PRIORITY, OPEN_ENDED_MS } from './priority';
import { IDLE, PRESENCE, SLEEP, SLEEPY } from './model';
import { tickOverlayClaim } from './overlay-channel';
import { tickChoreo } from './choreo';
import { tickAutonomous, lookInAllowed, noteLookIn } from './autonomous';
import { initSignals } from './signals';
import { initGaze, tickGaze, gazeMode, pointerMs } from './gaze';
import { livingState } from './living';
import { initReplyOverlays } from '@/ai/overlay-cues';
import { initMoodHold, tickMoodHold } from './mood-hold';
import { tickLife, localLinesWanted, lifeState, lifeProbe } from './initiative';
import { bodyAct } from './body';
import { wakeAt } from './life-model';
import { initWaiting, tickWaiting } from './waiting';
import { initNeeds, tickNeeds, needsSleepFactor, missedYou, noteTouch } from './needs';
import { initMind, tickMind } from './mind';
import { companyTouched } from './company';

interface Claim {
  priority: number;
  until: number;
}

let claim: Claim = { priority: 0, until: 0 };

/** What is holding the face right now, so other channels can rank themselves against it. */
export const faceClaim = (): Readonly<Claim> => claim;

export function claimFace(
  name: string,
  opts: { priority: number; holdMs?: number; revertTo?: string },
): boolean {
  const now = performance.now();
  if (now < claim.until && opts.priority < claim.priority) return false;
  claim = { priority: opts.priority, until: now + (opts.holdMs ?? OPEN_ENDED_MS) };
  selectEmotion(name, opts.revertTo);
  return true;
}

/** Let go early — a scene exiting, a reply finishing. */
export function releaseFace(priority: number): void {
  if (claim.priority === priority) claim = { priority: 0, until: 0 };
}

// ---- idle timing ----

let lastActivity = performance.now();
let idleNext = lastActivity + IDLE.firstMs;
let neutralNext = lastActivity + IDLE.driftFirstMs;
let lastAway = 0;
/** when Tomi last woke up on its own; the sleep clock counts from the later of this and a touch */
let wokeAt = 0;
/** when the current sleep ends by itself (`performance.now()` time); 0 while awake */
let wakeDue = 0;

/**
 * How long of nothing before Tomi nods off.
 *
 * Twelve to twenty-five minutes by day, drawn on **every waking** rather than once a session; at
 * night the same draw scaled down. Every number is in `behaviour/model.ts`.
 *
 * `S.sleepDelay` in minutes pins it; 0 means auto, which is the draw. `S.autoSleep` is still
 * the master switch and is checked by the caller.
 */
function calcSleepAfter(): number {
  if (S.sleepDelay > 0) return S.sleepDelay * 60_000;
  const h = new Date().getHours();
  const night = h >= SLEEP.nightFrom || h < SLEEP.nightTo;
  // a tired Tomi (behaviour/needs.ts) nods off sooner
  return (
    (SLEEP.dayMinMs + Math.random() * SLEEP.daySpanMs) * (night ? SLEEP.nightFactor : 1) * needsSleepFactor()
  );
}
let sleepAfter = calcSleepAfter();

/**
 * Is the sleep clock past its draw?
 *
 * Exported because `behaviour/living.ts` has to know: while an activity is on screen the bot
 * cannot sleep at all (every rung of the idle layer is gated on `app.scene === 'face'`), so a
 * finished activity has to hand the screen back at once when the clock is already due. One
 * clock, read from two places — the alternative is a second copy of it, which is the whole
 * class of bug this module exists to prevent.
 *
 * Note what does *not* move `lastActivity`: pointer *movement*. `noteActivity` hangs off
 * `pointerdown` and `keydown` (`core/loop.ts`) and stays that way. A mouse on a desk twitches,
 * and a bot that read a twitch as company would never fall asleep on any machine with one
 * plugged in — which would have the two halves of this feature cancel each other out. The
 * eyes notice you; the clock does not.
 */
export const sleepDue = (now: number): boolean =>
  S.autoSleep && now - Math.max(lastActivity, wokeAt) > sleepAfter;

/** A goodbye at bedtime: with nobody to stay up for, he nods off within a couple of minutes. */
export function noteGoodbye(): void {
  const h = new Date().getHours();
  if (S.sleepDelay > 0 || (h < SLEEP.nightFrom && h >= SLEEP.nightTo)) return;
  sleepAfter = Math.min(sleepAfter, SLEEP.goodbyeMs + Math.random() * SLEEP.goodbyeMs);
}

export function noteActivity(): void {
  lastActivity = performance.now();
  noteTouch();
  companyTouched();
  // SNOOZY as well as SLEEPING: sleeptalk borrows the face for a couple of seconds while
  // mumbling, and a tap landing in that window used to do nothing at all
  if ((getEmotion() === 'SLEEPING' || getEmotion() === 'SNOOZY') && !app.onboarding) {
    // The yawn has to hand the face back awake.
    //
    // It used to hand it back to whatever came before — which, waking from sleep, was
    // SLEEPING. So a tap produced a yawn and then, 2.6 seconds later, sleep again, and the
    // bot could not be woken by touching it at all.
    claimFace('YAWNING', { priority: PRIORITY.reaction, holdMs: 3000, revertTo: randNeutral() });
    sleepAfter = calcSleepAfter();
    wakeDue = 0;
  }
}

/**
 * A nap ends on its own. By day after a quarter of an hour or so, at night in the morning
 * (`life-model.ts` draws both): a pet that sleeps from the first lull of the afternoon until
 * someone pokes it is not living a life, it is switched off.
 */
function selfWake(now: number): void {
  if (!wakeDue || now < wakeDue || document.hidden || getEmotion() !== 'SLEEPING') return;
  // the sleep's own claim ends here, whether or not its hold has run out
  releaseFace(PRIORITY.sleep);
  if (!bodyAct('yawn')) return;
  wakeDue = 0;
  wokeAt = now;
  sleepAfter = calcSleepAfter();
}

/**
 * Idle expressions, chosen by mood.
 *
 * This used to hold a nine-entry pool of its own, which was the whole problem the brief
 * names: two idle rotations, one here and one in the rule layer, drawing from two different
 * lists over the same catalogue — so a face added upstream appeared in neither. There is one
 * pool now (behaviour/expressions.ts), placed on the same valence/arousal plane and covering
 * everything the catalogue holds.
 *
 * The clock still gets a say, because people yawn in the morning and late at night rather
 * than uniformly through the day — it just says it by asking for the `tired` corner of the
 * pool instead of by special-casing one emotion.
 */
function idleTags(): readonly string[] {
  const h = new Date().getHours();
  const sleepy =
    h < SLEEPY.earlyBefore || h >= SLEEPY.lateFrom
      ? SLEEPY.earlyLateW
      : h >= SLEEPY.lunchFrom && h < SLEEPY.lunchTo
        ? SLEEPY.lunchW
        : SLEEPY.otherW;
  return Math.random() < sleepy ? ['tired', 'idle'] : ['idle'];
}

/**
 * One tick of everything that is not a direct response to the user.
 *
 * Called from the render loop, but deliberately not written inside it: the loop's job is to
 * draw a frame, and behaviour that lives in a frame function is behaviour nobody can read,
 * test or reorder.
 */
export function tickBehaviour(now: number): void {
  stepAffect(now);
  // the overlay layer runs alongside the emotion, under the same ranking: its claim expires
  // here, an act advances a step here, and the local rule layer gets its look-in here
  tickOverlayClaim(now);
  tickChoreo(now);
  tickMoodHold(now);
  tickWaiting(now);
  tickAutonomous(now, now - lastActivity);
  tickMind(now, now - lastActivity);
  // after the arbiter, so the gaze reads this frame's signals rather than the last one's
  tickGaze(now, now - lastActivity);

  const quiet =
    !app.chatActive && !app.busy && !app.speaking &&
    app.scene === 'face' && !app.voiceMode && !app.onboarding;

  if (quiet) {
    if (S.autoSleep && getEmotion() !== 'SLEEPING' && sleepDue(now)) {
      if (claimFace('SLEEPING', { priority: PRIORITY.sleep, holdMs: OPEN_ENDED_MS })) {
        wakeDue = now + (wakeAt(new Date(), Math.random, SLEEP.nightFrom, SLEEP.nightTo) - Date.now());
      }
    } else if (getEmotion() === 'SLEEPING') {
      selfWake(now);
    } else if (S.idleEmotes && NEUTRALS.includes(getEmotion()) && now > idleNext && lookInAllowed(now)) {
      const pick = pickExpression(idleTags());
      if (pick && claimFace(pick, { priority: PRIORITY.idle, holdMs: IDLE.holdMs })) {
        // transients hand the face back on their own; the rest need a timed revert
        if (!isTransient(pick)) {
          setTimeout(() => {
            if (getEmotion() === pick) claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
          }, IDLE.revertMs);
        }
        idleNext = now + IDLE.minMs + Math.random() * IDLE.jitterMs;
        noteLookIn(now);
      }
    }
  }

  tickNeeds(now, now - lastActivity, quiet);

  // the translated local lines are the offline fallback; with a model to ask, it speaks instead
  if (quiet && localLinesWanted()) maybeSpeakFirst(now, now - lastActivity);
  tickLife(now, now - lastActivity);
  // not gated on `quiet`: it has its own, stricter conditions, and it needs to run while a
  // mumble of its own is on screen in order to take it back down again
  tickSleepTalk(now);

  // the neutral drift: the smallest sign of life there is, and the first thing any other
  // claim should be able to interrupt
  if (NEUTRALS.includes(getEmotion()) && now > neutralNext && !app.chatActive) {
    const others = NEUTRALS.filter((n) => n !== getEmotion());
    claimFace(others[(Math.random() * others.length) | 0], { priority: PRIORITY.drift, holdMs: 0 });
    neutralNext = now + IDLE.driftMinMs + Math.random() * IDLE.driftJitterMs;
  }
}

/**
 * Coming back to the tab after a while gets noticed.
 *
 * Being greeted after an hour away is most of what makes something feel like it was
 * waiting for you. Under a minute is just tab switching, and reacting to that would be
 * noise.
 */
export function initPresence(): void {
  companyTouched();
  loadAffect();
  initNeeds();
  initMoodHold();
  initWaiting();
  initMind();
  initReactions();
  initGaze();
  initProactive();
  initReminders();
  initSignals();
  // model-chosen overlays arrive through the same arbiter as everything else — see the
  // observer note in ai/protocol.ts for why the reply funnel announces itself
  initReplyOverlays();

  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (document.hidden) {
      lastAway = now;
      return;
    }
    const away = now - lastAway;
    if (lastAway && away > PRESENCE.awayMs && !app.chatActive && !app.busy) {
      const h = new Date().getHours();
      const sleepily =
        away > PRESENCE.yawnAfterHours * 3600_000 && (h < PRESENCE.yawnBefore || h >= PRESENCE.yawnFrom);
      // a Tomi left alone long enough to miss you greets you as a reunion
      const missed = !sleepily && missedYou();
      claimFace(sleepily ? 'YAWNING' : missed ? 'EXCITED' : 'HAPPY', {
        priority: PRIORITY.reaction, holdMs: PRESENCE.greetHoldMs, revertTo: randNeutral(),
      });
      nudge(missed ? 0.25 : 0.15, missed ? 0.2 : 0.1);
    }
    lastAway = 0;
    noteActivity();
  });

  if (import.meta.env.DEV) {
    installLivingProbe();
    (window as unknown as { __life?: unknown }).__life = {
      state: lifeState,
      ...lifeProbe,
      /** wake time of the current sleep, ms from now; pass a value to move it */
      wakeIn: (ms?: number) => {
        if (ms !== undefined) wakeDue = performance.now() + ms;
        return wakeDue ? wakeDue - performance.now() : null;
      },
    };
  }
}

/**
 * The living layer, readable and time-compressible. DEV only.
 *
 * A twelve-to-twenty-five-minute timer cannot be watched honestly inside one browser session, and
 * a constant shortened "for testing" is a constant that ships. So the harness winds the idle
 * clock forward instead: `__living.wind(600000)` says "pretend nobody has touched this for
 * ten minutes", which exercises the real arithmetic rather than a smaller version of it. The
 * same argument as `__ovl` — reading a number off a HUD is not evidence.
 */
function installLivingProbe(): void {
  const w = window as unknown as {
    __living?: {
      state: () => Record<string, unknown>;
      wind: (ms: number) => number;
      sleepAfter: (ms?: number) => number;
    };
  };
  w.__living = {
    state: () => ({
      gaze: gazeMode(),
      pointerMs: pointerMs(),
      idleMs: performance.now() - lastActivity,
      sleepAfter,
      sleepDue: sleepDue(performance.now()),
      wakeInMs: wakeDue ? wakeDue - performance.now() : null,
      emotion: getEmotion(),
      scene: app.scene,
      ...livingState(),
    }),
    wind: (ms) => {
      lastActivity = performance.now() - ms;
      return performance.now() - lastActivity;
    },
    sleepAfter: (ms) => {
      if (ms !== undefined) sleepAfter = ms;
      return sleepAfter;
    },
  };
}

export { moodFromEmotion };
export { PRIORITY } from './priority';
export { claimOverlays, releaseOverlays, heldOverlays, refreshOverlayGate } from './overlay-channel';
export { playChoreo, stopChoreo, activeChoreo } from './choreo';
export { playReply, settleAfterSequence } from './mood-hold';
export { familyCounts } from './overlay-families';
export { startWaiting, stopWaiting, noteHearing, notePrediction, noteTool } from './waiting';
export { answerSilently } from './delivery';
export { noteTurn } from './needs';
export { mindHears, mindReconcile, noteAddressed } from './mind';
