import { q, one } from './db/pool.js';
import { PRICE_STALE_DAYS } from './config.js';

/**
 * Read-only analytics behind the admin panel. Lives outside routes/ so the smoke
 * test can exercise the SQL on PGlite without spinning up HTTP.
 *
 * All money is integer micro-dollars. BIGINT sums come back as strings from pg —
 * they are passed through untouched; the client converts at display time.
 */

export interface StatsOverview {
  users: {
    total: number;
    active_7d: number;
    active_30d: number;
    new_7d: number;
    disabled: number;
  };
  usage: {
    today_micros: string | number;
    today_calls: number;
    month_micros: string | number;
    month_in_tokens: string | number;
    month_out_tokens: string | number;
    total_micros: string | number;
    calls: number;
    failures: number;
    estimated: number;
  };
  latency: { p50: number | null; p95: number | null; avg: number | null };
  db: { bytes: number; messages: number; usage_rows: number };
  stale_prices: number;
  price_stale_days: number;
}

export async function statsOverview(): Promise<StatsOverview> {
  const [users, usage, latency, db, stale] = await Promise.all([
    one(`SELECT count(*)::int AS total,
                count(*) FILTER (WHERE last_seen_at > now() - interval '7 days')::int  AS active_7d,
                count(*) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS active_30d,
                count(*) FILTER (WHERE created_at > now() - interval '7 days')::int    AS new_7d,
                count(*) FILTER (WHERE disabled)::int AS disabled
           FROM users`),
    one(`SELECT
           COALESCE(sum(cost_micros) FILTER (WHERE created_at >= date_trunc('day', now())), 0)   AS today_micros,
           count(*)   FILTER (WHERE created_at >= date_trunc('day', now()))::int                 AS today_calls,
           COALESCE(sum(cost_micros) FILTER (WHERE created_at >= date_trunc('month', now())), 0) AS month_micros,
           COALESCE(sum(in_tokens)  FILTER (WHERE created_at >= date_trunc('month', now())), 0)  AS month_in_tokens,
           COALESCE(sum(out_tokens) FILTER (WHERE created_at >= date_trunc('month', now())), 0)  AS month_out_tokens,
           COALESCE(sum(cost_micros), 0) AS total_micros,
           count(*)::int AS calls,
           count(*) FILTER (WHERE NOT ok)::int AS failures,
           count(*) FILTER (WHERE estimated)::int AS estimated
         FROM usage_events`),
    one(`SELECT percentile_cont(0.5)  WITHIN GROUP (ORDER BY latency_ms) AS p50,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95,
                avg(latency_ms) AS avg
           FROM usage_events
          WHERE created_at > now() - interval '7 days' AND latency_ms IS NOT NULL`),
    one(`SELECT pg_database_size(current_database()) AS bytes,
                (SELECT count(*)::int FROM messages)     AS messages,
                (SELECT count(*)::int FROM usage_events) AS usage_rows`),
    one(`SELECT count(*)::int AS c FROM models
          WHERE enabled AND (price_checked_at IS NULL
                             OR price_checked_at < now() - ($1 || ' days')::interval)`,
        [PRICE_STALE_DAYS]),
  ]);

  return {
    users: users as StatsOverview['users'],
    usage: usage as StatsOverview['usage'],
    latency: {
      p50: latency?.p50 == null ? null : Math.round(Number(latency.p50)),
      p95: latency?.p95 == null ? null : Math.round(Number(latency.p95)),
      avg: latency?.avg == null ? null : Math.round(Number(latency.avg)),
    },
    db: { ...(db as StatsOverview['db']), bytes: Number(db?.bytes ?? 0) },
    // a loud flag: unverified prices mean every number above is suspect
    stale_prices: stale?.c ?? 0,
    price_stale_days: PRICE_STALE_DAYS,
  };
}

/**
 * Daily series for the charts: spend, tokens, calls, failures, distinct users.
 * Dense: quiet days come back as zero rows, otherwise the chart silently compresses
 * the x-axis and a 30-day view stops meaning 30 days.
 */
export function usageDaily(days: number): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT d.day::date AS day,
            COALESCE(sum(e.cost_micros), 0)::bigint AS cost_micros,
            COALESCE(sum(e.in_tokens), 0)::bigint  AS in_tokens,
            COALESCE(sum(e.out_tokens), 0)::bigint AS out_tokens,
            count(e.id)::int AS calls,
            count(e.id) FILTER (WHERE NOT e.ok)::int AS failures,
            count(DISTINCT e.user_id)::int AS users
       FROM generate_series(date_trunc('day', now()) - (($1::int - 1) || ' days')::interval,
                            date_trunc('day', now()), interval '1 day') AS d(day)
       -- Range join, not date_trunc() on the column.
       --
       -- A function applied to created_at cannot use the index on it, so this scanned the
       -- whole of usage_events — a table that is deliberately never pruned, because it is
       -- the audit trail behind the credit ledger. A 30-day chart therefore got slower
       -- every week the service ran, with nothing in the query to suggest why.
       LEFT JOIN usage_events e
              ON e.created_at >= d.day AND e.created_at < d.day + interval '1 day'
             AND NOT e.pending
      GROUP BY 1 ORDER BY 1`,
    [days],
  );
}

/**
 * Day-of-week × hour heatmap of activity. dow: 0 = Sunday, as Postgres counts.
 *
 * `tzOffsetMin` is the viewer's UTC offset (JS: -getTimezoneOffset()), so the admin sees
 * their own evenings, not the server's. Anchoring on AT TIME ZONE 'UTC' first makes the
 * result independent of the server session's TimeZone setting.
 */
export function usageHourly(days: number, tzOffsetMin = 0): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT EXTRACT(dow  FROM (created_at AT TIME ZONE 'UTC') + make_interval(mins => $2))::int AS dow,
            EXTRACT(hour FROM (created_at AT TIME ZONE 'UTC') + make_interval(mins => $2))::int AS hour,
            count(*)::int AS calls,
            sum(cost_micros)::bigint AS cost_micros
       FROM usage_events
      WHERE created_at > now() - ($1 || ' days')::interval
      GROUP BY 1, 2`,
    [days, tzOffsetMin],
  );
}

export function usageByModel(): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT provider, model_id,
            sum(cost_micros)::bigint AS cost_micros,
            sum(in_tokens)::bigint AS in_tokens,
            sum(out_tokens)::bigint AS out_tokens,
            count(*)::int AS calls,
            count(*) FILTER (WHERE NOT ok)::int AS failures
       FROM usage_events
      WHERE created_at >= date_trunc('month', now())
      GROUP BY 1,2 ORDER BY 3 DESC`,
  );
}

/** The credit ledger tail: who granted/deducted what, and to whom. */
export function recentCredits(limit: number, before?: number): Promise<Record<string, unknown>[]> {
  return q(
    // paged by id rather than by offset: the ledger only ever grows at the head, so an
    // offset would shift under the reader between one page and the next
    `SELECT e.id, e.user_id, u.email, e.delta_micros, e.reason, e.note, e.created_at,
            a.email AS actor_email
       FROM credit_events e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN users a ON a.id = e.actor_id
      WHERE ($2::bigint IS NULL OR e.id < $2)
      ORDER BY e.id DESC LIMIT $1`,
    [limit, before ?? null],
  );
}
