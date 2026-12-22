/**
 * What the face does between the person's phrase and the first word of the reply: the pure
 * half. No DOM, no clock, no Math.random, so `scripts/check-alive.mjs` drives it seeded.
 *
 * A turn is read for its *kind* (question, joke, command, greeting, something sad, praise or
 * rudeness), and the kind picks an opening beat and weights the pool the rest of the wait
 * draws from. Beats are described by family, intensity and tone — never by emotion name — so the catalogue in
 * `face/emotion-families.ts` stays the one authority on what a face means.
 */

import { toneOf } from './appraise';
import { yesNo } from './delivery-model';
import { momentOf } from './moment';

export type TurnKind =
  | 'question' | 'joke' | 'command' | 'greeting' | 'sad' | 'praise' | 'rude' | 'exclaim' | 'statement';

/**
 * Russian and English word hints on top of punctuation, which every language shares. The
 * lists only bias a beat: a miss in another language falls back to the punctuation reading,
 * never to a wrong face.
 */
// `\b` is ASCII-only even under /u, so Cyrillic needs explicit letter boundaries
const S = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';
const rx = (src: string): RegExp => new RegExp(src, 'iu');

const LAUGH = rx(`${S}(?:(?:ха){2,}|(?:хе){2,}|(?:ах){2,}|(?:ha){2,}|(?:he){2,}|lol|lmao|ор+у|ржу)${E}|\\)\\)+|:\\)|:D|xD|😂|🤣|😆|😄|😁`);
const JOKE = rx(`${S}(?:шутк|анекдот|прикол|смешн|joke|funny|kidding)`);
const GREET = rx(`^(?:прив(?:ет|ки)?|здравствуй(?:те)?|здоров(?:о)?|хай|добр(?:ое|ый|ой)\\s+(?:утро|день|вечер|ночи)|hi|hello|hey|yo|good\\s+(?:morning|evening|afternoon)|hola|salut|bonjour|ciao|hallo)${E}`);
/** imperative openings: a request to do something, answered with a quick "on it" nod */
const COMMAND = rx(`^(?:пожалуйста\\s+)?(?:включи|выключи|поставь|напомни|расскажи|покажи|найди|открой|сделай|давай|спой|переключи|измени|смени|запомни|забудь|посчитай|переведи|set|turn|play|remind|tell|show|find|open|make|sing|switch|change|remember|forget|count|translate|please)${E}`);
const QUESTION = /[?？؟՞]\s*$/;
const QWORD = rx(`^(?:кто|что|где|когда|почему|зачем|как|какой|какая|какие|сколько|чей|разве|who|what|where|when|why|how|which|whose|is|are|do|does|did|can|could|would|will|should)${E}`);

export function classifyTurn(text: string): TurnKind {
  const t = String(text ?? '').trim();
  if (!t) return 'statement';
  const moment = momentOf(t);
  if (moment === 'crisis' || moment === 'heavy') return 'sad';
  if (LAUGH.test(t) || JOKE.test(t)) return 'joke';
  if (GREET.test(t) && t.length < 40) return 'greeting';
  const tone = toneOf(t);
  if (tone === 'sad' || tone === 'rude') return tone;
  if (QUESTION.test(t) || QWORD.test(t)) return 'question';
  if (tone === 'praise') return 'praise';
  if (COMMAND.test(t)) return 'command';
  if (/!\s*$/.test(t)) return 'exclaim';
  return 'statement';
}

/** A face asked for by place in the taxonomy rather than by name. */
export interface FaceAsk {
  family: 'thought' | 'joy' | 'love' | 'calm' | 'surprise' | 'shy' | 'sadness';
  maxI: number;
  valence: number;
  arousal: number;
}

export type GazePath =
  /** up and to one side, held: the classic "let me think" */
  | 'aside'
  /** an arc across the top of the eye, side to side: eyes rolling while pondering */
  | 'roll'
  /** a short look down, as if checking something */
  | 'down'
  /** eyes sweep straight up and stay: peering at the thought */
  | 'up'
  /** side to side along a line, then the next: reading */
  | 'read'
  /** straight back at the person */
  | 'center';

