import { S, save } from '@/settings/store';
import type { TKey } from '@/i18n';

/**
 * Why the server said no, in the one field that survives translation.
 *
 * The `error` sentence is English prose written for whoever reads the logs — "too many
 * signups from this address, try later" — and handing it over verbatim puts an English
 * sentence in front of someone reading a Japanese interface. The HTTP status is no
 * substitute: it is a category so coarse that "confirm your email first" and "this account
 * is disabled" both arrive as 403, which is precisely how an unconfirmed mailbox used to be
 * told it had been banned. `code` names the actual refusal, so it is what decides what the
 * user reads; the status stays as the fallback for answers that carry no code, and the
 * server's own wording survives only as `raw`, for the debug CLI and the console.
 *
 * A code this table does not know falls through to the status rather than to a blank
 * screen — the server is free to add refusals before the client learns their names.
 */
const CODE_KEYS: Record<string, TKey> = {
  // ---- codes the server sends today ----

  // signing up, and the links that arrive by mail
  email_unconfirmed: 'errUnconfirmed',
  disposable_email: 'errDisposable',
  reset_invalid: 'errResetLink',

  // money and pace: a spent month comes back at the reset, and that is what it says
  monthly_limit_reached: 'errCredits',
  rate_limited: 'errRate',

  // switched off server-side by the owner
  model_unavailable: 'errModelOff',
  feature_unavailable: 'errFeatureOff',
  service_paused: 'errPaused',

  // ---- reserved: the sentence is here, the code is not sent yet ----
  // Every one of these is a refusal the server already makes and currently answers with
  // prose plus a status that cannot be told apart from its neighbour. Adding the code is a
  // one-word change on that line, and the translation is already waiting for it.
  account_disabled: 'errDisabled',
  rate_limit_day: 'errRateDay',
  context_too_long: 'errLong',
  audio_too_long: 'errAudioLong',
  bad_audio: 'errAudioBad',
  unsupported_media: 'errAudioBad',
};

function statusKey(status: number): TKey {
  if (status === 0) return 'errOffline';
  // 502 is the far side failing, not us: 'the server is not answering' would be the wrong
  // sentence, and the provider's own English never reaches anybody either way
  if (status === 502) return 'errProvider';
  if (status >= 500) return 'errServer';
  switch (status) {
    // a signup the server accepted without handing back a session — see login()
    case 202: return 'errSignupPending';
    case 401: return 'errSignedOut';
    case 402: return 'errCredits';
    case 403: return 'errDisabled';
    case 409: return 'errExists';
    case 413: return 'errLong';
    case 429: return 'errRate';
    default: return 'errBadReq';
  }
}

/** `status` 0 means the request never reached the server. */
export class ApiError extends Error {
  /** what the user is told; localised at the point of display */
  readonly key: TKey;

  constructor(readonly raw: string, readonly status: number, readonly code = '') {
    super(raw);
    this.name = 'ApiError';
    this.key = CODE_KEYS[code] ?? statusKey(status);
  }
}

/**
 * How many calls in a row the server has refused.
 *
 * Read by behaviour/signals.ts: a bot that has just been told "no" three times should look
 * like it noticed. Counted here rather than at the call sites because this is the single
 * funnel every authenticated request goes through, and a counter maintained in six callers
 * is a counter that is wrong in at least one of them.
 */
let failStreak = 0;
export const apiFailStreak = (): number => failStreak;

async function send(path: string, opts: RequestInit): Promise<Response> {
  const base = S.backendUrl.replace(/\/$/, '');
  try {
    return await fetch(base + path, {
      ...opts,
      headers: {
        'content-type': 'application/json',
        ...(S.authToken ? { authorization: `Bearer ${S.authToken}` } : {}),
        ...opts.headers,
      },
    });
  } catch (e) {
    // fetch only rejects when nothing came back at all — DNS, CORS, offline
    failStreak++;
    throw new ApiError((e as Error).message, 0);
  }
}

export async function api<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  return readJson<T>(await send(path, opts));
}

/**
 * A request answered as server-sent events (`/api/chat` with `stream: true`): `text` events go
 * to `onText` as they arrive, `done` resolves with the same body `api()` would have returned,
 * `error` throws like a refused request. Anything refused before the stream opens is a plain
 * JSON status, and a server that does not stream answers JSON too; both are read as `api()` does.
 */
