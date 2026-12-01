import type { Family } from '../face/emotion-families';
import type { Tone } from './appraise';

/**
 * Tomi's local affect: which feeling it is in between replies, chosen without a model call.
 * The pure half — no DOM, no clock, no Math.random — so `scripts/check-mind.mjs` ticks it
 * headless; `behaviour/mind.ts` feeds it percepts and turns its intent into a face.
 *
 * Utility AI rather than a rule list. Events (a kind word, a rude one, a loud bang, a face
 * coming close) charge *drives* that decay on their own half-lives; standing conditions (how
 * long nobody has answered, the hour, idle time) are read off the percept. Every state scores
 * 0..1 from its considerations, and the winner is held with inertia, minimum and maximum
 * durations, separate enter/exit thresholds and cooldowns, so it never flip-flops between two
 * near-equal states. Only a state marked `urgent` (a startle) cuts a minimum hold short.
 *
 * The intent names a family and a point on the mood plane, never an emotion: the catalogue
 * picks the member (`pickMember`), as everywhere else in the local layer.
 */

export type MindState =
  | 'calm' | 'attentive' | 'thinking' | 'pleased' | 'shy' | 'concerned' | 'hurt'
  | 'startled' | 'lonely' | 'bored' | 'sleepy';

type Drive = 'startle' | 'warmth' | 'joy' | 'hurt' | 'concern' | 'interest';

/** What the senses report this tick. Absent senses report their neutral value, never a guess. */
export interface Percept {
  hour: number;
  /** since the last click, key or touch */
  idleMs: number;
  /** the person is typing or audibly speaking */
  speaking: boolean;
  /** microphone loudness 0..1; 0 while the mic is off or Tomi itself is talking */
  level: number;
  /** what the camera sees; 'unknown' whenever it is off, cold or cannot detect faces */
  presence: 'unknown' | 'none' | 'present' | 'near';
  /** the model is being asked */
  busy: boolean;
  /** Tomi asked something or spoke first and has had no answer for this long; 0 when not waiting */
  unansweredMs: number;
  /** the window has focus: an unanswered question to an empty desk is not being ignored */
  focused: boolean;
}

export type MindEvent =
  | { type: 'tone'; tone: Tone }
  | { type: 'appear' }
  | { type: 'approach' }
  /** the reply's own face: the model read the meaning, so the local drives defer to it */
  | { type: 'reply'; valence: number; arousal: number };

export interface Intent {
  state: MindState;
  family: Family;
  valence: number;
  arousal: number;
  /** 1..5, already decayed by time in state */
  intensity: number;
  /** may cut in without a blend (a startle) */
  abrupt: boolean;
  /** an idle look-in (spends the shared look-in budget) rather than a reaction to something */
  idle: boolean;
}

interface StateDef {
  family: Family;
  valence: number;
  arousal: number;
  /** the strongest face this state may show, and the mildest (a family with no gentle member) */
  maxI: number;
  minI?: number;
  minMs: number;
  /** past this the state tires: its score is cut so something else gets a turn */
  maxMs: number;
  /** after leaving, not re-entered for this long */
  cooldownMs: number;
  urgent?: true;
  abrupt?: true;
  /** drives the state spends on leaving: a feeling once shown comes back weaker, not on a loop */
  drains?: readonly Drive[];
  idle?: true;
  score: (p: Percept, d: Readonly<Record<Drive, number>>) => number;
}