export interface Beat {
  id: string;
  ms: number;
  /** null keeps whatever face is showing — always the case under a heavy mood */
  face: FaceAsk | null;
  gaze?: GazePath;
  gesture?: { kind: 'nod' | 'tilt' | 'shake'; mood: 'calm' | 'amused' | 'eager' | 'coy' | 'weary' | 'plain'; count?: number; speed?: number };
  overlays?: ('thoughts' | 'question' | 'idea')[];
}

const THINK: FaceAsk = { family: 'thought', maxI: 2, valence: 0, arousal: 0.35 };
const LISTEN: FaceAsk = { family: 'thought', maxI: 1, valence: 0.2, arousal: 0.5 };
const CURIOUS: FaceAsk = { family: 'thought', maxI: 2, valence: 0.25, arousal: 0.55 };
const FOCUS: FaceAsk = { family: 'thought', maxI: 3, valence: 0.05, arousal: 0.5 };
const GRIN: FaceAsk = { family: 'joy', maxI: 2, valence: 0.7, arousal: 0.6 };
const SMILE: FaceAsk = { family: 'joy', maxI: 1, valence: 0.55, arousal: 0.35 };
const WARM: FaceAsk = { family: 'love', maxI: 2, valence: 0.6, arousal: 0.3 };
const BRIGHT: FaceAsk = { family: 'joy', maxI: 3, valence: 0.7, arousal: 0.5 };
const AHA: FaceAsk = { family: 'thought', maxI: 3, valence: 0.4, arousal: 0.6 };
const BASHFUL: FaceAsk = { family: 'shy', maxI: 1, valence: 0.3, arousal: 0.4 };
const STUNG: FaceAsk = { family: 'sadness', maxI: 1, valence: -0.35, arousal: 0.2 };

/** The first beat lands at once and says "I got that", in the register the turn asked for. */
const OPENERS: Record<TurnKind, Beat[]> = {
  question: [
    { id: 'tilt-curious', ms: 1300, face: CURIOUS, gesture: { kind: 'tilt', mood: 'plain', speed: 1 }, overlays: ['question'] },
    { id: 'hmm-up', ms: 1400, face: THINK, gaze: 'aside', overlays: ['question'] },
  ],
  joke: [
    { id: 'giggle', ms: 1300, face: GRIN, gesture: { kind: 'nod', mood: 'amused', count: 1 } },
    { id: 'smirk-roll', ms: 1400, face: SMILE, gaze: 'roll' },
  ],
  command: [
    { id: 'on-it', ms: 1000, face: LISTEN, gesture: { kind: 'nod', mood: 'eager', count: 1 } },
    { id: 'got-it', ms: 1100, face: FOCUS, gesture: { kind: 'nod', mood: 'calm', count: 1 } },
  ],
  greeting: [
    { id: 'hello', ms: 1300, face: BRIGHT, gesture: { kind: 'nod', mood: 'eager', count: 1 } },
    { id: 'hello-tilt', ms: 1300, face: SMILE, gesture: { kind: 'tilt', mood: 'coy', speed: 0.9 } },
  ],
  sad: [
    { id: 'soft', ms: 1600, face: WARM, gesture: { kind: 'tilt', mood: 'weary', speed: 1.3 } },
    { id: 'soft-nod', ms: 1500, face: WARM, gesture: { kind: 'nod', mood: 'weary', count: 1 } },
  ],
  praise: [
    { id: 'bashful', ms: 1400, face: BASHFUL, gaze: 'down', gesture: { kind: 'tilt', mood: 'coy', speed: 0.9 } },
    { id: 'beam', ms: 1300, face: SMILE, gesture: { kind: 'nod', mood: 'coy', count: 1 } },
  ],
  rude: [
    { id: 'stung', ms: 1500, face: STUNG, gaze: 'down' },
    { id: 'stung-tilt', ms: 1500, face: STUNG, gesture: { kind: 'tilt', mood: 'weary', speed: 1.2 } },
  ],
  exclaim: [
    { id: 'perk', ms: 1100, face: { family: 'surprise', maxI: 3, valence: 0.3, arousal: 0.7 } },
    { id: 'perk-nod', ms: 1100, face: CURIOUS, gesture: { kind: 'nod', mood: 'eager', count: 1 } },
  ],
  statement: [
    { id: 'uh-huh', ms: 1100, face: LISTEN, gesture: { kind: 'nod', mood: 'calm', count: 1 } },
    { id: 'listen-tilt', ms: 1200, face: LISTEN, gesture: { kind: 'tilt', mood: 'plain', speed: 0.8 } },
  ],
};

