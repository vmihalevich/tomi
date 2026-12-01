import { q, tx } from './db/pool.js';
import { LOCK_NS } from './db/locks.js';
import { zonedToUtc } from './ai/tools/time.js';

/**
 * Reminders: stored here, delivered by the client with a local phrase.
 *
 * The server never speaks at fire time — a model call nobody asked for is money spent without
 * an action from the user. The app polls `GET /api/reminders?due=1` and says the text itself.
 */

export const MAX_OPEN_REMINDERS = 50;
export const MAX_REMINDER_TEXT = 200;
const MAX_AHEAD_MS = 366 * 86_400_000;
const MAX_IN_MINUTES = 366 * 24 * 60;

export interface ReminderRow {
  id: number;
  text: string;
  due_at: string;
  created_at: string;
  source: string;
}

export class ReminderError extends Error {
  constructor(readonly code: 'bad_due' | 'past' | 'too_far' | 'timezone_unknown' | 'too_many' | 'bad_text', message: string) {
    super(message);
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const row = (r: Record<string, unknown>): ReminderRow => ({
  id: Number(r.id), text: String(r.text), due_at: iso(r.due_at), created_at: iso(r.created_at), source: String(r.source),
});

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const ABSOLUTE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * When a reminder is due, from what the model wrote.
 *
 * `in_minutes` is relative and needs no zone. A wall time without an offset is read in the
 * user's zone — "tomorrow at nine" means nine where they are, not in UTC — and without a
 * known zone it is refused rather than guessed. A time with an explicit offset is absolute.
 */
export function resolveDue(
  input: { due?: string | null; in_minutes?: number | null },
  tz: string | null,
  now: Date = new Date(),
): Date {
  let at: Date;
  if (input.in_minutes != null) {
    const m = input.in_minutes;
    if (!Number.isInteger(m) || m < 1 || m > MAX_IN_MINUTES) throw new ReminderError('bad_due', 'in_minutes must be a whole number from 1 to 527040');
    at = new Date(now.getTime() + m * 60_000);
  } else if (typeof input.due === 'string' && input.due.trim()) {
    const s = input.due.trim();
    if (ABSOLUTE.test(s)) {
      // `+0300` is legal ISO 8601 but not something Date parses everywhere
      at = new Date(s.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    } else {
      const m = LOCAL.exec(s);
      if (!m) throw new ReminderError('bad_due', 'due must look like 2026-09-23T09:00 (local time) or carry an offset');
      if (!tz) {
        throw new ReminderError('timezone_unknown', "the user's timezone is unknown: use in_minutes, a time with a UTC offset, or ask where they are");
      }
      const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(m[i]));
      const probe = new Date(Date.UTC(y, mo - 1, d, h, mi));
      if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59) {
        throw new ReminderError('bad_due', 'that date or time does not exist');
      }
      at = zonedToUtc(y, mo, d, h, mi, tz);
    }
  } else {
    throw new ReminderError('bad_due', 'give either due or in_minutes');
  }
  if (Number.isNaN(at.getTime())) throw new ReminderError('bad_due', 'unreadable time');
  if (at.getTime() <= now.getTime()) throw new ReminderError('past', 'that time has already passed');
  if (at.getTime() - now.getTime() > MAX_AHEAD_MS) throw new ReminderError('too_far', 'reminders can be at most a year ahead');
  return at;
}

/** One line of text: it is read aloud by a local template, not rendered as a document. */
export function cleanReminderText(t: string): string {
  const s = String(t ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) throw new ReminderError('bad_text', 'the reminder needs some text');
  if (s.length > MAX_REMINDER_TEXT) throw new ReminderError('bad_text', `at most ${MAX_REMINDER_TEXT} characters`);
  return s;
}

/** The cap is checked under a per-user lock, so two parallel turns cannot both take slot 50. */
export async function createReminder(
  userId: number, text: string, dueAt: Date, source: 'tool' | 'user' = 'tool',
): Promise<ReminderRow> {
  const clean = cleanReminderText(text);
  return tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock($1, $2)', [LOCK_NS.reminders, userId]);
    const n = await c.query<{ c: number }>(
      'SELECT count(*)::int AS c FROM reminders WHERE user_id = $1 AND done_at IS NULL AND cancelled_at IS NULL',
      [userId],
    );
    if (Number(n.rows[0]?.c) >= MAX_OPEN_REMINDERS) {
      throw new ReminderError('too_many', `at most ${MAX_OPEN_REMINDERS} open reminders; cancel some first`);
    }
    const r = await c.query(
      `INSERT INTO reminders (user_id, text, due_at, source) VALUES ($1,$2,$3,$4)
       RETURNING id, text, due_at, created_at, source`,
      [userId, clean, dueAt.toISOString(), source],
    );
    return row(r.rows[0]);
  });
}

/** Open reminders, soonest first; with `dueWithinMinutes`, only those due by then. */
export async function listReminders(
  userId: number, opts: { dueWithinMinutes?: number; limit?: number } = {},
): Promise<ReminderRow[]> {
  const rows = await q(
    `SELECT id, text, due_at, created_at, source FROM reminders
      WHERE user_id = $1 AND done_at IS NULL AND cancelled_at IS NULL
        AND ($2::int IS NULL OR due_at <= now() + ($2::int * interval '1 minute'))
      ORDER BY due_at, id LIMIT $3`,
    [userId, opts.dueWithinMinutes ?? null, opts.limit ?? MAX_OPEN_REMINDERS],
  );
  return rows.map(row);
}

/** false when the id is not this user's open reminder — nobody learns whether it exists */
export async function completeReminder(userId: number, id: number): Promise<boolean> {
  const r = await q(
    `UPDATE reminders SET done_at = now()
      WHERE id = $1 AND user_id = $2 AND done_at IS NULL AND cancelled_at IS NULL RETURNING id`,
    [id, userId],
  );
  return r.length === 1;
}

export async function cancelReminder(userId: number, id: number): Promise<boolean> {
  const r = await q(
    `UPDATE reminders SET cancelled_at = now()
      WHERE id = $1 AND user_id = $2 AND done_at IS NULL AND cancelled_at IS NULL RETURNING id`,
    [id, userId],
  );
  return r.length === 1;
}
