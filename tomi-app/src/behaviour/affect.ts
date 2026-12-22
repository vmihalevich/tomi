import { S, save } from '@/settings/store';
import { metaOf, type Family } from '@/face/emotion-families';
import { restingValence } from './company';

/**
 * A mood that persists between moments, instead of a fresh coin flip every time.
 *
 * Every idle emotion used to be drawn uniformly from one pool, so the face was in exactly
 * the same mood after a compliment as after an argument. Two numbers fix that without
 * pretending to model emotion:
 *
 *   valence  −1 (bad) … +1 (good)
 *   arousal   0 (calm) … 1 (wound up)
 *
 * Both decay with a half-life of about half an hour toward rest, and rest itself leans to what
 * is left of the day (`company.ts`): a mood colours the
 * next few minutes and then fades — which is roughly how a mood behaves, and, more
 * importantly, means nothing gets stuck.
 *
 * It survives a reload with the decay applied for the time away: coming back to a bot still
 * sulking about something from last week would be worse than a bot with no memory of it.
 */

/** The mood model's numbers, as data; the arithmetic below reads every one of them from here. */
const AFFECT = {
  /** both axes decay toward neutral with this half-life */
  halfLifeMs: 30 * 60_000,
  /** where a fresh state starts */
  initial: { valence: 0, arousal: 0.25 },
  /** arousal decays back to this rather than to zero: nobody is at zero arousal awake */
  restArousal: 0.25,
  valenceRange: [-1, 1],
  arousalRange: [0, 1],
  /** a reply moves the mood this far toward its own tone: one reply tints, a conversation sets */
  toneBlend: 0.33,
  /** the soft match in pickByMood(): floor keeps every option in the draw */
  pick: { arousalScale: 0.8, floor: 0.25, falloff: 1.6 },
} as const;

interface Affect {
  valence: number;
  arousal: number;
}

let state: Affect = { ...AFFECT.initial };
let lastStep = performance.now();

export function loadAffect(): void {
  const raw = S.affect;
  if (!raw) return;
  const age = Date.now() - (raw.at ?? Date.now());
  const decay = Math.pow(0.5, Math.max(0, age) / AFFECT.halfLifeMs);
  const rest = AFFECT.restArousal;
  state = {
    valence: clamp(...AFFECT.valenceRange, ease(raw.valence ?? 0, restingValence(), decay)),
    arousal: clamp(...AFFECT.arousalRange, rest + ((raw.arousal ?? rest) - rest) * decay),
  };
}

const ease = (v: number, to: number, decay: number): number => to + (v - to) * decay;
const clamp = (lo: number, hi: number, v: number): number => Math.max(lo, Math.min(hi, v));

/** Something happened. Small numbers: a single event should tint the mood, not set it. */
export function nudge(dValence: number, dArousal = 0): void {
  state.valence = clamp(...AFFECT.valenceRange, state.valence + dValence);
  state.arousal = clamp(...AFFECT.arousalRange, state.arousal + dArousal);
  S.affect = { valence: state.valence, arousal: state.arousal, at: Date.now() };
  save();
}

/**
 * Let the reply's own emotion move the mood.
 *
 * The taxonomy already places every face on the same two axes (`face/emotion-families.ts`), so
 * the push is read from there rather than from a table of names that drifts out of date when
 * emotions are renamed. A stronger face pushes harder; contextual families (a sneeze, an
 * activity) barely count as mood at all.
 */
const TONE_WEIGHT = {
  /** by intensity 1..5 */
  intensity: [0.6, 0.8, 1, 1.15, 1.3],
  family: { body: 0.4, system: 0.3, activity: 0.6, sleep: 0.5 } as Partial<Record<Family, number>>,
} as const;

export function moodFromEmotion(name?: string): void {
  const m = name ? metaOf(name) : undefined;
  if (!m) return;
  const b = AFFECT.toneBlend * TONE_WEIGHT.intensity[m.intensity - 1] * (TONE_WEIGHT.family[m.family] ?? 1);
  nudge((m.valence - state.valence) * b, (m.arousal - state.arousal) * b);
}

export function stepAffect(now: number): void {
  const dt = now - lastStep;
  if (dt < 1000) return;
  lastStep = now;
  const decay = Math.pow(0.5, dt / AFFECT.halfLifeMs);
  const rest = AFFECT.restArousal;
  state.valence = ease(state.valence, restingValence(), decay);
  state.arousal = rest + (state.arousal - rest) * decay;
}

export const affect = (): Affect => state;

/**
 * Pick from a list weighted by how well each option matches the current mood.
 *
 * `tone` is where an emotion sits on the same two axes. The match is deliberately soft —
 * a cheerful bot should still occasionally look thoughtful, or it stops reading as alive
 * and starts reading as a state machine.
 */
export function pickByMood<T extends { tone: Affect }>(options: T[]): T {
  const a = state;
  const { arousalScale, floor, falloff } = AFFECT.pick;
  const weights = options.map((o) => {
    const d = Math.hypot(o.tone.valence - a.valence, (o.tone.arousal - a.arousal) * arousalScale);
    // never zero: every option keeps a chance, the fitting ones just get more of it
    return floor + Math.exp(-d * falloff);
  });
  const total = weights.reduce((n, w) => n + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < options.length; i++) {
    r -= weights[i];
    if (r <= 0) return options[i];
  }
  return options[options.length - 1];
}