/**
 * The basic reactions: what Tomi does the instant a message is sent, before any network.
 * The model names one of these with each reply (`next`) as its guess for the user's next turn.
 */
export type Reaction = 'look' | 'ponder' | 'gotit' | 'nod' | 'shake';
export const REACTIONS: readonly Reaction[] = ['look', 'ponder', 'gotit', 'nod', 'shake'];
export const isReaction = (v: unknown): v is Reaction => REACTIONS.includes(v as Reaction);

const BASIC: Record<Reaction, Beat> = {
  look: { id: 'look-up', ms: 1300, face: FOCUS, gaze: 'up' },
  ponder: { id: 'ponder', ms: 1500, face: THINK, gaze: 'aside', gesture: { kind: 'tilt', mood: 'calm', speed: 1.2 }, overlays: ['thoughts'] },
  gotit: { id: 'i-see', ms: 1100, face: AHA, gaze: 'center', gesture: { kind: 'nod', mood: 'calm', count: 1 } },
  nod: { id: 'yes-yes', ms: 1200, face: SMILE, gaze: 'center', gesture: { kind: 'nod', mood: 'eager', count: 3, speed: 1.3 } },
  shake: { id: 'no-no', ms: 1200, face: LISTEN, gaze: 'center', gesture: { kind: 'shake', mood: 'plain', count: 3, speed: 1.3 } },
};

const YES = rx(`^(?:да|ага|угу|конечно|ок(?:ей)?|хорошо|давай|точно|верно|yes|yeah|yep|sure|ok(?:ay)?|right|exactly|of\\s+course)${E}`);
const NO = rx(`^(?:нет|неа|не\\s+(?:надо|хочу|нужно|знаю)|no|nope|nah|not\\s+really)${E}`);

/** How well each basic reaction suits a kind of turn; kinds absent keep their own openers. */
const KIND_REACTION: Partial<Record<TurnKind, Partial<Record<Reaction, number>>>> = {
  question: { ponder: 3, look: 3, gotit: 1 },
  command: { gotit: 3, nod: 3 },
  statement: { gotit: 3, nod: 2, ponder: 1 },
  exclaim: { look: 2, nod: 1, gotit: 1 },
};
/** what the model's guess adds to its reaction's weight */
const PRIOR_WEIGHT = 3;

/**
 * The first beat, chosen at once from the phrase and the guess the previous reply left. A
 * short yes or no is mirrored with a nod or a shake; otherwise the kind's weights plus the
 * prior decide; joke, greeting and sad keep their own warmer openers.
 */