export const MIND = {
  /** a state must score this to be entered … */
  enter: 0.3,
  /** … and is held until it drops below this */
  exit: 0.18,
  /** the state in place gets this bonus while it scores at all */
  inertia: 0.08,
  /** an urgent state this strong cuts a non-urgent state's minimum hold short */
  urgentAt: 0.75,
  /** a state past its maxMs keeps this share of its score */
  tired: 0.3,
  /** intensity falls one step per this long in a state */
  decayStepMs: 25_000,
  /** a jump this big in loudness, to at least `loudMin`, is a startle */
  loudJump: 0.45,
  loudMin: 0.6,
  speakingInterest: 0.9,
  /** drive half-lives, ms */
  halfLife: { startle: 1500, warmth: 60_000, joy: 45_000, hurt: 90_000, concern: 120_000, interest: 8000 } as Record<Drive, number>,
  /** how much each event charges each drive (saturating: d += a·(1−d)) */
  charge: {
    praise: { warmth: 0.8, joy: 0.3 },
    glad: { joy: 0.7 },
    sad: { concern: 0.8 },
    rude: { hurt: 0.8 },
    appear: { interest: 0.7 },
    approach: { interest: 0.9, startle: 0.3 },
  } as Record<string, Partial<Record<Drive, number>>>,
  /** what leaving a state leaves of the drives it showed */
  drain: 0.5,
  /** what a kind word does to an old hurt, and a rude one to warmth */
  soothe: 0.5,
} as const;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
/** linear ramp: 0 at `a`, 1 at `b` */
const ramp = (v: number, a: number, b: number): number => clamp01((v - a) / (b - a));

/**
 * Multiply considerations, with the compensation factor that keeps a state with three
 * considerations from losing to one with a single consideration just by having more factors.
 */
export function combine(cs: readonly number[]): number {
  if (!cs.length) return 0;
  const mod = 1 - 1 / cs.length;
  let s = 1;
  for (const c of cs) {
    const v = clamp01(c);
    s *= v + (1 - v) * mod * v;
    if (s === 0) return 0;
  }
  return s;
}

/** 1 deep in the night, a little in the late evening, almost none by day */
const night = (h: number): number => (h >= 23 || h < 6 ? 1 : h >= 21 || h < 8 ? 0.5 : 0.1);
const quietEnough = (p: Percept): number => (p.speaking || p.busy ? 0 : 1);

const STATES: Record<MindState, StateDef> = {
  calm: { family: 'calm', valence: 0.1, arousal: 0.2, maxI: 1, minMs: 0, maxMs: Infinity, cooldownMs: 0, score: () => 0.2 },
  thinking: {
    family: 'thought', valence: 0, arousal: 0.35, maxI: 2, minMs: 0, maxMs: Infinity, cooldownMs: 0, urgent: true,
    score: (p) => (p.busy ? 1 : 0),
  },
  attentive: {
    family: 'thought', valence: 0.2, arousal: 0.5, maxI: 1, minMs: 1500, maxMs: 30_000, cooldownMs: 2000,
    score: (p, d) => (p.busy ? 0 : Math.max(p.speaking ? 0.85 : 0, p.presence === 'near' ? 0.5 : 0, d.interest * 0.8)),
  },
  startled: {
    family: 'surprise', valence: 0, arousal: 0.85, maxI: 4, minI: 3, drains: ['startle'], minMs: 600, maxMs: 2000, cooldownMs: 8000,
    urgent: true, abrupt: true,
    score: (_p, d) => ramp(d.startle, 0.25, 0.9),
  },
  pleased: {
    family: 'joy', valence: 0.6, arousal: 0.45, maxI: 3, drains: ['joy'], minMs: 3000, maxMs: 40_000, cooldownMs: 15_000,
    score: (p, d) => combine([Math.max(d.joy, d.warmth * 0.6), quietEnough(p)]),
  },
  shy: {
    family: 'shy', valence: 0.3, arousal: 0.4, maxI: 1, drains: ['warmth'], minMs: 2500, maxMs: 12_000, cooldownMs: 30_000,
    score: (p, d) => combine([ramp(d.warmth, 0.2, 0.8), quietEnough(p)]),
  },
  concerned: {
    family: 'fear', valence: -0.4, arousal: 0.55, maxI: 2, minI: 2, drains: ['concern'], minMs: 4000, maxMs: 45_000, cooldownMs: 20_000,
    score: (p, d) => combine([d.concern, quietEnough(p)]),
  },
  hurt: {
    family: 'sadness', valence: -0.45, arousal: 0.3, maxI: 3, drains: ['hurt'], minMs: 4000, maxMs: 40_000, cooldownMs: 25_000,
    score: (p, d) => combine([d.hurt, quietEnough(p)]),
  },
  lonely: {
    family: 'sadness', valence: -0.35, arousal: 0.15, maxI: 1, minMs: 6000, maxMs: 30_000, cooldownMs: 120_000,
    idle: true,
    score: (p) => combine([
      ramp(p.unansweredMs, 25_000, 120_000) * (p.focused || p.presence === 'present' || p.presence === 'near' ? 1 : 0.1),
      quietEnough(p),
    ]),
  },
  bored: {
    family: 'dislike', valence: -0.3, arousal: 0.1, maxI: 1, minMs: 6000, maxMs: 25_000, cooldownMs: 240_000,
    idle: true,
    score: (p) => combine([ramp(p.idleMs, 180_000, 720_000), 1 - night(p.hour), p.presence === 'none' ? 0.5 : 1, quietEnough(p)]),
  },
  sleepy: {
    family: 'sleep', valence: 0, arousal: 0.05, maxI: 2, minMs: 8000, maxMs: 30_000, cooldownMs: 180_000,
    idle: true,
    score: (p) => combine([night(p.hour), ramp(p.idleMs, 60_000, 480_000), quietEnough(p)]),
  },
};

