import { S, save } from '@/settings/store';
import { READ_MODES, type ReadMode } from '@/settings/types';
import { api, signedIn, onAccountChange, ApiError } from '@/ai/backend';
import { readerBand, setServerAge, knownServerAge } from './age';
import {
  nextBase, breakBase, calibratedBase, clampBase, dayKey, daysBetween,
  type BaseChange, type ReadView, type Verdict,
} from './progression';
import type { Outcome } from './session';

/**
 * Reading progress: kept in this browser always, mirrored to `/api/reading` while signed in.
 *
 * The base itself is `S.readWpm` (so the panel, the model and an exported settings file all
 * see one number); this module keeps what the progression rules need besides it — the
 * session history and the log of base changes the once-a-day and weekly limits read.
 */

type SessionKind = 'train' | 'check';

/** A row of `GET /api/reading` → `sessions`. */
interface SessionRow {
  id: number;
  at: string;
  kind: SessionKind;
  text_id: string;
  lang: string;
  words: number;
  wpm: number;
  sprint_wpm: number | null;
  correct: number;
  total: number;
  base_after: number | null;
}

interface ReadingProgress {
  base_wpm: number | null;
  calibrated_wpm: number | null;
  mode: ReadMode;
  auto: boolean;
  updated_at: string;
}

interface ReadingState {
  progress: ReadingProgress;
  sessions: SessionRow[];
}

type SessionBody = Omit<SessionRow, 'id' | 'at'>;

interface Local {
  v: 1;
  /** newest first, at most KEEP */
  sessions: SessionRow[];
  /** oldest first, the last CHANGE_DAYS days */
  changes: BaseChange[];
  calibrated: number | null;
  /** the session time a break drop was already taken for */
  breakFor: number | null;
  checkSkipAt: number;
  /** the account this progress belongs to; '' = made without signing in */
  owner: string;
  serverAge: number | null;
  /** finished while the server was unreachable */
  pending: SessionBody[];
  seq: number;
}

const KEY = 'tomi_reading_v1';
const KEEP = 30;
const CHANGE_DAYS = 14;
const PENDING_MAX = 10;
const WEEK_MS = 7 * 86_400_000;

const fresh = (): Local => ({
  v: 1, sessions: [], changes: [], calibrated: null, breakFor: null, checkSkipAt: 0,
  owner: '', serverAge: null, pending: [], seq: 0,
});

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function validRow(x: unknown): x is SessionRow {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return isNum(r.id) && typeof r.at === 'string' && (r.kind === 'train' || r.kind === 'check') &&
    typeof r.text_id === 'string' && isNum(r.words) && isNum(r.wpm) && isNum(r.correct) && isNum(r.total);
}

function load(): Local {
  const L = fresh();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return L;
    const p = JSON.parse(raw) as Partial<Local>;
    if (Array.isArray(p.sessions)) L.sessions = p.sessions.filter(validRow).slice(0, KEEP);
    if (Array.isArray(p.changes)) {
      L.changes = p.changes.filter((c) => c && typeof c.day === 'string' && isNum(c.from) && isNum(c.to));
    }
    if (Array.isArray(p.pending)) L.pending = p.pending.slice(0, PENDING_MAX);
    if (isNum(p.calibrated)) L.calibrated = p.calibrated;
    if (isNum(p.breakFor)) L.breakFor = p.breakFor;
    if (isNum(p.checkSkipAt)) L.checkSkipAt = p.checkSkipAt;
    if (isNum(p.serverAge)) L.serverAge = p.serverAge;
    if (isNum(p.seq)) L.seq = p.seq;
    if (typeof p.owner === 'string') L.owner = p.owner;
  } catch {
    /* a corrupt copy is a fresh start, not a broken trainer */
  }
  return L;
}

let L = load();
setServerAge(L.serverAge);

function persist(): void {
  const cutoff = dayKey(Date.now() - CHANGE_DAYS * 86_400_000);
  L.changes = L.changes.filter((c) => c.day >= cutoff);
  try {
    localStorage.setItem(KEY, JSON.stringify(L));
  } catch {
    /* private mode — progress lives for this tab only */
  }
}

const listeners: (() => void)[] = [];
/** The settings tab redraws its statistics through this. */
export function onReadingChange(fn: () => void): void {
  listeners.push(fn);
}
const notify = (): void => {
  for (const f of listeners) f();
};

// ---- reading the state ------------------------------------------------------------------

export const readingMax = (): number => readerBand().max;

/** Where an unmeasured reader starts; the younger age bands start lower still. */
const START_WPM = 70;

/** The current base: the stored one, or the starting speed while none is set. */
export function readingBase(): number {
  const band = readerBand();
  return S.readWpm > 0 ? clampBase(S.readWpm, band.max) : Math.min(START_WPM, band.start);
}

export function readingView(): ReadView {
  return S.readMode === 'auto' ? readerBand().view : S.readMode;
}

export const recentTextIds = (): string[] => L.sessions.map((s) => s.text_id);

const lastAt = (): number | null => {
  const t = L.sessions.length ? Date.parse(L.sessions[0].at) : NaN;
  return Number.isFinite(t) ? t : null;
};

