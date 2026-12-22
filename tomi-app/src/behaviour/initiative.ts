import { S } from '@/settings/store';
import { app } from '@/app/state';
import { getEmotion } from '@/face/state';
import { showAnswer } from '@/ui/reply';
import { parseReply } from '@/ai/protocol';
import { ApiError } from '@/ai/backend';
import { callInitiative, initiativeRoute, markUnprompted, credits, type InitiativeAsk } from '@/ai/client';
import { playSnd } from '@/audio/sounds';
import { speak, ttsAvailable } from '@/audio/tts';
import { listening } from '@/audio/stt';
import { ambientListening, abortAmbient, listenRoom, micGranted } from '@/audio/ambient-listen';
import { wxCurrent, wxRelocate } from '@/scenes/weather-source';
import type { WeatherCode } from '@/i18n/weather';
import type { ChatMessage } from '@/ai/types';
import { faceClaim } from './index';
import { PRIORITY } from './priority';
import { moodFromEmotion } from './affect';
import { playReply } from './mood-hold';
import { noteAddressed } from './mind';
import { activeChoreo } from './choreo';
import { signals } from './signals';
import { companySpoke, gentleNow, welcome } from './company';
import { bodyAct, reactToRoom, reactToSky } from './body';
import {
  LIFE, BODY_KINDS, MODEL_KINDS, between, pickKind, bedtimeDue, nightKey, weatherChange, remember,
  type BodyKind, type ModelKind, type Sky,
} from './life-model';

/**
 * Tomi's own life between conversations: now and then a wordless act or a line of its own,
 * one bedtime nudge on a late night, a glance at the weather when it changes, and a face
 * pulled at what the room sounds like.
 *
 * Restraint is the feature. Everything here runs at `PRIORITY.spontaneous` or answers through
 * the reply funnel only after checking that nobody is talking, nothing is open, the tab is in
 * view and the bot is awake. Model lines are billed, so they also need `S.proactive`, a
 * signed-in backend, credit to spare, and room under two daily ceilings (here and on the
 * server). Any failure on that path falls back to silence or a wordless act — never an error
 * on screen for something the person did not ask for.
 */

const KEY = 'tomi.life';

interface Stored {
  day: string;
  /** unprompted model lines today */
  models: number;
  /** what Tomi said unprompted lately, so it is not said again */
  recent: string[];
  lastModel: string | null;
  lastBody: string | null;
  /** the night a bedtime nudge was last given (`nightKey`) */
  bedtime: string | null;
}

const today = (): string => new Date().toDateString();

function load(): Stored {
  const blank: Stored = { day: today(), models: 0, recent: [], lastModel: null, lastBody: null, bedtime: null };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank;
    const s = { ...blank, ...(JSON.parse(raw) as Partial<Stored>) };
    if (!Array.isArray(s.recent)) s.recent = [];
    return s;
  } catch {
    return blank;
  }
}

let st: Stored = load();

function persist(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(st));
  } catch {
    /* private mode: today's count lives in memory only */
  }
}

function rollDay(): void {
  if (st.day === today()) return;
  st = { ...st, day: today(), models: 0 };
  persist();
}

// ---- gates ----

const sleeping = (): boolean => getEmotion() === 'SLEEPING' || getEmotion() === 'SNOOZY';

/** Nobody is using the app for anything and nothing louder holds the face. */
function free(): boolean {
  return (
    !document.hidden &&
    app.scene === 'face' &&
    !app.chatActive && !app.busy && !app.speaking && !app.voiceMode && !app.onboarding &&
    !activeChoreo() &&
    !listening() && !ambientListening() &&
    (performance.now() > faceClaim().until || faceClaim().priority <= PRIORITY.spontaneous)
  );
}

/** a reply up, or a message either way within the last few minutes, is a conversation */
const talking = (): boolean => signals.quietMs < LIFE.conversationQuietMs;

let modelOffUntil = 0;
let pending = false;

/** Whether the next line of Tomi's own may go to the model. */
function modelReady(now = performance.now()): boolean {
  rollDay();
  return (
    S.proactive &&
    welcome() &&
    initiativeRoute() &&
    !pending &&
    now >= modelOffUntil &&
    st.models < LIFE.modelPerDay &&
    (credits === null || credits >= LIFE.minCreditsMicros)
  );
}

// ---- model lines ----

const hhmm = (d = new Date()): string =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function untilTomorrow(now: number): number {
  const d = new Date();
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 5);
  return now + (next.getTime() - d.getTime());
}

