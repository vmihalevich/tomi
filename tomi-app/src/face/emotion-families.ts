/**
 * The emotion taxonomy: every canonical emotion's family, intensity and place on the mood
 * plane, plus the aliases that fold retired and near-duplicate names onto a canonical one.
 *
 * `META` is the canonical list — face/emotions.ts builds `EMOTIONS` from exactly these keys,
 * in this order. `intensity` ranks faces within a family (1 barely there … 5 as far as it
 * goes); `valence` is -1..1, `arousal` 0..1; `abrupt` marks faces that may cut in instantly
 * rather than being blended to. Data only: no imports, so anything may depend on it.
 */

export type Family =
  | 'calm' | 'joy' | 'love' | 'sly' | 'thought' | 'surprise' | 'sadness' | 'fear'
  | 'anger' | 'dislike' | 'shy' | 'sleep' | 'body' | 'system' | 'activity';

type Intensity = 1 | 2 | 3 | 4 | 5;

export interface EmotionMeta {
  family: Family;
  intensity: Intensity;
  valence: number;
  arousal: number;
  abrupt?: true;
}

const m = (
  family: Family, intensity: Intensity, valence: number, arousal: number, abrupt?: 'abrupt',
): EmotionMeta => (abrupt ? { family, intensity, valence, arousal, abrupt: true } : { family, intensity, valence, arousal });

export const META = {
  // ---- calm ----
  NEUTRAL: m('calm', 1, 0, 0.2),
  CALM: m('calm', 1, 0.2, 0.12),
  DISTRACTED: m('calm', 1, 0, 0.3),
  SERENE: m('calm', 2, 0.35, 0.08),
  COZY: m('calm', 2, 0.4, 0.1),
  NODDING: m('calm', 2, 0.4, 0.4),
  // ---- joy ----
  SMILE: m('joy', 1, 0.55, 0.35),
  HOPEFUL: m('joy', 2, 0.45, 0.45),
  GIGGLING: m('joy', 2, 0.75, 0.65),
  HAPPY: m('joy', 3, 0.7, 0.5),
  EXCITED: m('joy', 4, 0.8, 0.85),
  PAYDAY: m('joy', 4, 0.6, 0.75),
  LAUGHING: m('joy', 4, 0.85, 0.8),
  ECSTATIC: m('joy', 5, 0.95, 0.95),
  // ---- love ----
  FOND: m('love', 2, 0.6, 0.3),
  WINK: m('love', 2, 0.55, 0.45),
  KISSING: m('love', 3, 0.8, 0.5),
  LOVE: m('love', 4, 0.85, 0.5),
  // ---- sly ----
  SMUG: m('sly', 2, 0.4, 0.4),
  TONGUE_OUT: m('sly', 2, 0.65, 0.7),
  DEVILISH: m('sly', 3, 0.25, 0.6),
  GLOATING: m('sly', 4, 0.45, 0.6),
  // ---- thought ----
  LISTENING: m('thought', 1, 0.2, 0.5),
  CURIOUS: m('thought', 2, 0.25, 0.55),
  THINKING: m('thought', 2, 0, 0.35),
  FOCUSED: m('thought', 3, 0.05, 0.5),
  CONFUSED: m('thought', 3, -0.2, 0.45),
  DAWNING: m('thought', 3, 0.4, 0.6),
  INSPIRED: m('thought', 4, 0.6, 0.7),
  // ---- surprise ----
  SURPRISED: m('surprise', 3, 0.1, 0.8, 'abrupt'),
  STARTLED: m('surprise', 4, -0.2, 0.85, 'abrupt'),
  AMAZED: m('surprise', 4, 0.4, 0.75),
  MINDBLOWN: m('surprise', 5, 0.15, 0.9, 'abrupt'),
  // ---- sadness ----
  SIGHING: m('sadness', 1, -0.3, 0.2),
  MELANCHOLY: m('sadness', 1, -0.45, 0.15),
  PLEADING: m('sadness', 2, -0.3, 0.45),
  SAD: m('sadness', 3, -0.6, 0.2),
  CRYING: m('sadness', 4, -0.85, 0.5),
  SOBBING: m('sadness', 5, -0.95, 0.6),
  // ---- fear ----
  WORRIED: m('fear', 2, -0.4, 0.6),
  SCARED: m('fear', 3, -0.6, 0.9, 'abrupt'),
  PANICKED: m('fear', 4, -0.7, 0.95),
  TERRIFIED: m('fear', 5, -0.8, 0.95, 'abrupt'),
  // ---- anger ----
  IMPATIENT: m('anger', 1, -0.3, 0.55),
  OFFENDED: m('anger', 1, -0.45, 0.45),
  ANNOYED: m('anger', 2, -0.45, 0.45),
  ANGRY: m('anger', 3, -0.7, 0.8),
  FURIOUS: m('anger', 5, -0.85, 0.95),
  // ---- dislike ----
  SKEPTICAL: m('dislike', 1, -0.1, 0.4),
  BORED: m('dislike', 1, -0.35, 0.1),
  EYEROLL: m('dislike', 2, -0.4, 0.5),
  NOPE: m('dislike', 2, -0.3, 0.45),
  DISGUSTED: m('dislike', 4, -0.6, 0.5),
  // ---- shy ----
  SHY: m('shy', 1, 0.3, 0.4),
  EMBARRASSED: m('shy', 2, -0.25, 0.5),
  GUILTY: m('shy', 3, -0.45, 0.35),
  MORTIFIED: m('shy', 5, -0.6, 0.7),
  // ---- sleep ----
  TIRED: m('sleep', 1, -0.2, 0.08),
  STRETCHING: m('sleep', 1, 0.2, 0.3),
  YAWNING: m('sleep', 2, -0.05, 0.05),
  SLEEPY: m('sleep', 2, 0.05, 0.05),
  EXHAUSTED: m('sleep', 3, -0.35, 0.05),
  DOZING: m('sleep', 4, 0.15, 0.02),
  SNOOZY: m('sleep', 4, 0.1, 0.02),
  SLEEPING: m('sleep', 5, 0.1, 0),
  // ---- body ----
  HUNGRY: m('body', 1, -0.1, 0.3),
  HICCUP: m('body', 1, 0, 0.5, 'abrupt'),
  COLD: m('body', 2, -0.2, 0.45),
  HOT: m('body', 2, -0.25, 0.5),
  PRESNEEZE: m('body', 2, -0.05, 0.5),
  COUGHING: m('body', 2, -0.2, 0.4, 'abrupt'),
  SNEEZING: m('body', 3, 0, 0.6, 'abrupt'),
  SICK: m('body', 3, -0.5, 0.2),
  DIZZY: m('body', 3, -0.2, 0.6),
  NAUSEOUS: m('body', 4, -0.6, 0.3),
  HIT: m('body', 4, -0.5, 0.9, 'abrupt'),
  // ---- system ----
  SCANNING: m('system', 1, 0, 0.4),
  BUFFERING: m('system', 1, -0.05, 0.25),
  BOOTING: m('system', 2, 0.1, 0.5),
  OFFLINE: m('system', 3, -0.2, 0.02),
  ZAPPED: m('system', 4, -0.3, 0.9, 'abrupt'),
  // ---- activity ----
  DREAMY: m('activity', 1, 0.35, 0.15),
  READING: m('activity', 2, 0.05, 0.3),
  WRITING: m('activity', 2, 0.05, 0.45),
  EATING: m('activity', 2, 0.4, 0.3),
  VIBING: m('activity', 2, 0.55, 0.5),
  CODING: m('activity', 3, 0.1, 0.55),
  SINGING: m('activity', 3, 0.6, 0.6),
  SHOOTING: m('activity', 4, 0.1, 0.8),
  PARTY: m('activity', 5, 0.85, 0.9),
} as const satisfies Record<string, EmotionMeta>;