export async function apiStream<T = any>(
  path: string, opts: RequestInit, onText: (text: string) => void,
  /** `mood` {name}: the reply's first emotion, sent once the model has written it; a server without it never sends one */
  onMood?: (name: string) => void,
  /** `tool` {name}: a lookup has started */
  onTool?: (name: string) => void,
): Promise<T> {
  const r = await send(path, { ...opts, headers: { accept: 'text/event-stream', ...opts.headers } });
  if (!r.ok || !r.body || !(r.headers.get('content-type') ?? '').startsWith('text/event-stream')) return readJson<T>(r);

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  // set inside the event callback, which control-flow narrowing cannot see
  let result = null as { ok: true; data: T } | { ok: false; error: ApiError } | null;
  const handle = (block: string): void => {
    let event = 'message';
    let data = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).replace(/^ /, '');
    }
    if (!data) return;
    let j: any;
    try { j = JSON.parse(data); } catch { return; }
    if (event === 'text' && typeof j?.text === 'string') onText(j.text);
    else if (event === 'mood' && typeof j?.name === 'string') onMood?.(j.name);
    else if (event === 'tool' && typeof j?.name === 'string') onTool?.(j.name);
    else if (event === 'done') result = { ok: true, data: j as T };
    else if (event === 'error') {
      result = { ok: false, error: new ApiError(j?.error ?? 'stream error', Number(j?.status) || 502, typeof j?.code === 'string' ? j.code : '') };
    }
  };
  try {
    while (!result) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let cut: RegExpExecArray | null;
      while (!result && (cut = /\r?\n\r?\n/.exec(buf))) {
        handle(buf.slice(0, cut.index));
        buf = buf.slice(cut.index + cut[0].length);
      }
    }
    if (!result && buf.trim()) handle(buf);
  } catch (e) {
    failStreak++;
    throw new ApiError((e as Error).message, 0);
  } finally {
    reader.cancel().catch(() => {});
  }
  const end = result;
  if (!end) {
    // the connection dropped mid-reply: as good as offline
    failStreak++;
    throw new ApiError('the stream ended without a reply', 0);
  }
  if (!end.ok) {
    failStreak++;
    throw end.error;
  }
  failStreak = 0;
  return end.data;
}

async function readJson<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    failStreak++;
    throw new ApiError(j.error ?? `HTTP ${r.status}`, r.status, typeof j.code === 'string' ? j.code : '');
  }
  failStreak = 0;
  return j as T;
}

export const signedIn = (): boolean => Boolean(S.authToken);

export async function login(email: string, password: string, register = false): Promise<void> {
  const j = await api<{ token?: string; pending?: boolean }>(
    `/api/auth/${register ? 'register' : 'login'}`,
    { method: 'POST', body: JSON.stringify({ email, password }) },
  );

  // A signup that comes back without a token means the server accepted the request without
  // creating an account — which is what it answers for an address that already exists,
  // deliberately identically to a fresh signup, so that asking the question does not reveal
  // who has an account here. The user still needs to be told something they can act on, and
  // "try signing in" works either way.
  if (!j.token) throw new ApiError('signup accepted without a session', 202);

  S.authToken = j.token;
  S.authEmail = email;
  save();
  forgetAccount();
}

export function logout(): void {
  S.authToken = '';
  S.authEmail = '';
  save();
  forgetAccount();
}

/* ----------------------------- account, models ----------------------------- */

export interface Account {
  email: string;
  /**
   * The monthly allowance in micro-dollars; null when the account has no ceiling. Credits
   * alone never answered "how much am I still allowed", which is the point of showing it.
   */
  monthly_micros: number | null;
  /** spent since the period began, micro-dollars */
  spent_micros: number;
  /** what is left of the allowance, micro-dollars; null when unlimited */
  credits_micros: number | null;
  unlimited: boolean;
  /** ISO instant the allowance is handed out again; '' when the server did not say */
  resets_at: string;
  /** whether the owner has a voice model switched on for each direction */
  server: { tts: boolean; stt: boolean };
}

/**
 * One brain on offer.
 *
 * The id is a row in the server's models table, not a provider's model name: `/api/chat`
 * still takes no model at all, and a preference is recorded against the account by its own
 * endpoint, validated there once against the enabled models.
 */
interface ModelOption {
  id: number;
  label: string;
  provider: string;
  /** the row that will answer the next turn — chosen, or the server's default */
  selected: boolean;
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const int = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isInteger(v) ? v : d);

/**
 * Money arrives as an integer count of micro-dollars and stays one.
 *
 * `Math.trunc` is not decoration: a BIGINT that some future driver hands over as a string,
 * or a value that has already been through a float somewhere, must not quietly turn into a
 * fraction of a micro-dollar that then gets rendered as a balance.
 */