export const MIND_STATES = Object.keys(STATES) as MindState[];

export interface Mind {
  state: MindState;
  since: number;
  /** the best score seen in this state; intensity is read from it */
  peak: number;
  drives: Record<Drive, number>;
  cooldown: Partial<Record<MindState, number>>;
  lastLevel: number;
  lastAt: number;
  /** the last scores, for a debug probe and the tests */
  scores: Record<MindState, number>;
}

export function createMind(now: number): Mind {
  const zero = { startle: 0, warmth: 0, joy: 0, hurt: 0, concern: 0, interest: 0 };
  const scores = Object.fromEntries(MIND_STATES.map((s) => [s, 0])) as Record<MindState, number>;
  return { state: 'calm', since: now, peak: 0.2, drives: zero, cooldown: {}, lastLevel: 0, lastAt: now, scores };
}

function charge(m: Mind, d: Drive, amount: number): void {
  m.drives[d] = clamp01(m.drives[d] + clamp01(amount) * (1 - m.drives[d]));
}

/** Something happened. Drives move now; the state follows on the next tick. */
export function feel(m: Mind, e: MindEvent): void {
  if (e.type === 'reply') {
    // the model has read the message properly: a warm reply settles an old hurt, a sad one
    // takes the shine off, and its own tone becomes the local mood's starting point
    if (e.valence > 0.25) {
      m.drives.hurt *= 1 - MIND.soothe;
      m.drives.concern *= 1 - MIND.soothe;
      charge(m, 'joy', e.valence * 0.5);
    } else if (e.valence < -0.25) {
      m.drives.joy *= 1 - MIND.soothe;
      m.drives.warmth *= 1 - MIND.soothe;
      charge(m, 'concern', -e.valence * 0.4);
    }
    return;
  }
  const key = e.type === 'tone' ? e.tone : e.type;
  if (key === 'praise') m.drives.hurt *= 1 - MIND.soothe;
  if (key === 'rude') {
    m.drives.warmth *= 1 - MIND.soothe;
    m.drives.joy *= 1 - MIND.soothe;
  }
  const c = MIND.charge[key];
  if (c) for (const [d, a] of Object.entries(c) as [Drive, number][]) charge(m, d, a);
}

