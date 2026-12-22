/**
 * Numbers and pure decisions for Tomi's own life: idle initiative, naps, the bedtime nudge,
 * the weather sense and the ambient ear. No DOM and no imports, so the headless check
 * (`scripts/check-life.mjs`) can drive every decision here with a seeded random source.
 */

type Rand = () => number;

const MIN = 60_000;

export const LIFE = {
  /** one event per this much awake idle; drawn uniformly, redrawn after each event */
  initiativeGapMs: [4 * MIN, 25 * MIN] as const,
  /** share of events that go to the model when it is reachable; the rest are wordless */
  modelShare: 0.5,
  /** the client's own ceiling on unprompted model lines; the server's is higher */
  modelPerDay: 10,
  /** after a failed model line, stay wordless for this long */
  modelBackoffMs: 60 * MIN,
  /** a balance below this (micro-dollars) is left for the person to spend */
  minCreditsMicros: 20_000,
  /** a reply shown or a message sent this recently means the conversation is still live */
  conversationQuietMs: 3 * MIN,
  /** lines kept to tell the model what not to repeat */
  avoidKeep: 6,

  /** daytime naps end on their own; a night's sleep lasts until morning */
  napMs: [15 * MIN, 40 * MIN] as const,
  wakeHour: 7,
  wakeJitterMs: 50 * MIN,

  bedtime: { from: [0, 30] as const, to: [5, 0] as const, idleMs: 25 * MIN, presenceMs: 15 * MIN },

  weather: {
    relocateMs: 30 * MIN,
    /** at most one remark per this long, however much the sky changes */
    reactGapMs: 45 * MIN,
    /** a change not shown within this long is history, not news */
    pendingMs: 20 * MIN,
    modelShare: 0.3,
    hotC: 30,
    coldC: -10,
    windMs: 12,
  },

  ambient: {
    gapMs: [10 * MIN, 20 * MIN] as const,
    recordMs: 10_000,
    /** someone was touching the app this recently: they are not "the room" */
    idleBeforeMs: 60_000,
  },
} as const;

export const between = (r: Rand, [lo, hi]: readonly [number, number]): number => lo + r() * (hi - lo);

// ---- model-line kinds ----

export type ModelKind = 'checkin' | 'recall' | 'joke' | 'silly' | 'advice' | 'wisdom' | 'thought';
export type BodyKind = 'yawn' | 'stretch' | 'sneeze' | 'toot' | 'ponder' | 'hum' | 'daydream';

/**
 * Unprompted advice and wisdom read as a wellness app rather than a friend, so they are rare
 * (advice) or off (wisdom); remembering something the person said is what a friend does.
 */
export const MODEL_KINDS: Record<ModelKind, number> = {
  checkin: 3, recall: 4, joke: 2, silly: 2, advice: 0.5, wisdom: 0, thought: 2,
};

/** Wordless acts; a fart is funnier for being rare. */
export const BODY_KINDS: Record<BodyKind, number> = {
  yawn: 3, stretch: 2, sneeze: 1.5, toot: 0.7, ponder: 2.5, hum: 2, daydream: 2,
};

/** Not for somebody who has just told something painful. */
const LIGHT: ReadonlySet<string> = new Set(['joke', 'silly', 'advice', 'wisdom', 'toot', 'hum']);

/**
 * A weighted draw that never repeats the previous kind. Advice is for the daytime; at night
 * the sillier and softer kinds fit, and the morning is no time for a fart.
 */