/**
 * One line from the model, shown the way a reply is shown. `wakes` lets the bedtime nudge
 * through while the bot is asleep: the reply's own emotions take the face at `ai`, and the
 * sleep clock puts it back down afterwards.
 */
async function modelLine(kind: string, ctx: Omit<InitiativeAsk['ctx'], 'avoid'>, wakes = false): Promise<boolean> {
  const now = performance.now();
  if (!modelReady(now)) return false;
  pending = true;
  try {
    const { chatHistory } = await import('@/ui/chat');
    const raw = await callInitiative(chatHistory(), {
      kind,
      ctx: { ...ctx, local_time: hhmm(), avoid: st.recent.length ? st.recent : undefined },
    });
    st.models++;
    persist();
    // the person started something while the line was being written: theirs comes first
    const stillFree = free() || (wakes && sleeping() && !document.hidden && app.scene === 'face');
    if (!stillFree || talking() || !welcome()) return false;
    const r = parseReply(raw);
    if (!r.text) return false;

    const msg: ChatMessage = { role: 'assistant', content: raw };
    markUnprompted(msg);
    // the chat swaps its array when it trims, so the live one is fetched again here
    chatHistory().push(msg);
    showAnswer(r.text);
    companySpoke();
    noteAddressed(r.text, true);
    playReply(r.emotions);
    moodFromEmotion(r.emotions[r.emotions.length - 1]?.name);
    if (r.sound) playSnd(r.sound);
    if (S.voiceOn && ttsAvailable()) speak(r.text).catch(() => {});

    st.recent = remember(st.recent, r.text);
    st.lastModel = kind;
    persist();
    return true;
  } catch (e) {
    // over a ceiling or out of credit: quiet until tomorrow; anything else: back off an hour
    const done = e instanceof ApiError && (e.status === 402 || e.code === 'initiative_limit');
    modelOffUntil = done ? untilTomorrow(now) : now + LIFE.modelBackoffMs;
    return false;
  } finally {
    pending = false;
  }
}

// ---- idle initiative ----

let awake = 0;
let gap = between(Math.random, LIFE.initiativeGapMs);
let lastTick = 0;
let lastIdle = 0;
let fired = 0;
let lastEvent = '';

function body(): boolean {
  const kind = pickKind(BODY_KINDS, st.lastBody, Math.random, new Date().getHours(), gentleNow());
  if (!bodyAct(kind)) return false;
  st.lastBody = kind;
  persist();
  lastEvent = `body:${kind}`;
  return true;
}

function initiative(now: number, idleMs: number): void {
  const wantModel = modelReady(now) && (!S.idleEmotes || Math.random() < LIFE.modelShare);
  if (wantModel) {
    const kind: ModelKind = pickKind(MODEL_KINDS, st.lastModel, Math.random, new Date().getHours(), gentleNow());
    lastEvent = `model:${kind}`;
    void modelLine(kind, { idle_min: Math.round(idleMs / 60_000) }).then((ok) => {
      if (!ok && S.idleEmotes && free() && !talking()) body();
    });
  } else if (S.idleEmotes) body();
  fired++;
}

// ---- bedtime ----

function bedtime(idleMs: number): void {
  if (!S.proactive || document.hidden || app.scene !== 'face') return;
  if (app.chatActive || app.busy || app.speaking || app.voiceMode || app.onboarding) return;
  if (!bedtimeDue({
    now: new Date(), idleMs, pointerMs: signals.pointerMs, focused: document.hasFocus(), lastNight: st.bedtime,
  })) return;
  if (!modelReady()) return;
  // once a night, asked or not: a second try after a failure would be the nagging this avoids
  st.bedtime = nightKey(new Date());
  persist();
  lastEvent = 'model:bedtime';
  void modelLine('bedtime', { idle_min: Math.round(idleMs / 60_000) }, true);
}

// ---- weather ----

let sky: Sky | null = null;
let skySeenAt = 0;
let skyNews: { code: WeatherCode; change: string; at: number } | null = null;
let skyLastSaid = -Infinity;
let relocateAt = 0;

