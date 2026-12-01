import { S } from '@/settings/store';
import { api, signedIn } from '@/ai/backend';
import { app } from '@/app/state';
import { getEmotion, randNeutral } from '@/face/state';
import { claimFace } from './index';
import { PRIORITY } from './priority';
import { pickMember } from './emotion-flow';
import { bodyAct } from './body';
import { lookInAllowed, noteLookIn } from './autonomous';
import {
  NEEDS, drift, care, lowest, sleepFactor, sanitize, fullNeeds, type Needs,
} from './needs-model';

/**
 * The runtime half of `needs-model.ts`: keeps the three needs, persists them with a wall-clock
 * stamp so time away counts, and now and then lets the lowest one show on the face — at
 * `spontaneous`, through the same look-in budget as the rest of the local layer.
 */

const KEY = 'tomi.needs';
const TICK_MS = 20_000;
const SAVE_MS = 60_000;
/** someone touched or talked to Tomi this recently: it has company */
const COMPANY_MS = 3 * 60_000;

let n: Needs = fullNeeds();
let wallAt = Date.now();
let tickAt = 0;
let savedAt = 0;
let nextBeat = 0;
let touchAt = 0;
let localAgeMs = Infinity;
const watchers: ((n: Needs) => void)[] = [];
const notify = (): void => {
  for (const w of watchers) w({ ...n });
};

/** The indicator on the screen: called now and on every change. */
export function onNeeds(fn: (n: Needs) => void): void {
  watchers.push(fn);
  fn({ ...n });
}

/** For the chat request: the server phrases a low need for the model and keeps a copy. */
export const currentNeeds = (): Needs => ({
  energy: Math.round(n.energy * 1000) / 1000,
  social: Math.round(n.social * 1000) / 1000,
  fun: Math.round(n.fun * 1000) / 1000,
});

function persist(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...n, at: Date.now() }));
  } catch {
    /* private mode: needs live for the session */
  }
}

function loadNeeds(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { at?: number } | null;
    n = sanitize(raw);
    const away = typeof raw?.at === 'number' ? Math.min(NEEDS.offlineCapMs, Math.max(0, Date.now() - raw.at)) : 0;
    if (typeof raw?.at === 'number') localAgeMs = Math.max(0, Date.now() - raw.at);
    // closed, Tomi rests and misses you
    if (away) n = drift(n, away, { asleep: true, company: false });
  } catch {
    n = fullNeeds();
  }
  wallAt = Date.now();
}

export const needsSleepFactor = (): number => sleepFactor(n);

/** True when coming back should be greeted as a reunion rather than a hello. */
export const missedYou = (): boolean => n.social < 0.35;

export function noteTurn(): void {
  n = care(n, 'social', NEEDS.socialPerTurn);
  notify();
}

/** A touch or a key: worth a little, and only once per few seconds however fast they come. */
export function noteTouch(): void {
  const t = Date.now();
  if (t - touchAt < 8000) return;
  touchAt = t;
  n = care(n, 'social', NEEDS.socialPerTouch);
  notify();
}

function beat(): boolean {
  const need = lowest(n);
  if (!need) return false;
  switch (need) {
    case 'energy':
      return bodyAct(Math.random() < 0.7 ? 'yawn' : 'stretch');
    case 'social': {
      // a soft "where are you?" look, not a sulk
      const face = pickMember('sadness', { maxI: 2, prefI: 2, valence: -0.3, arousal: 0.45 }, Math.random);
      return Boolean(face && claimFace(face, { priority: PRIORITY.spontaneous, holdMs: 2800, revertTo: randNeutral() })
        && revert(face, 2800));
    }
    case 'fun': {
      if (Math.random() < 0.5) return bodyAct('hum');
      const face = pickMember('dislike', { maxI: 1, prefI: 1, valence: -0.35, arousal: 0.1 }, Math.random);
      return Boolean(face && claimFace(face, { priority: PRIORITY.spontaneous, holdMs: 3500, revertTo: randNeutral() })
        && revert(face, 3500));
    }
  }
}

function revert(face: string, ms: number): boolean {
  setTimeout(() => {
    if (getEmotion() === face) claimFace(randNeutral(), { priority: PRIORITY.drift, holdMs: 0 });
  }, ms);
  return true;
}

export function tickNeeds(now: number, idleMs: number, quiet: boolean): void {
  if (now - tickAt < TICK_MS) return;
  tickAt = now;
  const wall = Date.now();
  const dt = wall - wallAt;
  wallAt = wall;
  const asleep = getEmotion() === 'SLEEPING';
  const company = idleMs < COMPANY_MS || app.busy || app.speaking || app.voiceMode;
  n = drift(n, dt, { asleep, company });
  if (app.scene !== 'face') n = care(n, 'fun', (NEEDS.funPerActivityMin * dt) / 60_000);
  notify();
  if (wall - savedAt > SAVE_MS) {
    savedAt = wall;
    persist();
  }

  if (!quiet || !S.idleEmotes || asleep || document.hidden) return;
  if (!nextBeat) nextBeat = now + NEEDS.beatGapMs[0];
  if (now < nextBeat || !lookInAllowed(now)) return;
  const [lo, hi] = NEEDS.beatGapMs;
  nextBeat = now + lo + Math.random() * (hi - lo);
  if (beat()) noteLookIn(now);
}

/**
 * Another device may have seen Tomi more recently: its copy wins when it is younger than this
 * one, and the time since is spent the way time away always is.
 */
async function pullServer(): Promise<void> {
  if (!S.useBackend || !signedIn()) return;
  try {
    const r = await api<{ needs: Needs | null; age_ms: number | null }>('/api/needs');
    if (!r.needs || r.age_ms == null || r.age_ms >= localAgeMs) return;
    n = drift(sanitize(r.needs), Math.min(NEEDS.offlineCapMs, r.age_ms), { asleep: true, company: false });
    localAgeMs = r.age_ms;
    wallAt = Date.now();
    notify();
  } catch {
    /* offline or signed out: this device's copy stands */
  }
}

let pushedAt = 0;
function pushServer(): void {
  if (!S.useBackend || !signedIn() || Date.now() - pushedAt < 30_000) return;
  pushedAt = Date.now();
  // keepalive: the page is going away and the request must outlive it
  void api('/api/needs', { method: 'PUT', body: JSON.stringify(currentNeeds()), keepalive: true }).catch(() => {});
}

function leaving(): void {
  persist();
  pushServer();
}

export function initNeeds(): void {
  loadNeeds();
  notify();
  void pullServer();
  addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leaving();
    else void pullServer();
  });
  if (import.meta.env.DEV) {
    (window as unknown as { __needs?: unknown }).__needs = {
      get: () => ({ ...n }),
      set: (p: Partial<Needs>) => {
        n = sanitize({ ...n, ...p });
        nextBeat = 0;
        notify();
        return { ...n };
      },
    };
  }
}
