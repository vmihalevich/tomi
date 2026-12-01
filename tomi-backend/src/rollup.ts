import { q } from './db/pool.js';
import { log } from './log.js';

/**
 * Folds a day of raw events into one row.
 *
 * Written as a single upsert per day rather than a stream of counters kept live: a counter
 * that is incremented on every request drifts the first time a transaction rolls back, and
 * then no one can tell whether the dashboard or the raw data is lying. Recomputing from the
 * source means the two can always be compared — and the smoke suite does exactly that.
 *
 * `NOT pending` matters more than it looks. A reservation lands in usage_events the moment
 * a call starts, with zero cost and ok = true, and is only completed when the provider
 * answers. Counting those rows would report in-flight calls as successful free ones.
 */
export async function rollupDay(day: string): Promise<void> {
  await q(
    `INSERT INTO metrics_daily (
       day, users_active, users_seen, users_new, anon_visitors, sessions, messages,
       ai_calls, ai_failures, tokens_in, tokens_out, tokens_cache_read, tokens_cache_write,
       cost_micros, facts_added, countries, computed_at)
     SELECT
       d.day,
       (SELECT count(DISTINCT user_id) FROM usage_events
         WHERE NOT pending AND created_at >= d.day AND created_at < d.day + 1),
       (SELECT count(DISTINCT user_id) FROM app_events
         WHERE user_id IS NOT NULL AND created_at >= d.day AND created_at < d.day + 1),
       (SELECT count(*) FROM users WHERE created_at >= d.day AND created_at < d.day + 1),
       (SELECT count(DISTINCT anon_day) FROM app_events
         WHERE created_at >= d.day AND created_at < d.day + 1),
       (SELECT count(*) FROM sessions WHERE started_at >= d.day AND started_at < d.day + 1),
       (SELECT count(*) FROM messages WHERE created_at >= d.day AND created_at < d.day + 1),
       COALESCE(u.calls, 0), COALESCE(u.failures, 0),
       COALESCE(u.tin, 0), COALESCE(u.tout, 0), COALESCE(u.tcr, 0), COALESCE(u.tcw, 0),
       COALESCE(u.cost, 0),
       (SELECT count(*) FROM memory_facts WHERE created_at >= d.day AND created_at < d.day + 1),
       (SELECT jsonb_object_agg(country, n) FROM (
          SELECT country, count(DISTINCT anon_day)::int AS n FROM app_events
           WHERE country IS NOT NULL AND created_at >= d.day AND created_at < d.day + 1
           GROUP BY country) c),
       now()
     FROM (SELECT $1::date AS day) d
     LEFT JOIN LATERAL (
       SELECT count(*)::int AS calls,
              count(*) FILTER (WHERE NOT ok)::int AS failures,
              sum(in_tokens)::bigint AS tin, sum(out_tokens)::bigint AS tout,
              sum(cache_read_tokens)::bigint AS tcr, sum(cache_write_tokens)::bigint AS tcw,
              sum(cost_micros)::bigint AS cost
         FROM usage_events
        WHERE NOT pending AND created_at >= d.day AND created_at < d.day + 1
     ) u ON true
     ON CONFLICT (day) DO UPDATE SET
       users_active = EXCLUDED.users_active, users_seen = EXCLUDED.users_seen,
       users_new = EXCLUDED.users_new, anon_visitors = EXCLUDED.anon_visitors,
       sessions = EXCLUDED.sessions, messages = EXCLUDED.messages,
       ai_calls = EXCLUDED.ai_calls, ai_failures = EXCLUDED.ai_failures,
       tokens_in = EXCLUDED.tokens_in, tokens_out = EXCLUDED.tokens_out,
       tokens_cache_read = EXCLUDED.tokens_cache_read,
       tokens_cache_write = EXCLUDED.tokens_cache_write,
       cost_micros = EXCLUDED.cost_micros, facts_added = EXCLUDED.facts_added,
       countries = EXCLUDED.countries, computed_at = now()`,
    [day],
  );
}

/**
 * Recompute the recent past.
 *
 * Three days, not one: a call that started before midnight settles after it, a container in
 * another timezone rounds differently, and a backfill after an outage lands late. Rewriting
 * three cheap days is less work than reasoning about which of those happened.
 */
export async function rollupRecent(days = 3): Promise<void> {
  // The days come from the database, not from `new Date()`.
  //
  // Node builds an ISO date in UTC while Postgres compares against its own session
  // timezone, and for the hours where those two disagree about what day it is, a rollup
  // computed for "today" summed a window that contained none of today's rows. It reported
  // zeros while the raw table held hundreds — the worst kind of wrong, because nothing
  // errors and the chart just looks quiet.
  const rows = await q<{ day: string }>(
    `SELECT to_char(current_date - g, 'YYYY-MM-DD') AS day FROM generate_series(0, $1 - 1) g`,
    [days],
  );
  for (const r of rows) await rollupDay(r.day);
}

/** One-off backfill: everything from the first user to yesterday. */
export async function rollupBackfill(): Promise<number> {
  const rows = await q<{ day: string }>(
    `SELECT to_char(gs, 'YYYY-MM-DD') AS day
       FROM generate_series(
         COALESCE((SELECT min(created_at)::date FROM users), current_date),
         current_date, interval '1 day') gs`,
  );
  for (const r of rows) await rollupDay(r.day);
  log.info('metrics backfilled', { days: rows.length });
  return rows.length;
}