function weather(now: number): void {
  if (!S.senseWeather) {
    skyNews = null;
    return;
  }
  if (now >= relocateAt && !document.hidden) {
    relocateAt = now + LIFE.weather.relocateMs;
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((p) => {
        if (p.state === 'granted') wxRelocate();
      })
      .catch(() => {});
  }

  const d = wxCurrent();
  if (d && d.observed_at !== skySeenAt) {
    skySeenAt = d.observed_at;
    const next: Sky = { code: d.code, tempC: d.temp_c, windMs: d.wind_ms };
    const change = weatherChange(sky, next);
    sky = next;
    if (change) skyNews = { code: d.code, change, at: now };
  }
  if (!skyNews) return;
  if (now - skyNews.at > LIFE.weather.pendingMs) {
    skyNews = null;
    return;
  }
  if (now - skyLastSaid < LIFE.weather.reactGapMs || !free() || sleeping() || talking()) return;

  const n = skyNews;
  skyNews = null;
  if (!reactToSky(n.code, n.change)) return;
  skyLastSaid = now;
  lastEvent = `sky:${n.change}`;
  if (Math.random() < LIFE.weather.modelShare && modelReady(now)) {
    const s = sky;
    // after the glance, not over it
    setTimeout(() => {
      if (!free() || talking()) return;
      void modelLine('weather', {
        weather: { code: n.code, temp_c: s?.tempC ?? null, wind_ms: s?.windMs ?? null, change: n.change },
      });
    }, 4500);
  }
}

// ---- the room ----

let earAt = performance.now() + between(Math.random, LIFE.ambient.gapMs);
let lastHeard: string | null = null;

function ear(now: number, idleMs: number): void {
  if (!S.senseSound) {
    if (ambientListening()) abortAmbient();
    return;
  }
  if (ambientListening()) {
    // someone started talking to the app, or it started talking: the room can wait
    if (app.busy || app.speaking || app.voiceMode || listening() || document.hidden || app.scene !== 'face') {
      abortAmbient();
    }
    return;
  }
  if (now < earAt) return;
  if (!free() || sleeping() || talking() || idleMs < LIFE.ambient.idleBeforeMs) return;
  earAt = now + between(Math.random, LIFE.ambient.gapMs);
  void micGranted().then(async (ok) => {
    if (!ok || !S.senseSound || !free()) return;
    const heard = await listenRoom(LIFE.ambient.recordMs);
    lastHeard = heard;
    if (!heard || !free() || sleeping() || talking()) return;
    if (reactToRoom(heard)) lastEvent = `room:${heard}`;
  });
}

// ---- the tick ----

/**
 * One pass, from `tickBehaviour`. `idleMs` is the arbiter's own idle clock, so a tap or a key
 * resets the initiative timer here too (it shrinks, and that is the signal).
 */
export function tickLife(now: number, idleMs: number): void {
  // capped, so a throttled or suspended tab does not bank a quarter of an hour in one frame
  const dt = lastTick ? Math.min(now - lastTick, 1000) : 0;
  lastTick = now;
  if (idleMs < lastIdle) awake = 0;
  lastIdle = idleMs;
  if (!document.hidden && !sleeping()) awake += dt;

  weather(now);
  ear(now, idleMs);
  bedtime(idleMs);

  if (awake < gap || (!S.proactive && !S.idleEmotes)) return;
  if (!free() || sleeping() || talking()) return;
  awake = 0;
  gap = between(Math.random, LIFE.initiativeGapMs);
  initiative(now, idleMs);
}

/** Whether the old, local, translated opening lines should still speak for the idle timer. */
export const localLinesWanted = (): boolean => !(S.proactive && initiativeRoute());

/** For the debug CLI and the DEV probe. */
export function lifeState(): Record<string, unknown> {
  const now = performance.now();
  return {
    awakeIdleMs: Math.round(awake),
    nextInMs: Math.max(0, Math.round(gap - awake)),
    fired,
    lastEvent,
    modelReady: modelReady(now),
    modelOffForMs: Math.max(0, Math.round(modelOffUntil - now)),
    modelsToday: st.models,
    recent: st.recent,
    bedtimeNight: st.bedtime,
    sky,
    skyNews,
    earInMs: Math.max(0, Math.round(earAt - now)),
    listening: ambientListening(),
    lastHeard,
  };
}

/** DEV: make the next event due now, or force one kind. */
export const lifeProbe = {
  due(): void {
    awake = gap;
  },
  body: (k: BodyKind): boolean => bodyAct(k),
  model: (k: string): Promise<boolean> => modelLine(k, { idle_min: 12 }, k === 'bedtime'),
  room: (heard: Parameters<typeof reactToRoom>[0]): boolean => reactToRoom(heard),
  sky: (code: WeatherCode, change: string): boolean => reactToSky(code, change),
  listen(): void {
    earAt = 0;
  },
  forgetBedtime(): void {
    st.bedtime = null;
    persist();
  },
};