export type EmotionName = keyof typeof META;

export const CANONICAL: readonly EmotionName[] = Object.keys(META) as EmotionName[];

/** An alias names its canonical face, optionally pinned to one rendition (variant index). */
type AliasTarget = EmotionName | readonly [EmotionName, number];

export const ALIASES: Readonly<Record<string, AliasTarget>> = {
  // calm
  MELLOW: 'CALM', SETTLED: 'CALM', WAITING: 'CALM', WANDERING: 'DISTRACTED',
  SOFT: 'COZY', CONTENT: 'COZY', SATED: 'COZY', RELIEVED: 'COZY',
  AGREEING: 'NODDING', AGREE_EAGER: 'NODDING', AGREE_CALM: 'NODDING', AGREE_TENSE: 'NODDING',
  AGREE_LAUGHING: 'NODDING',
  // joy
  POLITE: 'SMILE', SALUTING: 'SMILE',
  CHEERFUL: 'HAPPY', RADIANT: 'HAPPY', PLEASED: 'HAPPY',
  GIGGLE: 'GIGGLING', CLOWNING: 'GIGGLING',
  TRIUMPHANT: 'EXCITED', REJOICING: 'ECSTATIC', GREEDY: 'PAYDAY',
  // love
  TOUCHED: 'FOND', GRATEFUL: 'FOND',
  FLIRTY: 'WINK', PLAYFUL: 'WINK', TEASING: 'WINK', CONSPIRATORIAL: 'WINK',
  // sly
  PROUD: 'SMUG', CONFIDENT: 'SMUG', AMUSED: 'SMUG', WRY: 'SMUG', SASSY: 'SMUG',
  MISCHIEVOUS: 'SMUG', SCHEMING: 'DEVILISH', MENACING: 'DEVILISH',
  // thought
  INTERESTED: 'CURIOUS', INTRIGUED: 'CURIOUS', ALERT: 'CURIOUS', EXPECTANT: 'CURIOUS',
  HMM: 'THINKING', PONDERING: 'THINKING', DELIBERATING: 'THINKING', RECONSIDERING: 'THINKING',
  RECALLING: 'THINKING', CALCULATING: 'THINKING', SEARCHING: 'THINKING', PENSIVE: 'THINKING',
  WONDERING: 'THINKING',
  CONCENTRATING: 'FOCUSED', DETERMINED: 'FOCUSED', STRAINING: 'FOCUSED', SQUINTING: ['FOCUSED', 2],
  DAZZLED: ['FOCUSED', 2],
  STUMPED: 'CONFUSED', FORGETTING: 'CONFUSED',
  CLICKED: 'DAWNING', REALIZING: 'DAWNING',
  // surprise
  IMPRESSED: 'SURPRISED', STUNNED: 'SURPRISED', AGHAST: 'SURPRISED',
  FLINCHING: 'STARTLED', STARSTRUCK: 'AMAZED', ADMIRING: 'AMAZED',
  // sadness
  DISAPPOINTED: 'MELANCHOLY', RESIGNED: 'MELANCHOLY', NOSTALGIC: 'MELANCHOLY',
  WISTFUL: 'MELANCHOLY',
  REJECTED: 'SAD', SYMPATHETIC: 'SAD', SOAKED: ['SAD', 3],
  VULNERABLE: 'PLEADING', DESPAIR: 'CRYING', HEARTBROKEN: 'CRYING',
  // fear
  NERVOUS: 'WORRIED', DREAD: 'WORRIED', OVERWHELMED: 'PANICKED', HORRIFIED: 'TERRIFIED',
  // anger
  GRUMPY: 'ANNOYED', FROWNING: 'ANNOYED', ITCHY: 'ANNOYED',
  POUTING: 'OFFENDED', INDIGNANT: 'OFFENDED', BETRAYED: 'OFFENDED',
  SEETHING: 'ANGRY',
  // dislike
  DOUBTFUL: 'SKEPTICAL', SUSPICIOUS: 'SKEPTICAL', QUIZZICAL: 'SKEPTICAL',
  UNIMPRESSED: 'BORED', DEADPAN: 'BORED', DISMISSIVE: 'BORED', RELUCTANT: 'BORED',
  LOAFING: 'BORED',
  NAH: 'NOPE', DENY_PLAIN: 'NOPE', DENY_TENSE: 'NOPE', DENY_PANIC: 'NOPE', DENY_COY: 'NOPE',
  DENY_LAUGHING: 'NOPE',
  // shy
  COY: 'SHY', FLATTERED: 'SHY', DEFERENTIAL: 'SHY',
  AWKWARD: 'EMBARRASSED', FLUSTERED: 'EMBARRASSED', APOLOGETIC: 'GUILTY',
  // sleep
  LISTLESS: 'TIRED', BREATHLESS: 'EXHAUSTED', WAKING: 'STRETCHING',
  // body
  SORE: 'SICK', WINCING: 'SICK', FEVERISH: 'SICK',
  QUEASY: 'NAUSEOUS', VOMITING: 'NAUSEOUS',
  WOOZY: 'DIZZY', DECEASED: 'DIZZY', HYPNOTIZED: ['DIZZY', 1],
  FROZEN: 'COLD', MELTING: ['HOT', 2], OVERHEATING: 'HOT',
  // system
  BLANKING: 'BUFFERING', LOWPOWER: 'OFFLINE', GLITCHING: 'ZAPPED',
  // activity
  HUMMING: 'SINGING', WHISTLING: 'SINGING',
};

