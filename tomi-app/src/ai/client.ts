import { grabFrame } from '@/platform/camera';
import { S } from '@/settings/store';
import { genderCode, type TKey } from '@/i18n';
import { refreshReminders } from '@/behaviour/reminders';
import { noteUserTurn } from '@/behaviour/signals';
import { resetConversation } from '@/behaviour/conversation';
import { currentNeeds } from '@/behaviour/needs';
import { moodForModel } from '@/behaviour/company';
import { api, apiStream, signedIn, ApiError } from './backend';
import { stripEmoji } from './protocol';
import { callDirect, directAllowed } from './direct';
import { DEFAULT_LIMITS, limitsFrom, windowStart, type WindowLimits } from './history-window';
import type { ChatMessage } from './types';

/** The window's sizes, as the server last advertised them (history-window.ts). */
const LIMITS_KEY = 'tomi_history_limits';
let limits: WindowLimits = (() => {
  try {
    return limitsFrom(JSON.parse(localStorage.getItem(LIMITS_KEY) ?? 'null'));
  } catch {
    return DEFAULT_LIMITS;
  }
})();

function adoptLimits(adv: unknown): void {
  if (!adv || typeof adv !== 'object') return;
  limits = limitsFrom(adv as { max_messages?: unknown; max_chars?: unknown });
  try {
    localStorage.setItem(LIMITS_KEY, JSON.stringify({ max_messages: limits.max, max_chars: limits.chars }));
  } catch {
    /* private mode: the defaults until the next reply */
  }
}

/** The most messages the chat needs to keep for the window; the rest is the server's memory. */
export const historyKeep = (): number => limits.max + 20;

/** An unprompted line keeps a little context, not the whole window: it is not cached anyway. */
const INITIATIVE_RECENT = 12;
const INITIATIVE_CHARS = 6000;

/** the window's first message, by identity: the chat trims its array from the front */
let anchor: ChatMessage | null = null;

/**
 * Lines Tomi said unprompted. A window may open on one of these: it is what the user is
 * answering, and the server puts a fixed user turn in front of it (`tidyTurns`).
 */
const unprompted = new WeakSet<ChatMessage>();
export const markUnprompted = (m: ChatMessage): void => void unprompted.add(m);

function contextWindow(history: ChatMessage[]): ChatMessage[] {
  // providers want the window to open on a user turn, and failed sends leave runs of them
  const opens = (i: number): boolean => history[i].role === 'user' || unprompted.has(history[i]);
  const start = windowStart(history, anchor ? history.indexOf(anchor) : -1, limits, opens);
  anchor = history[start] ?? null;
  return history.slice(start);
}

let session: string | null = null;
let onReset: (() => void) | null = null;
/** the chat drops its history with the session: /clear and sign-out both end the conversation */
export const onSessionReset = (fn: () => void): void => void (onReset = fn);
export const resetSession = (): void => {
  session = null;
  anchor = null;
  forgetConversation();
  onReset?.();
  // the history is gone, so our read of its shape is about a conversation that no longer
  // exists — and "you have asked me that already" about a cleared session is a bug
  resetConversation();
};

/**
 * The conversation outlives a reload: the session id and the window from its anchor on, so
 * the first request after a reload is the same cached prefix the last one was. The server
 * answers a closed or foreign session id with a new session, which is adopted as usual.
 */
const CONVO_KEY = 'tomi_convo_v1';
/** older than this, the window is stale context; the server has long closed that session */
const CONVO_KEEP_MS = 6 * 3600_000;

interface StoredConvo {
  who: string;
  at: number;
  session: string | null;
  msgs: ChatMessage[];
  /** indices into `msgs` of lines Tomi said unprompted */
  unprompted: number[];
}

/** whose conversation it is: a different account never inherits it */
const owner = (): string => (signedIn() ? S.authEmail : '');

export function saveConversation(history: ChatMessage[]): void {
  let from = anchor ? history.indexOf(anchor) : -1;
  if (from < 0) from = Math.max(0, history.length - limits.max);
  const msgs = history.slice(from);
  try {
    if (!msgs.length) {
      localStorage.removeItem(CONVO_KEY);
      return;
    }
    const c: StoredConvo = {
      who: owner(),
      at: Date.now(),
      session,
      msgs,
      unprompted: msgs.flatMap((m, i) => (unprompted.has(m) ? [i] : [])),
    };
    localStorage.setItem(CONVO_KEY, JSON.stringify(c));
  } catch {
    /* private mode or a full quota: the conversation lives in memory only */
  }
}