export function instantBeat(
  kind: TurnKind, text: string, prior: Reaction | null, recent: readonly string[], r: Rand,
): Beat {
  const t = String(text ?? '').trim();
  const short = t.split(/\s+/).length <= 4;
  const said = short ? yesNo(t) : null;
  if (short && (said === 'yes' || YES.test(t))) return BASIC.nod;
  if (short && (said === 'no' || NO.test(t))) return BASIC.shake;
  const base = KIND_REACTION[kind];
  if (!base) return openingBeat(kind, recent, r);
  const w = new Map<Reaction, number>();
  for (const k of REACTIONS) w.set(k, base[k] ?? 0);
  if (prior) w.set(prior, (w.get(prior) ?? 0) + PRIOR_WEIGHT);
  for (const [k, v] of w) if (recent.includes(BASIC[k].id)) w.set(k, v * 0.5);
  let total = 0;
  for (const v of w.values()) total += v;
  let x = r() * total;
  for (const [k, v] of w) {
    x -= v;
    if (v > 0 && x <= 0) return BASIC[k];
  }
  return openingBeat(kind, recent, r);
}

/** What fills the rest of the wait. Weights per kind; 0 means "not for this kind". */
interface PoolEntry {
  beat: Beat;
  w: Partial<Record<TurnKind, number>> & { base: number };
}

const POOL: PoolEntry[] = [
  { beat: { id: 'look-aside', ms: 1600, face: THINK, gaze: 'aside', overlays: ['thoughts'] }, w: { base: 3, question: 4 } },
  { beat: { id: 'eye-roll', ms: 1500, face: THINK, gaze: 'roll' }, w: { base: 2, question: 3, joke: 2, sad: 0, rude: 0 } },
  { beat: { id: 'ponder-turn', ms: 1800, face: FOCUS, gaze: 'aside', gesture: { kind: 'tilt', mood: 'calm', speed: 1.4 } }, w: { base: 2, question: 3, joke: 1 } },
  { beat: { id: 'self-nod', ms: 1400, face: null, gaze: 'down', gesture: { kind: 'nod', mood: 'calm', count: 1.5 } }, w: { base: 2, command: 3, sad: 1 } },
  { beat: { id: 'check-down', ms: 1200, face: FOCUS, gaze: 'down' }, w: { base: 1, command: 3, joke: 0 } },
  { beat: { id: 'curious-tilt', ms: 1400, face: CURIOUS, gesture: { kind: 'tilt', mood: 'coy', speed: 1 } }, w: { base: 1, question: 2, greeting: 2, rude: 0 } },
  { beat: { id: 'grin-back', ms: 1300, face: GRIN, gaze: 'center', gesture: { kind: 'nod', mood: 'amused', count: 1 } }, w: { base: 0, joke: 4, greeting: 2, praise: 2 } },
  { beat: { id: 'warm-look', ms: 1700, face: WARM, gaze: 'center' }, w: { base: 0, sad: 4, greeting: 1, praise: 3 } },
  { beat: { id: 'tiny-shake', ms: 1300, face: THINK, gesture: { kind: 'shake', mood: 'calm', count: 1 } }, w: { base: 1, question: 1, sad: 0, greeting: 0, praise: 0, rude: 0 } },
  { beat: { id: 'meet-eyes', ms: 1100, face: null, gaze: 'center' }, w: { base: 1 } },
];

/** What each kind of lookup looks like from outside; the name comes from the server as the tool starts. */
const TOOL_BEATS: [RegExp, Beat][] = [
  [/^(?:memory_search|chat_search|reading_progress)$/, { id: 'recall', ms: 1900, face: THINK, gaze: 'up', overlays: ['thoughts'] }],
  [/^(?:search_web|get_weather)$/, { id: 'look-up-web', ms: 2600, face: FOCUS, gaze: 'read' }],
  [/^(?:reminders_|memory_|update_user_profile)/, { id: 'note-down', ms: 1500, face: FOCUS, gaze: 'down', gesture: { kind: 'nod', mood: 'calm', count: 1 } }],
  [/^(?:calculate|get_time_info)$/, { id: 'count', ms: 1400, face: THINK, gaze: 'roll' }],
];
export const toolBeat = (name: string): Beat | null => TOOL_BEATS.find(([re]) => re.test(name))?.[1] ?? null;

/** After this long the wait is long enough that "oh, I have it" reads as the reply coming. */
const AHA_AFTER_MS = 2600;
const AHA_BEAT: Beat = { id: 'aha', ms: 1300, face: AHA, gaze: 'center', overlays: ['idea'] };