const isCanonical = (name: string): name is EmotionName => Object.hasOwn(META, name);

/** The canonical name and the pinned rendition, if any; `undefined` for an unknown name. */
export function resolveEmotion(name: string): { name: EmotionName; variant?: number } | undefined {
  if (isCanonical(name)) return { name };
  // dev only: `NAME-vN` pins one rendition, for `/emotion` and the harnesses
  // `?.`: node scripts load this module outside Vite, where `import.meta.env` is undefined
  if (import.meta.env?.DEV) {
    const m = /^([A-Z_]+)-V(\d+)$/i.exec(name);
    const n = m?.[1].toUpperCase();
    if (m && n && isCanonical(n)) return { name: n, variant: Number(m[2]) };
  }
  const a = Object.hasOwn(ALIASES, name) ? ALIASES[name] : undefined;
  if (a === undefined) return undefined;
  return typeof a === 'string' ? { name: a } : { name: a[0], variant: a[1] };
}

/** Canonical name for a canonical or alias name; unknown names pass through unchanged. */
export const canonical = (name: string): string => resolveEmotion(name)?.name ?? name;

export const isEmotionName = (name: string): boolean => resolveEmotion(name) !== undefined;

export const metaOf = (name: string): EmotionMeta | undefined => {
  const r = resolveEmotion(name);
  return r ? META[r.name] : undefined;
};