function forgetConversation(): void {
  try {
    localStorage.removeItem(CONVO_KEY);
  } catch {
    /* nothing stored */
  }
}

const isMessage = (m: unknown): m is ChatMessage =>
  typeof m === 'object' && m !== null &&
  ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant') &&
  typeof (m as ChatMessage).content === 'string' && (m as ChatMessage).content !== '';

/** The stored conversation, if it is this account's and recent; restores session and anchor. */
export function loadConversation(): ChatMessage[] {
  let c: Partial<StoredConvo>;
  try {
    c = JSON.parse(localStorage.getItem(CONVO_KEY) ?? 'null') as Partial<StoredConvo>;
  } catch {
    return [];
  }
  if (!c) return [];
  if (c.who !== owner() || typeof c.at !== 'number' || Date.now() - c.at > CONVO_KEEP_MS || !Array.isArray(c.msgs)) {
    forgetConversation();
    return [];
  }
  const msgs = c.msgs.filter(isMessage).map((m) => ({ role: m.role, content: m.content }));
  for (const i of Array.isArray(c.unprompted) ? c.unprompted : []) if (msgs[i]) unprompted.add(msgs[i]);
  session = typeof c.session === 'string' && /^\d+$/.test(c.session) ? c.session : null;
  const first = msgs[0];
  anchor = first && (first.role === 'user' || unprompted.has(first)) ? first : null;
  return msgs;
}

interface Usage {
  in_tokens: number;
  out_tokens: number;
  cost_micros: number;
  estimated: boolean;
}

/** last reported balance, in micro-dollars; null = unlimited */
export let credits: number | null = null;
export let lastUsage: Usage | null = null;
export let activeModel = '';

let onCredits: (() => void) | null = null;
export function onCreditsChange(fn: () => void): void {
  onCredits = fn;
}

interface ChatResponse {
  raw: string;
  session_id?: number | null;
  usage?: Usage;
  credits_micros?: number | null;
  model?: string;
  tools?: { name: string; ok: boolean }[];
  reminders_changed?: boolean;
  history?: { max_messages?: number; max_chars?: number };
}

/** Tools the server ran for the last reply — the chat shows a one-word trace of them. */
export let lastTools: { name: string; ok: boolean }[] = [];

/**
 * The backend picks the model — the client no longer names one. That parameter used to be
 * an open invitation to bill someone else's key for the most expensive model on the market.
 *
 * The direct route stays as a localhost-only development escape hatch (see direct.ts).
 */
export async function callModel(
  history: ChatMessage[],
  /** onText: the reply's words so far, while the server is still generating them */
  opts: { voice?: boolean; onText?: (text: string) => void; onMood?: (name: string) => void; onTool?: (name: string) => void } = {},
): Promise<string> {
  const hist = contextWindow(history);

  // The shape of what the user just said, for the local behaviour layer: how long it was,
  // whether it was a question, whether it is the same question again, typed or dictated.
  // Recorded here because this is the one funnel a user turn goes through — the same
  // argument that puts the failure streak inside `api()` rather than in six callers. It
  // reads the form and never the content, and it costs nothing: see behaviour/conversation.ts.
  const last = history[history.length - 1];
  if (last?.role === 'user') noteUserTurn(last.content, { voice: opts.voice });

  if (S.useBackend && signedIn()) {
    const onText = opts.onText;
    // only on this route: the direct dev route has no budget for pictures
    const image = last?.role === 'user' ? await grabFrame() : null;
    const init: RequestInit = {
      method: 'POST',
      body: JSON.stringify({
        ...requestBase(),
        // a transcript, not typing: the server's prompt then reads it for meaning rather
        // than for the exact words it was handed
        voice: opts.voice || undefined,
        messages: hist,
        stream: onText ? true : undefined,
        image: image ?? undefined,
      }),
    };
    const j = onText
      ? await apiStream<ChatResponse>('/api/chat', init, (text) => onText(stripEmoji(text)), opts.onMood, opts.onTool)
      : await api<ChatResponse>('/api/chat', init);
    lastTools = Array.isArray(j.tools) ? j.tools : [];
    if (j.reminders_changed) void refreshReminders();
    absorb(j);
    return j.raw;
  }

  return callDirect(hist);
}

/**
 * Everything but the conversation. The prompt is the server's — it holds the catalogues and
 * injects memory, and it is the only way the persona and the rules stay ours. What goes up is
 * parameters, each validated against a list or a length on arrival.
 */
