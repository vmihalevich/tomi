import { z } from 'zod';
import { q, tx } from '../db/pool.js';
import { LANG_NAMES } from '../ai/catalogs.generated.js';

/**
 * Reading-trainer progress (migration 024). The progression rules live in the client; this
 * module only stores what it decided and refuses what no rule could have produced.
 */

export const MIN_WPM = 10;
export const MAX_WPM = 1000;
/** the client's own floor for a base; a check may land on it from below */
const CLIENT_FLOOR_WPM = 20;
export const DAILY_SESSION_CAP = 200;
export const HISTORY_CAP = 1000;
export const LIST_LIMIT = 30;

export type ReadingMode = 'auto' | 'rsvp' | 'pacer';
export type SessionKind = 'train' | 'check';

export interface ReadingProgress {
  base_wpm: number | null;
  calibrated_wpm: number | null;
  mode: ReadingMode;
  auto: boolean;
  updated_at: string;
}

export interface ReadingSession {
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

export interface ReadingState {
  progress: ReadingProgress;
  sessions: ReadingSession[];
}

export class ReadingError extends Error {
  constructor(readonly code: 'reading_jump' | 'reading_daily_limit', readonly status: 400 | 429, message: string) {
    super(message);
  }
}

const Wpm = z.number().int().min(MIN_WPM).max(MAX_WPM);
const Lang = z.string().refine((l) => Object.hasOwn(LANG_NAMES, l), 'unsupported language');

export const ProgressPatchSchema = z.object({
  base_wpm: Wpm.nullable().optional(),
  mode: z.enum(['auto', 'rsvp', 'pacer']).optional(),
  auto: z.boolean().optional(),
});
export type ProgressPatch = z.infer<typeof ProgressPatchSchema>;

export const SessionSchema = z
  .object({
    kind: z.enum(['train', 'check']),
    text_id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
    lang: Lang,
    words: z.number().int().min(1).max(5000),
    wpm: Wpm,
    sprint_wpm: Wpm.nullable().optional(),
    correct: z.number().int().min(0).max(10),
    total: z.number().int().min(0).max(10),
    base_after: Wpm.nullable().optional(),
  })
  .refine((s) => s.correct <= s.total, { message: 'correct must not exceed total', path: ['correct'] });
export type SessionInput = z.infer<typeof SessionSchema>;

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const intOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** A user who never touched the trainer: `updated_at` is the epoch, i.e. older than anything local. */
const EMPTY: ReadingProgress = {
  base_wpm: null, calibrated_wpm: null, mode: 'auto', auto: true, updated_at: new Date(0).toISOString(),
};

const progressRow = (r: Record<string, unknown> | undefined): ReadingProgress =>
  r
    ? {
        base_wpm: intOrNull(r.base_wpm),
        calibrated_wpm: intOrNull(r.calibrated_wpm),
        mode: r.mode as ReadingMode,
        auto: Boolean(r.auto),
        updated_at: iso(r.updated_at),
      }
    : { ...EMPTY };

const sessionRow = (r: Record<string, unknown>): ReadingSession => ({
  id: Number(r.id),
  at: iso(r.at),
  kind: r.kind as SessionKind,
  text_id: String(r.text_id),
  lang: String(r.lang),
  words: Number(r.words),
  wpm: Number(r.wpm),
  sprint_wpm: intOrNull(r.sprint_wpm),
  correct: Number(r.correct),
  total: Number(r.total),
  base_after: intOrNull(r.base_after),
});

const PROGRESS_COLS = 'base_wpm, calibrated_wpm, mode, auto, updated_at';
const SESSION_COLS = 'id, at, kind, text_id, lang, words, wpm, sprint_wpm, correct, total, base_after';

export async function getProgress(userId: number): Promise<ReadingProgress> {
  const rows = await q(`SELECT ${PROGRESS_COLS} FROM reading_progress WHERE user_id = $1`, [userId]);
  return progressRow(rows[0]);
}

export async function getReadingState(userId: number): Promise<ReadingState> {
  const [progress, rows] = await Promise.all([
    getProgress(userId),
    q(`SELECT ${SESSION_COLS} FROM reading_sessions WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT $2`, [userId, LIST_LIMIT]),
  ]);
  return { progress, sessions: rows.map(sessionRow) };
}

/** Absent keys stay as they are; `base_wpm: null` clears the base back to the age table. */
export async function updateProgress(userId: number, patch: ProgressPatch): Promise<ReadingProgress> {
  const r = await q(
    `INSERT INTO reading_progress (user_id, base_wpm, mode, auto)
     VALUES ($1, $3::int, COALESCE($4::text, 'auto'), COALESCE($5::boolean, TRUE))
     ON CONFLICT (user_id) DO UPDATE SET
       base_wpm   = CASE WHEN $2::boolean THEN EXCLUDED.base_wpm ELSE reading_progress.base_wpm END,
       mode       = COALESCE($4::text, reading_progress.mode),
       auto       = COALESCE($5::boolean, reading_progress.auto),
       updated_at = now()
     RETURNING ${PROGRESS_COLS}`,
    [userId, patch.base_wpm !== undefined, patch.base_wpm ?? null, patch.mode ?? null, patch.auto ?? null],
  );
  return progressRow(r[0]);
}

/**
 * Where a session may move the base. A training step stays within ±10 % of a known base. A
 * check re-anchors the base to a share of the measured speed, so it may move any distance
 * down but never above what was measured (or the client's floor, for a very slow reader).
 */
function checkBaseAfter(s: SessionInput, base: number | null): void {
  if (s.base_after == null) return;
  if (s.kind === 'check') {
    if (s.base_after > Math.max(s.wpm, CLIENT_FLOOR_WPM)) {
      throw new ReadingError('reading_jump', 400, 'a check cannot set the base above the measured speed');
    }
    return;
  }
  if (base !== null && Math.abs(s.base_after - base) * 10 > base) {
    throw new ReadingError('reading_jump', 400, 'the base can move at most 10 % in one session');
  }
}

/**
 * Records a finished session and applies what it decided, all in one transaction. The
 * progress row is locked first, so two parallel posts cannot both pass the daily cap or
 * both be measured against the same old base.
 */
export async function recordSession(userId: number, s: SessionInput): Promise<ReadingState> {
  await tx(async (c) => {
    await c.query('INSERT INTO reading_progress (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
    const cur = await c.query<{ base_wpm: number | null }>(
      'SELECT base_wpm FROM reading_progress WHERE user_id = $1 FOR UPDATE', [userId],
    );
    const base = intOrNull(cur.rows[0]?.base_wpm);

    const today = await c.query<{ c: number }>(
      `SELECT count(*)::int AS c FROM reading_sessions WHERE user_id = $1 AND at > now() - interval '24 hours'`,
      [userId],
    );
    if (Number(today.rows[0]?.c) >= DAILY_SESSION_CAP) {
      throw new ReadingError('reading_daily_limit', 429, `at most ${DAILY_SESSION_CAP} sessions a day`);
    }
    checkBaseAfter(s, base);

    await c.query(
      `INSERT INTO reading_sessions
         (user_id, kind, text_id, lang, words, wpm, sprint_wpm, correct, total, base_before, base_after)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [userId, s.kind, s.text_id, s.lang, s.words, s.wpm, s.sprint_wpm ?? null, s.correct, s.total, base, s.base_after ?? null],
    );
    await c.query(
      `UPDATE reading_progress SET
         base_wpm       = COALESCE($2::int, base_wpm),
         calibrated_wpm = CASE WHEN $3::boolean THEN $4::int ELSE calibrated_wpm END,
         updated_at     = now()
       WHERE user_id = $1`,
      [userId, s.base_after ?? null, s.kind === 'check', s.wpm],
    );
    await c.query(
      `DELETE FROM reading_sessions WHERE id IN (
         SELECT id FROM reading_sessions WHERE user_id = $1 ORDER BY at DESC, id DESC OFFSET $2)`,
      [userId, HISTORY_CAP],
    );
  });
  return getReadingState(userId);
}

export interface ReadingSummary {
  progress: ReadingProgress;
  lastCheck: { wpm: number; at: string } | null;
  train: number;
  checks: number;
  /** share of right answers over the period, 0..1; null when no question was asked */
  comprehension: number | null;
  /** the base at the start of the period, as the first session in it found it */
  baseAtStart: number | null;
}

export async function readingSummary(userId: number, days: number): Promise<ReadingSummary> {
  const [progress, last, agg, first] = await Promise.all([
    getProgress(userId),
    q(`SELECT wpm, at FROM reading_sessions WHERE user_id = $1 AND kind = 'check' ORDER BY at DESC, id DESC LIMIT 1`, [userId]),
    q(
      `SELECT count(*) FILTER (WHERE kind = 'train')::int AS train,
              count(*) FILTER (WHERE kind = 'check')::int AS checks,
              COALESCE(sum(correct), 0)::int AS correct,
              COALESCE(sum(total), 0)::int AS total
         FROM reading_sessions WHERE user_id = $1 AND at > now() - make_interval(days => $2)`,
      [userId, days],
    ),
    q(
      `SELECT base_before, base_after FROM reading_sessions
        WHERE user_id = $1 AND at > now() - make_interval(days => $2) ORDER BY at, id LIMIT 1`,
      [userId, days],
    ),
  ]);
  const a = agg[0] ?? {};
  const total = Number(a.total ?? 0);
  return {
    progress,
    lastCheck: last[0] ? { wpm: Number(last[0].wpm), at: iso(last[0].at) } : null,
    train: Number(a.train ?? 0),
    checks: Number(a.checks ?? 0),
    comprehension: total > 0 ? Number(a.correct) / total : null,
    baseAtStart: first[0] ? intOrNull(first[0].base_before) ?? intOrNull(first[0].base_after) : null,
  };
}