export function pickKind<K extends string>(
  weights: Record<K, number>,
  last: string | null,
  r: Rand,
  hour: number,
  gentle = false,
): K {
  const adjust = (k: string, w: number): number => {
    if (k === last || (gentle && LIGHT.has(k))) return 0;
    if (k === 'advice' && (hour < 8 || hour >= 22)) return 0;
    if (k === 'toot' && hour < 10) return 0;
    if ((k === 'yawn' || k === 'daydream') && (hour >= 22 || hour < 7)) return w * 1.8;
    return w;
  };
  const entries = (Object.entries(weights) as [K, number][]).map(([k, w]) => [k, adjust(k, w)] as const);
  const total = entries.reduce((n, [, w]) => n + w, 0);
  let x = r() * total;
  for (const [k, w] of entries) {
    if ((x -= w) < 0) return k;
  }
  return entries.find(([, w]) => w > 0)![0];
}

// ---- sleep ----

/**
 * When a sleep that starts now ends. By day a nap; started in the evening or the small hours,
 * the morning after, with some jitter so the bot does not wake on the minute.
 */
export function wakeAt(start: Date, r: Rand, nightFrom: number, nightTo: number): number {
  const h = start.getHours();
  const night = h >= nightFrom || h < nightTo;
  if (!night) return start.getTime() + between(r, LIFE.napMs);
  const w = new Date(start);
  if (h >= nightFrom) w.setDate(w.getDate() + 1);
  w.setHours(LIFE.wakeHour, 0, 0, 0);
  return w.getTime() + r() * LIFE.wakeJitterMs;
}

// ---- bedtime ----

const minutes = (hm: readonly [number, number]): number => hm[0] * 60 + hm[1];

export function inBedtimeWindow(d: Date): boolean {
  const m = d.getHours() * 60 + d.getMinutes();
  return m >= minutes(LIFE.bedtime.from) && m < minutes(LIFE.bedtime.to);
}

/** the night a bedtime nudge belongs to: 00:30–05:00 counts as the evening before */
export function nightKey(d: Date): string {
  const n = new Date(d.getTime() - 12 * 3600_000);
  return `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`;
}

export function bedtimeDue(o: {
  now: Date;
  idleMs: number;
  /** since the pointer last moved */
  pointerMs: number;
  focused: boolean;
  lastNight: string | null;
}): boolean {
  if (!inBedtimeWindow(o.now)) return false;
  if (o.lastNight === nightKey(o.now)) return false;
  if (o.idleMs < LIFE.bedtime.idleMs) return false;
  // nobody at the machine means nobody to send to bed
  return o.focused || o.pointerMs < LIFE.bedtime.presenceMs;
}

// ---- weather ----

export interface Sky {
  code: string;
  tempC: number | null;
  windMs: number | null;
}

const WET = new Set(['drizzle', 'rain', 'showers', 'sleet', 'thunder']);
const FAIR = new Set(['clear', 'mainly_clear', 'partly_cloudy']);

/**
 * What changed outside that a friend glancing out of the window would remark on, or null.
 * The first reading of a session is never news: it is how things already were.
 */
export function weatherChange(prev: Sky | null, next: Sky): string | null {
  if (!prev) return null;
  const W = LIFE.weather;
  if (next.code === 'thunder' && prev.code !== 'thunder') return 'thunder';
  if (next.code === 'snow' && prev.code !== 'snow') return 'snow_started';
  if (WET.has(next.code) && !WET.has(prev.code) && prev.code !== 'snow') return 'rain_started';
  if (FAIR.has(next.code) && (WET.has(prev.code) || prev.code === 'snow')) return 'cleared';
  if (next.tempC != null && prev.tempC != null) {
    if (next.tempC >= W.hotC && prev.tempC < W.hotC) return 'very_hot';
    if (next.tempC <= W.coldC && prev.tempC > W.coldC) return 'very_cold';
  }
  if (next.windMs != null && prev.windMs != null && next.windMs >= W.windMs && prev.windMs < W.windMs) {
    return 'windy';
  }
  return null;
}

// ---- recent lines ----

export function remember(list: readonly string[], line: string, keep: number = LIFE.avoidKeep): string[] {
  const s = line.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!s) return [...list];
  return [...list.filter((x) => x !== s), s].slice(-keep);
}