function requestBase(): Record<string, unknown> {
  return {
    lang: S.lang,
    persona: S.persona,
    profile: {
      name: S.user.name || null,
      gender: genderCode(S.user.gender),
      age: Number(String(S.user.age).replace(/\D/g, '')) || null,
      // Clamped to the server's own limits. Neither was bounded here, and the server
      // rejects `about` over 4000 chars and any note over 400 — so one long paste into the
      // ABOUT box, or one long note, failed EVERY later chat with "the server rejected
      // this request", three screens away from the field that caused it.
      about: S.userProfile ? S.userProfile.slice(0, 1200) : null,
    },
    notes: S.memory.map((n) => n.slice(0, 400)),
    temperature: S.temp,
    top_p: S.topP,
    top_k: S.topK,
    session_id: session,
    // reminders and "what time is it" resolve in the user's zone, not the server's
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // a low one becomes a line in the turn context; the server also keeps it for other devices
    needs: currentNeeds(),
    // what an earlier conversation left in him
    mood: moodForModel(),
  };
}

function absorb(j: ChatResponse): void {
  if (j.session_id) session = String(j.session_id);
  if (j.usage) lastUsage = j.usage;
  if (j.model) activeModel = j.model;
  adoptLimits(j.history);
  credits = j.credits_micros ?? null;
  onCredits?.();
}

export interface InitiativeAsk {
  kind: string;
  ctx: {
    idle_min?: number;
    local_time?: string;
    weather?: { code: string; temp_c?: number | null; wind_ms?: number | null; change?: string };
    avoid?: string[];
  };
}

/** Speaking first is a backend feature: it is billed, capped and logged there. */
export const initiativeRoute = (): boolean => S.useBackend && signedIn();

/**
 * One unprompted line from the model: no user message, a small reply, billed as its own kind
 * against a daily ceiling the server keeps. The recent history goes along so the line can pick
 * up a thread; it is a plain slice and leaves the chat's cached window alone.
 */
export async function callInitiative(history: ChatMessage[], ask: InitiativeAsk): Promise<string> {
  const recent: ChatMessage[] = [];
  let chars = 0;
  for (let i = history.length - 1; i >= 0 && recent.length < INITIATIVE_RECENT; i--) {
    chars += history[i].content.length;
    if (chars > INITIATIVE_CHARS) break;
    recent.unshift(history[i]);
  }
  const j = await api<ChatResponse>('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ ...requestBase(), messages: recent, initiative: ask }),
  });
  absorb(j);
  return j.raw;
}

/** Refresh the balance without spending anything — used on sign-in and on panel open. */
export async function refreshAccount(): Promise<void> {
  if (!signedIn()) return;
  try {
    const me = await api<{ credits_micros: number | null; unlimited: boolean }>('/api/me');
    credits = me.unlimited ? null : me.credits_micros;
    onCredits?.();
  } catch {
    /* offline — keep the last known figure */
  }
}

export function creditsLabel(): string {
  if (!signedIn() || !S.useBackend) return '';
  if (credits === null) return '∞';
  const d = credits / 1_000_000;
  return d < 0.01 && d > 0 ? `$${d.toFixed(4)}` : `$${Math.max(0, d).toFixed(2)}`;
}

/**
 * A message the UI still has to translate. Nothing here is user-visible text: `key` goes
 * through `t()` at the point of display, so a failure raised before the language is known
 * still comes out in the right one.
 */
interface UiMessage {
  key: TKey;
  params?: Record<string, string | number>;
  /** the server's own English wording — for the debug CLI and the console, never the user */
  detail?: string;
}

/** Turn a backend refusal into something a person can act on. */
export function explainError(e: unknown): UiMessage {
  if (e instanceof ApiError) return { key: e.key, detail: e.raw };
  return { key: 'errServer', detail: (e as Error).message };
}

interface RouteStatus {
  ok: boolean;
  reason?: UiMessage;
  /** the only thing missing is a signed-in account — the UI can offer the login flow */
  needLogin?: boolean;
}

/** What the UI should say when there is no route to a model at all. */
export function routeStatus(): RouteStatus {
  if (S.useBackend && signedIn()) return { ok: true };
  if (directAllowed()) return { ok: true };
  if (S.useBackend) return { ok: false, reason: { key: 'errNeedLogin' }, needLogin: true };
  return { ok: false, reason: { key: 'errNoRoute' } };
}