/** Decay the drives, read the senses, and keep or change the state. Returns true on a change. */
export function think(m: Mind, p: Percept, now: number): boolean {
  const dt = Math.max(0, now - m.lastAt);
  m.lastAt = now;
  for (const d of Object.keys(m.drives) as Drive[]) m.drives[d] *= Math.pow(0.5, dt / MIND.halfLife[d]);

  // a sudden loud sound from a quiet-ish room; Tomi's own voice never reaches here (level 0)
  // level 0 is "no capture", so a microphone opening in a loud room is not a bang
  if (m.lastLevel > 0 && p.level - m.lastLevel >= MIND.loudJump && p.level >= MIND.loudMin) charge(m, 'startle', 1);
  m.lastLevel = p.level;
  // talking keeps interest topped up, so a pause between phrases does not drop the attentive look
  if (p.speaking) m.drives.interest = Math.max(m.drives.interest, MIND.speakingInterest);

  for (const s of MIND_STATES) m.scores[s] = clamp01(STATES[s].score(p, m.drives));

  const cur = m.state;
  const def = STATES[cur];
  const held = now - m.since;
  let curScore = m.scores[cur];
  if (held > def.maxMs) curScore *= MIND.tired;
  else if (curScore > 0) curScore += MIND.inertia;

  let best: MindState = 'calm';
  let bestScore = -1;
  for (const s of MIND_STATES) {
    if (s === cur || (m.cooldown[s] ?? 0) > now) continue;
    const v = m.scores[s];
    if (s !== 'calm' && s !== 'thinking' && v < MIND.enter) continue;
    if (v > bestScore) {
      best = s;
      bestScore = v;
    }
  }

  const leaving = cur !== 'calm' && curScore < MIND.exit;
  // a state whose condition is gone outright (the person started talking) does not sit out its hold
  const canLeave = held >= def.minMs || m.scores[cur] === 0;
  const switchTo =
    (STATES[best].urgent && !def.urgent && bestScore >= MIND.urgentAt) ||
    (canLeave && (bestScore > curScore || leaving));

  if (!switchTo) {
    if (m.scores[cur] > m.peak) m.peak = m.scores[cur];
    return false;
  }
  if (def.cooldownMs) m.cooldown[cur] = now + def.cooldownMs;
  for (const d of def.drains ?? []) m.drives[d] *= MIND.drain;
  m.state = best;
  m.since = now;
  m.peak = Math.max(bestScore, 0);
  return true;
}

/** What the face should show for the state in place. */
export function intent(m: Mind, now: number): Intent {
  const d = STATES[m.state];
  const strength = ramp(m.peak, MIND.enter, 1);
  const fresh = Math.min(d.maxI, 1 + Math.round(strength * (d.maxI - 1)));
  const intensity = Math.max(d.minI ?? 1, fresh - Math.floor((now - m.since) / MIND.decayStepMs));
  return {
    state: m.state, family: d.family, valence: d.valence, arousal: d.arousal, intensity,
    abrupt: d.abrupt === true, idle: d.idle === true,
  };
}

/**
 * The feeling underneath whatever state is showing: while Tomi is thinking, the state is
 * `thinking`, but a rude message has still stung. Read straight off the drives.
 */
export function feeling(m: Mind): { valence: number; intensity: number } {
  const up = Math.max(m.drives.joy, m.drives.warmth);
  const down = Math.max(m.drives.hurt, m.drives.concern);
  const strong = Math.max(up, down);
  return { valence: up - down, intensity: strong < 0.2 ? 1 : 1 + Math.round(strong * 2) };
}

/**
 * How strong the model's face may be, given the local feeling. The model wins on what the
 * feeling is; a strong local feeling of the opposite sign only tones its face down, so a
 * cheerful reply to an insult reads as forgiving rather than oblivious. Null: no cap.
 */
export function reconcile(
  model: { valence: number; intensity: number } | null | undefined,
  local: { valence: number; intensity: number },
): number | null {
  if (!model) return null;
  const opposed = Math.abs(local.valence) >= 0.3 && Math.abs(model.valence) >= 0.3 &&
    Math.sign(local.valence) !== Math.sign(model.valence);
  if (!opposed || local.intensity < 2 || model.intensity <= 2) return null;
  return Math.max(2, model.intensity - 2);
}