const lastCheck = (): SessionRow | undefined => L.sessions.find((s) => s.kind === 'check');

/** First run, or a week since the last check — and not skipped within the last week. */
export function checkDue(now = Date.now()): boolean {
  if (now - L.checkSkipAt < WEEK_MS) return false;
  const c = lastCheck();
  if (!c) return L.calibrated === null;
  return now - Date.parse(c.at) >= WEEK_MS;
}

export function skipCheck(): void {
  L.checkSkipAt = Date.now();
  persist();
}

interface ReadingStats {
  base: number;
  calibrated: number | null;
  checkAt: string | null;
  week: { sessions: number; correct: number; total: number; deltaPct: number | null };
}

export function readingStats(now = Date.now()): ReadingStats {
  const base = readingBase();
  const week = L.sessions.filter((s) => now - Date.parse(s.at) < WEEK_MS);
  const today = dayKey(now);
  // Only training moves count: a calibration or a manual change of base is not progress.
  const moved = L.changes.filter((c) => {
    const d = daysBetween(c.day, today);
    return d >= 0 && d < 7 && c.why !== 'check' && c.why !== 'manual';
  });
  const ratio = moved.reduce((r, m) => (m.from > 0 ? (r * m.to) / m.from : r), 1);
  const c = lastCheck();
  return {
    base,
    calibrated: L.calibrated ?? c?.wpm ?? null,
    checkAt: c?.at ?? null,
    week: {
      sessions: week.length,
      correct: week.reduce((n, s) => n + s.correct, 0),
      total: week.reduce((n, s) => n + s.total, 0),
      deltaPct: moved.length ? Math.round((ratio - 1) * 100) : week.length ? 0 : null,
    },
  };
}

// ---- changing it ------------------------------------------------------------------------

function setBase(n: number): void {
  S.readWpm = n;
  save();
}

/**
 * Called before a session starts: more than three days away costs 5 % once.
 * Returns true when the base dropped, so the intro can say why.
 */
export function applyBreak(now = Date.now()): boolean {
  if (!S.readAuto || S.readWpm <= 0) return false;
  const last = lastAt();
  const r = breakBase({ base: readingBase(), max: readingMax(), lastAt: last, breakFor: L.breakFor, now, changes: L.changes });
  if (!r) return false;
  L.breakFor = last;
  if (!r.change) return false;
  L.changes.push(r.change);
  setBase(r.base);
  persist();
  schedulePush();
  notify();
  return true;
}

export interface SessionResult {
  before: number;
  after: number;
  verdict: Verdict | 'check' | 'manual_only';
}

function addRow(body: SessionBody): void {
  L.seq++;
  L.sessions.unshift({ ...body, id: -L.seq, at: new Date().toISOString() });
  L.sessions = L.sessions.slice(0, KEEP);
}

/** A finished training: the base moves by the rules in progression.ts, then it is saved. */
export function finishTrain(o: Outcome): SessionResult {
  const before = readingBase();
  let after = before;
  let verdict: SessionResult['verdict'] = 'manual_only';
  let logged: BaseChange | null = null;
  if (S.readAuto) {
    const r = nextBase({
      base: before, max: readingMax(), correct: o.correct, total: o.total,
      today: dayKey(Date.now()), changes: L.changes,
    });
    after = r.base;
    verdict = r.verdict;
    if (r.change) {
      L.changes.push(r.change);
      logged = r.change;
    }
    setBase(after);
  }
  const body: SessionBody = { ...o, base_after: S.readAuto ? after : null };
  addRow(body);
  persist();
  notify();
  void send(body, logged);
  return { before, after, verdict };
}

/**
 * A finished check. The very first one sets the base (90 % of the measured speed, 80 % on
 * a weak quiz); later weekly ones are shown beside it and leave it alone, because a trained
 * word-by-word speed is expected to run ahead of plain reading.
 */
export function finishCheck(o: Outcome): SessionResult {
  const before = readingBase();
  const first = L.calibrated === null && !lastCheck();
  let after = before;
  if (first || S.readWpm <= 0) {
    after = calibratedBase(o.wpm, o.correct, o.total, readingMax());
    L.changes.push({ day: dayKey(Date.now()), from: before, to: after, why: 'check' });
    setBase(after);
  }
  L.calibrated = o.wpm;
  const body: SessionBody = { ...o, base_after: after !== before || first ? after : null };
  addRow(body);
  persist();
  notify();
  void send(body);
  return { before, after, verdict: 'check' };
}

// ---- the server -------------------------------------------------------------------------

const online = (): boolean => S.useBackend && signedIn();

/** Recover the run of base changes from server history, for a browser that has none. */
function changesFrom(rows: readonly SessionRow[]): BaseChange[] {
  const out: BaseChange[] = [];
  let prev: number | null = null;
  for (const r of [...rows].reverse()) {
    if (r.base_after === null) continue;
    if (prev !== null && r.base_after !== prev) {
      out.push({
        day: dayKey(Date.parse(r.at)), from: prev, to: r.base_after,
        why: r.kind === 'check' ? 'check' : r.base_after > prev ? 'up' : 'down',
      });
    }
    prev = r.base_after;
  }
  return out;
}

