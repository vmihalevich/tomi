import { q } from './db/pool.js';
import { config } from './config.js';
import { log } from './log.js';
import { EXTRACTION_RETRY_DAYS } from './memory/extract.js';

/**
 * `auth_attempts` exists only to make the login/register rate limits survive a restart and
 * work across processes. Both windows are measured in hours, so a row older than a day has
 * no way to affect a decision — it is pure growth.
 *
 * Deliberately not here: `usage_events`. That table is the audit trail behind
 * `credit_events.usage_id`, and deleting rows would quietly turn spend history into gaps
 * while the ledger still claims the money moved. How long financial records are kept is a
 * product and legal decision, not something a cleanup job should assume.
 */
const AUTH_ATTEMPT_RETENTION_DAYS = 7;

export async function purgeOldAuthAttempts(): Promise<number> {
  const rows = await q<{ id: number }>(
    `DELETE FROM auth_attempts
      WHERE created_at < now() - ($1 || ' days')::interval
      RETURNING id`,
    [AUTH_ATTEMPT_RETENTION_DAYS],
  );
  if (rows.length) log.info('purged auth attempts', { rows: rows.length });
  return rows.length;
}

/**
 * Transcripts are kept for as long as the user's memory mode says, and no longer.
 *
 * This is what makes the four memory modes mean four different things rather than one.
 * Facts and summaries survive — they are small, they are what memory is *for*, and they
 * carry far less than a verbatim conversation does. Raw messages are the part with a shelf
 * life:
 *
 *   important — dropped once the session has ended and extraction has read them
 *   summary   — the same. The session is only ended after closeIdleSessions has run the
 *               final extraction and the summary. Messages that
 *               extraction skipped (rate limit, no credits) stay until a retry reads them
 *               (retryDeferredExtractions), or EXTRACTION_RETRY_DAYS at most.
 *   full      — kept for MEMORY_RETENTION_DAYS
 *
 * Storing conversations forever is a promise nobody asked us to make.
 */
export async function purgeExpiredTranscripts(): Promise<number> {
  const rows = await q<{ id: number }>(
    `DELETE FROM messages m
      USING sessions s, users u
      WHERE m.session_id = s.id AND u.id = s.user_id
        AND (
          (u.memory_mode IN ('important', 'summary') AND s.ended_at IS NOT NULL
            AND (m.id <= s.extracted_upto OR s.ended_at < now() - ($2 || ' days')::interval))
          OR (u.memory_mode = 'full'
              AND m.created_at < now() - ($1 || ' days')::interval)
          OR u.memory_mode = 'off'
        )
      RETURNING m.id`,
    [config.memory.retentionDays, EXTRACTION_RETRY_DAYS],
  );
  if (rows.length) log.info('purged expired transcripts', { rows: rows.length });
  return rows.length;
}

/**
 * Embedding cache entries nobody has needed in a long time.
 *
 * Losing one costs a single re-embedding at two hundredths of a cent; keeping every string
 * this service has ever seen costs disk forever.
 */
export async function purgeEmbeddingCache(days = 90): Promise<number> {
  const rows = await q<{ hash: string }>(
    `DELETE FROM embedding_cache WHERE created_at < now() - ($1 || ' days')::interval RETURNING hash`,
    [days],
  );
  if (rows.length) log.info('purged embedding cache', { rows: rows.length });
  return rows.length;
}

/**
 * How long raw telemetry is kept.
 *
 * `app_events` takes a row on every client load, so it grows faster than anything else here
 * — and it is the one table whose content is already saved somewhere else: `rollup.ts`
 * folds each day into a single `metrics_daily` row, and the dashboard reads that, never the
 * raw rows. Unlike `usage_events` this is not a financial record; no `credit_events` row
 * points at it, so age is the only thing that decides.
 *
 * The floor is 30 days, not 1, because the raw rows are still read directly in two places:
 * `rollupDay()` recomputes `users_seen` / `anon_visitors` / `countries` from them, and the
 * panels the aggregate does not cover (geography, platforms, referrers, the funnel) query
 * them live over a window that defaults to the last 30 days. A shorter retention would not
 * fail anywhere — it would quietly shrink those charts and zero out the visitor columns of
 * every day a later backfill recomputes, which is the kind of wrong nobody notices.
 *
 * The default of ninety days is the same window transcripts get on `full`, and sits well
 * clear of the floor.
 */
function appEventRetentionDays(): number {
  const raw = process.env.APP_EVENTS_RETENTION_DAYS;
  if (raw === undefined || raw.trim() === '') return 90;
  const n = Number(raw);
  // Fail at boot rather than fall back, for the reason config.ts fails at boot: a typo
  // parses as NaN, NaN compares false against every bound, and a retention window that
  // silently reverts to a default is a setting nobody can tell is not in effect.
  if (!Number.isInteger(n) || n < 30) {
    throw new Error(
      `APP_EVENTS_RETENTION_DAYS="${raw}" is not a valid setting: expected a whole number of days, at least 30`,
    );
  }
  return n;
}

const APP_EVENT_RETENTION_DAYS = appEventRetentionDays();

/**
 * Deleted in batches, unlike the three above.
 *
 * Those clean small tables; this one can meet a first run with years of backlog, and a
 * single statement over millions of rows would hit the 15-second `statement_timeout` set in
 * `db/pool.ts`, roll back, and hit it again on every pass after that — a cleanup that never
 * once commits. Bounded batches make progress on each pass and cap how long one pass holds a
 * connection; whatever is left is taken by the next hourly run.
 */
const APP_EVENT_BATCH = 5_000;
const APP_EVENT_MAX_BATCHES = 20;

export async function purgeOldAppEvents(days = APP_EVENT_RETENTION_DAYS): Promise<number> {
  let total = 0;
  for (let i = 0; i < APP_EVENT_MAX_BATCHES; i++) {
    // by primary key, chosen through the created_at index: the delete then touches exactly
    // the rows the subquery picked, without re-scanning as the table shrinks under it
    const rows = await q<{ id: number }>(
      `DELETE FROM app_events
        WHERE id IN (
          SELECT id FROM app_events
           WHERE created_at < now() - ($1 || ' days')::interval
           ORDER BY created_at
           LIMIT $2)
        RETURNING id`,
      [days, APP_EVENT_BATCH],
    );
    total += rows.length;
    if (rows.length < APP_EVENT_BATCH) break;
  }
  if (total) log.info('purged app events', { rows: total, days });
  return total;
}