export const WAIT = {
  /** each beat's length is scaled by a draw in this range, so no two waits share a rhythm */
  jitter: [0.8, 1.3] as const,
  /** beats remembered across turns: none of them opens or follows within this window */
  avoidKeep: 4,
  /** a wait this long has gone wrong somewhere; the cover lets go */
  maxMs: 30_000,
  /** a beat has been seen after this long and may give way to news */
  seenMs: 600,
  ahaAfterMs: AHA_AFTER_MS,
} as const;

type Rand = () => number;

function weighted<T>(items: { v: T; w: number }[], r: Rand): T | null {
  let total = 0;
  for (const it of items) total += it.w;
  if (total <= 0) return null;
  let x = r() * total;
  for (const it of items) if ((x -= it.w) < 0) return it.v;
  return items[items.length - 1].v;
}

/** The opening beat for this kind, avoiding the ones used lately. */
export function openingBeat(kind: TurnKind, recent: readonly string[], r: Rand): Beat {
  const opts = OPENERS[kind];
  const fresh = opts.filter((b) => !recent.includes(b.id));
  const from = fresh.length ? fresh : opts;
  return from[Math.floor(r() * from.length) % from.length];
}

/**
 * The next beat of a wait already `elapsedMs` long. `used` is this wait's own beats; the aha
 * beat is offered once, late, and only to kinds where a lightbulb is not a non sequitur.
 */
export function nextBeat(
  kind: TurnKind, elapsedMs: number, used: readonly string[], recent: readonly string[], r: Rand,
): Beat {
  const last = used[used.length - 1];
  if (
    elapsedMs >= AHA_AFTER_MS && !used.includes(AHA_BEAT.id) &&
    (kind === 'question' || kind === 'command' || kind === 'statement') && r() < 0.35
  ) return AHA_BEAT;
  const items = POOL
    .filter((p) => p.beat.id !== last)
    .map((p) => {
      let w = p.w[kind] ?? p.w.base;
      if (used.includes(p.beat.id)) w *= 0.3;
      if (recent.includes(p.beat.id)) w *= 0.5;
      return { v: p.beat, w };
    });
  return weighted(items, r) ?? POOL[0].beat;
}

export const beatIds = (): string[] => [
  ...new Set([...Object.values(OPENERS).flat(), ...POOL.map((p) => p.beat), AHA_BEAT].map((b) => b.id)),
];

/** Gaze offset (GB px) of a path at progress `p` 0..1, side `dir` ±1. Inside the ±11/±6 socket. */
export function gazeAt(path: GazePath, p: number, dir: number): { x: number; y: number } {
  const e = p <= 0 ? 0 : p >= 1 ? 1 : p * p * (3 - 2 * p);
  switch (path) {
    case 'aside': {
      const k = Math.min(1, p / 0.3);
      const s = k * k * (3 - 2 * k);
      return { x: 8 * dir * s, y: -6 * s };
    }
    case 'roll': {
      // starts low on one side, sweeps over the top, lands on the other
      const a = Math.PI * e;
      return { x: -9 * dir * Math.cos(a), y: -5 * Math.sin(a) - 1 };
    }
    case 'down': {
      const k = Math.min(1, p / 0.25);
      return { x: 2 * dir * k, y: 4 * k };
    }
    case 'up': {
      const k = Math.min(1, p / 0.35);
      const s = k * k * (3 - 2 * k);
      return { x: 1.5 * dir * s, y: -6 * s };
    }
    case 'read': {
      // three lines: a slow run to the right, a quick return
      const line = (p * 3) % 1;
      return { x: line < 0.85 ? -6 + (line / 0.85) * 12 : 6 - ((line - 0.85) / 0.15) * 12, y: 1 + Math.floor(Math.min(2.99, p * 3)) };
    }
    case 'center':
      return { x: 0, y: 0 };
  }
}