function adopt(st: ReadingState): void {
  const p = st.progress;
  if (isNum(p.base_wpm)) S.readWpm = p.base_wpm;
  if ((READ_MODES as readonly string[]).includes(p.mode)) S.readMode = p.mode;
  if (typeof p.auto === 'boolean') S.readAuto = p.auto;
  if (isNum(p.calibrated_wpm)) L.calibrated = p.calibrated_wpm;
  const rows = Array.isArray(st.sessions) ? st.sessions.filter(validRow).slice(0, KEEP) : [];
  if (rows.length || L.owner !== S.authEmail) L.sessions = rows;
  if (!L.changes.length) L.changes = changesFrom(rows);
  L.owner = S.authEmail;
  save();
  persist();
  notify();
}

const post = (body: SessionBody): Promise<ReadingState> =>
  api<ReadingState>('/api/reading/sessions', { method: 'POST', body: JSON.stringify(body) });

/**
 * Hand a finished session to the server.
 *
 * `reading_jump` means the server's base has moved away from ours (another device, an
 * offline stretch): its base is taken, the result is re-scored against it and sent again,
 * so the session is never silently lost. Unreachable → queued for the next sync.
 */
async function send(body: SessionBody, logged: BaseChange | null = null): Promise<void> {
  if (!online()) return;
  try {
    adopt(await post(body));
    if (L.pending.length) {
      const queued = L.pending;
      L.pending = [];
      persist();
      for (const b of queued) await send(b);
    }
  } catch (e) {
    if (!(e instanceof ApiError)) return;
    if (e.code === 'reading_jump' && body.kind === 'train') {
      try {
        const st = await api<ReadingState>('/api/reading');
        // the change logged for this session was measured against the old base
        if (logged) L.changes = L.changes.filter((c) => c !== logged);
        adopt(st);
        const base = readingBase();
        let after: number | null = null;
        if (S.readAuto) {
          const r = nextBase({
            base, max: readingMax(), correct: body.correct, total: body.total,
            today: dayKey(Date.now()), changes: L.changes,
          });
          after = r.base;
          if (r.change) L.changes.push(r.change);
        }
        // wpm stays what was actually read; only the base is re-scored against the server's
        adopt(await post({ ...body, base_after: after }));
      } catch {
        /* the server's own base stands; nothing better to do than leave it */
      }
    } else if (e.status === 0 || e.status >= 500) {
      L.pending = [...L.pending, body].slice(-PENDING_MAX);
      persist();
    } else {
      console.warn('[tomi] reading session rejected:', e.code || e.status, e.raw);
    }
  }
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced `PUT /api/reading/progress` after a manual change of base, mode or switch. */
export function schedulePush(): void {
  if (!online()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushNow();
  }, 700);
}

async function pushNow(): Promise<void> {
  if (!online()) return;
  const body: Record<string, unknown> = { mode: S.readMode, auto: S.readAuto };
  if (S.readWpm > 0) body.base_wpm = S.readWpm;
  try {
    const p = await api<ReadingProgress>('/api/reading/progress', { method: 'PUT', body: JSON.stringify(body) });
    if (isNum(p.calibrated_wpm)) L.calibrated = p.calibrated_wpm;
    L.owner = S.authEmail;
    persist();
  } catch {
    /* the next sync carries it */
  }
}

/** The person (or the model) set the speed by hand. */
export function noteManualBase(): void {
  persist();
  schedulePush();
  notify();
}

let syncedFor = '';
let inflight: Promise<void> | null = null;

/**
 * Bring local and server progress together once per sign-in. A server with no base yet
 * receives this browser's progress; otherwise the server's wins.
 */
export function syncReading(): Promise<void> {
  if (!online() || syncedFor === S.authToken) return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const [st, prof] = await Promise.all([
        api<ReadingState>('/api/reading'),
        api<{ effective_age?: number | null }>('/api/profile').catch(() => null),
      ]);
      if (prof) {
        setServerAge(prof.effective_age ?? null);
        L.serverAge = knownServerAge();
      }
      const mine = L.owner === '' || L.owner === S.authEmail;
      if (!mine) {
        // someone else's progress on a shared browser: never hand it to this account
        L = { ...fresh(), serverAge: L.serverAge };
        S.readWpm = 0;
      }
      if (st.progress.base_wpm === null && mine && S.readWpm > 0) {
        st.progress = await api<ReadingProgress>('/api/reading/progress', {
          method: 'PUT',
          body: JSON.stringify({ base_wpm: S.readWpm, mode: S.readMode, auto: S.readAuto }),
        });
      }
      adopt(st);
      const queued = L.pending;
      L.pending = [];
      persist();
      for (const b of queued) await send(b);
      syncedFor = S.authToken;
    } catch {
      /* offline or an older server: local progress keeps working, the next sign-in retries */
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

onAccountChange(() => {
  if (!signedIn()) syncedFor = '';
  else void syncReading();
});