function micros(v: unknown, d: number | null = null): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return Number(v);
  return d;
}

function readAccount(j: Record<string, unknown>): Account {
  const srv = (j.server ?? {}) as Record<string, unknown>;
  const limits = (j.limits ?? {}) as Record<string, unknown>;
  return {
    email: str(j.email, S.authEmail),
    // null and 0 are different answers: "no ceiling at all" versus "a ceiling of nothing"
    monthly_micros: j.unlimited === true ? null : micros(limits.monthly_micros),
    spent_micros: micros(j.spent_this_month_micros ?? j.spent_micros, 0) ?? 0,
    credits_micros: j.unlimited === true ? null : micros(j.credits_micros),
    unlimited: j.unlimited === true,
    resets_at: str(j.next_refill_at ?? j.period_resets_at ?? j.resets_at),
    // a server that says nothing about its switches is assumed to have them on: hiding a
    // working option is a worse answer than an occasional refusal we can localise anyway
    server: { tts: srv.tts !== false, stt: srv.stt !== false },
  };
}

let account: Account | null = null;
let accountAt = 0;
let accountInFlight: Promise<void> | null = null;

let models: ModelOption[] = [];
let modelsAt = 0;
let modelsInFlight: Promise<void> | null = null;
/**
 * Why there is no list, when there is none. An empty grid explains nothing, and the reason
 * is often something the user can act on — an unconfirmed mailbox, a paused service.
 */
let modelsProblem: TKey | null = null;

/** Re-asking on every panel refresh would be a request per keystroke; this is a settings pane. */
const FRESH_MS = 15_000;

const listeners: (() => void)[] = [];
export function onAccountChange(fn: () => void): void {
  listeners.push(fn);
}
function announce(): void {
  for (const f of listeners) f();
}

export const currentAccount = (): Account | null => account;
export const modelList = (): ModelOption[] => models;
export const modelListProblem = (): TKey | null => modelsProblem;

function forgetAccount(): void {
  account = null;
  accountAt = 0;
  models = [];
  modelsAt = 0;
  modelsProblem = null;
  announce();
}

export async function loadAccount(force = false): Promise<void> {
  if (!S.useBackend || !signedIn()) return;
  if (accountInFlight) return accountInFlight;
  if (!force && account && Date.now() - accountAt < FRESH_MS) return;

  accountInFlight = (async () => {
    try {
      account = readAccount(await api<Record<string, unknown>>('/api/me'));
      announce();
    } catch {
      // offline, or a server too old to answer: the last figures stay on screen rather
      // than being replaced with zeroes that read as "you have spent everything"
    } finally {
      // stamped on failure too, so a server that is down is asked once per window rather
      // than once per keystroke in the panel
      accountAt = Date.now();
      accountInFlight = null;
    }
  })();
  return accountInFlight;
}

function readModels(j: { models?: unknown }): void {
  const raw = Array.isArray(j.models) ? j.models : [];
  models = raw
    .map((m): ModelOption => {
      const o = m as Record<string, unknown>;
      return {
        id: int(o.id),
        label: str(o.label),
        provider: str(o.provider),
        selected: o.selected === true,
      };
    })
    .filter((m) => m.id > 0 && m.label);
  modelsProblem = models.length ? null : 'modelNone';
}

export async function loadModels(force = false): Promise<void> {
  if (!S.useBackend || !signedIn()) return;
  if (modelsInFlight) return modelsInFlight;
  if (!force && modelsAt && Date.now() - modelsAt < FRESH_MS) return;

  modelsInFlight = (async () => {
    try {
      readModels(await api<{ models?: unknown }>('/api/models'));
    } catch (e) {
      models = [];
      // the refusal itself is the useful sentence: 'confirm your email' beats 'no list'
      modelsProblem = e instanceof ApiError ? e.key : 'modelNone';
    } finally {
      modelsAt = Date.now();
      modelsInFlight = null;
      announce();
    }
  })();
  return modelsInFlight;
}

/**
 * Record which brain the user would like — `null` hands them back to the server's default.
 *
 * The answer is the list as it now stands, so a choice the server declines to honour shows
 * up immediately rather than at the next reply, quietly answered by something else.
 */
export async function selectModel(id: number | null): Promise<void> {
  readModels(await api<{ models?: unknown }>('/api/models/select', {
    method: 'POST',
    body: JSON.stringify({ id }),
  }));
  modelsAt = Date.now();
  announce();
}
