import { app } from '@/app/state';
import { S } from '@/settings/store';
import { getEmotion } from '@/face/state';
import { metaOf } from '@/face/emotion-families';
import { micLevel } from '@/audio/level';
import { cameraPresence, type Presence } from '@/platform/camera';
import { claimFace, noteGoodbye } from './index';
import { PRIORITY } from './priority';
import { pickMember, type Cue } from './emotion-flow';
import { attend, settleAfterSequence } from './mood-hold';
import { nudge } from './affect';
import { lookInAllowed, noteLookIn } from './autonomous';
import { signals, typingNow } from './signals';
import { companyHears } from './company';
import { toneOf, type Tone } from './appraise';
import {
  createMind, feel, think, intent, feeling, reconcile,
  type Intent, type Mind, type Percept,
} from './mind-model';

/**
 * The runtime half of the local affect model (`mind-model.ts`): it gathers percepts, turns the
 * chosen state into a face, and lets the model's reply and the local feeling agree.
 *
 * Senses are only read, never opened: the mic level exists while a capture already runs, and
 * presence while the camera is already warm for a turn (`platform/senses.ts` gates both).
 * Faces go through `claimFace` at `spontaneous`, so the model, a reaction, a scene or sleep
 * always win; idle states also spend the look-in budget shared with `autonomous.ts`.
 */

const TICK_MS = 200;
/** how long a reactive face is held before the state is re-read */
const HOLD_MS = 6000;
/** an audible voice, on the 0..1 level scale */
const VOICE_LEVEL = 0.1;

let mind: Mind = createMind(performance.now());
let nextTick = 0;
let addressedAt = 0;
let lastPresence: Presence = 'unknown';
/** the face this layer put on, and the intensity it was picked at */
let worn: { name: string; intensity: number } | null = null;
const rng = Math.random;

const nudges: Record<Tone, [number, number]> = {
  praise: [0.12, 0.05],
  glad: [0.08, 0.05],
  sad: [-0.05, 0],
  rude: [-0.15, 0.08],
};

/** The person's message, read for tone before the model answers. Not kept. */
export function mindHears(text: string): void {
  addressedAt = 0;
  if (companyHears(text)) noteGoodbye();
  const tone = toneOf(text);
  if (!tone) return;
  feel(mind, { type: 'tone', tone });
  nudge(...nudges[tone]);
}

/** Tomi said something that wants an answer: a question, or a line it opened with. */
export function noteAddressed(text: string, opened = false): void {
  if (opened || /[?？]\s*$/.test(text.trim())) addressedAt = performance.now();
}

/**
 * The reply's faces against the local feeling: the model decides the feeling, a strong local
 * one of the opposite sign only softens its first face. Then the drives take the reply's tone.
 */
export function mindReconcile(cues: readonly Cue[]): Cue[] {
  const out = [...cues];
  const first = out[0] && metaOf(out[0].name);
  const cap = first ? reconcile(first, feeling(mind)) : null;
  if (first && cap !== null && cap < first.intensity) {
    const softer = pickMember(first.family, { maxI: cap, prefI: cap, valence: first.valence, arousal: first.arousal }, rng);
    if (softer) out[0] = { ...out[0], name: softer };
  }
  const last = out.length ? metaOf(out[out.length - 1].name) : undefined;
  if (last) feel(mind, { type: 'reply', valence: last.valence, arousal: last.arousal });
  return out;
}

function percept(now: number, idleMs: number): Percept {
  const level = app.speaking ? 0 : micLevel(now);
  const typing = typingNow();
  if (typing || level >= VOICE_LEVEL) addressedAt = 0;
  return {
    hour: signals.hour,
    idleMs,
    speaking: typing || level >= VOICE_LEVEL,
    level,
    presence: cameraPresence(),
    busy: app.busy,
    unansweredMs: addressedAt ? now - addressedAt : 0,
    focused: signals.focused,
  };
}

function senseEdges(p: Percept): void {
  const was = lastPresence;
  lastPresence = p.presence;
  if (p.presence === was) return;
  if (p.presence === 'near') feel(mind, { type: 'approach' });
  else if (p.presence === 'present' && (was === 'none' || was === 'unknown')) feel(mind, { type: 'appear' });
}

const faceFree = (): boolean =>
  S.idleEmotes && !app.busy && !app.speaking && !app.onboarding && app.scene === 'face' &&
  getEmotion() !== 'SLEEPING' && getEmotion() !== 'SNOOZY';

function wear(it: Intent, now: number): void {
  const name = pickMember(it.family, {
    maxI: it.intensity, prefI: it.intensity, valence: it.valence, arousal: it.arousal, abrupt: it.abrupt,
    exclude: (n) => n === 'SLEEPING',
  }, rng);
  if (!name || name === getEmotion()) return;
  const before = getEmotion();
  const hold = it.abrupt ? 1500 : HOLD_MS;
  if (!claimFace(name, { priority: PRIORITY.spontaneous, holdMs: hold, revertTo: before })) return;
  worn = { name, intensity: it.intensity };
  if (it.idle) noteLookIn(now);
}

function express(changed: boolean, now: number): void {
  const it = intent(mind, now);
  if (it.state === 'calm' || it.state === 'thinking') {
    // the feeling is over: ease the face this layer put on back down, step by step
    if (changed && worn && getEmotion() === worn.name) settleAfterSequence();
    if (changed) worn = null;
    return;
  }
  if (!faceFree()) return;
  if (it.state === 'attentive') {
    if (changed) attend('listen');
    return;
  }
  if (changed) {
    if (it.idle && !lookInAllowed(now)) return;
    wear(it, now);
  } else if (worn && getEmotion() === worn.name && it.intensity < worn.intensity) {
    // the feeling fades: a softer member of the same family, never a jump to calm
    wear(it, now);
  }
}

/** Five times a second is faster than any of these senses changes meaningfully. */
export function tickMind(now: number, idleMs: number): void {
  if (now < nextTick || document.hidden) return;
  nextTick = now + TICK_MS;
  const p = percept(now, idleMs);
  senseEdges(p);
  const changed = think(mind, p, now);
  express(changed, now);
}

export function initMind(): void {
  mind = createMind(performance.now());
  if (import.meta.env.DEV) {
    (window as unknown as { __mind?: unknown }).__mind = {
      state: () => ({ ...intent(mind, performance.now()), drives: { ...mind.drives }, scores: { ...mind.scores }, worn }),
      hear: mindHears,
      feel: (e: Parameters<typeof feel>[1]) => feel(mind, e),
    };
  }
}
