import { q, one, withLongQueries } from './db/pool.js';

/**
 * The analytics the dashboard needed and the database could not answer.
 *
 * Everything here reads `metrics_daily` for anything older than today and the raw tables
 * for today, which is the only way a panel over an audit trail that is never pruned stays
 * fast as the trail grows.
 *
 * Two conventions, both load-bearing:
 *   * `NOT pending` on every count of calls or spend. A reservation is written when a call
 *     starts and completed when it answers; counting the pending rows reports in-flight
 *     work as successful and free.
 *   * Dates are compared by range (`>= day AND < day + 1`), never with date_trunc() on the
 *     column. A function on the column cannot use the index, and these tables are the two
 *     biggest in the database.
 */

export interface Range {
  from: string;
  to: string;
}

/** Inclusive of both ends, defaulting to the last 30 days. */
export function normaliseRange(from?: string, to?: string): Range {
  const end = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : new Date().toISOString().slice(0, 10);
  const start =
    from && /^\d{4}-\d{2}-\d{2}$/.test(from)
      ? from
      : new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

export interface OverviewCard {
  value: number;
  /** the same measure over the preceding window of equal length */
  previous: number;
}

/**
 * Headline numbers with a comparison window.
 *
 * A number without a comparison is decoration: "42 active users" tells you nothing until
 * you know last week was 30. The previous window is always the same length, immediately
 * before the current one.
 */
export async function overview(r: Range): Promise<Record<string, OverviewCard>> {
  const span = Math.max(
    1,
    Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1,
  );
  const prevTo = new Date(Date.parse(r.from) - 86_400_000).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(r.from) - span * 86_400_000).toISOString().slice(0, 10);

  const sums = async (from: string, to: string) =>
    one<Record<string, number>>(
      `SELECT
         COALESCE(sum(ai_calls), 0)::int        AS calls,
         COALESCE(sum(ai_failures), 0)::int     AS failures,
         COALESCE(sum(messages), 0)::int        AS messages,
         COALESCE(sum(sessions), 0)::int        AS sessions,
         COALESCE(sum(users_new), 0)::int       AS new_users,
         COALESCE(sum(anon_visitors), 0)::int   AS visitors,
         COALESCE(sum(cost_micros), 0)::bigint  AS cost_micros,
         COALESCE(sum(tokens_in + tokens_out + tokens_cache_read + tokens_cache_write), 0)::bigint AS tokens,
         COALESCE(sum(facts_added), 0)::int     AS facts
       FROM metrics_daily WHERE day >= $1::date AND day <= $2::date`,
      [from, to],
    );

  const [cur, prev, activeNow, activePrev] = await Promise.all([
    sums(r.from, r.to),
    sums(prevFrom, prevTo),
    one<{ n: number }>(
      `SELECT count(DISTINCT user_id)::int AS n FROM usage_events
        WHERE NOT pending AND created_at >= $1::date AND created_at < $2::date + 1`,
      [r.from, r.to],
    ),
    one<{ n: number }>(
      `SELECT count(DISTINCT user_id)::int AS n FROM usage_events
        WHERE NOT pending AND created_at >= $1::date AND created_at < $2::date + 1`,
      [prevFrom, prevTo],
    ),
  ]);

  const card = (k: string): OverviewCard => ({
    value: Number(cur?.[k] ?? 0),
    previous: Number(prev?.[k] ?? 0),
  });

  return {
    active_users: { value: Number(activeNow?.n ?? 0), previous: Number(activePrev?.n ?? 0) },
    new_users: card('new_users'),
    visitors: card('visitors'),
    sessions: card('sessions'),
    messages: card('messages'),
    ai_calls: card('calls'),
    ai_failures: card('failures'),
    cost_micros: card('cost_micros'),
    tokens: card('tokens'),
    facts: card('facts'),
  };
}

/**
 * Active users at three windows, per day.
 *
 * DAU/WAU/MAU are rolling counts, not sums: a user active on three days of a week counts
 * once in that week's WAU. Summing daily figures — the tempting shortcut — inflates every
 * number by the amount people come back, which is precisely the thing being measured.
 */
export async function activeUsers(r: Range): Promise<{ day: string; dau: number; wau: number; mau: number }[]> {
  return withLongQueries(60_000, async (c) => {
    const res = await c.query(
      `WITH days AS (
         SELECT generate_series($1::date, $2::date, interval '1 day')::date AS day
       )
       SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
         (SELECT count(DISTINCT user_id)::int FROM usage_events
           WHERE NOT pending AND created_at >= d.day AND created_at < d.day + 1) AS dau,
         (SELECT count(DISTINCT user_id)::int FROM usage_events
           WHERE NOT pending AND created_at > d.day - 6 AND created_at < d.day + 1) AS wau,
         (SELECT count(DISTINCT user_id)::int FROM usage_events
           WHERE NOT pending AND created_at > d.day - 29 AND created_at < d.day + 1) AS mau
       FROM days d ORDER BY d.day`,
      [r.from, r.to],
    );
    return res.rows as { day: string; dau: number; wau: number; mau: number }[];
  });
}

/**
 * Retention cohorts: of the people who signed up in week N, how many were still active
 * in week N+1, N+2, and so on.
 *
 * This is the one number that says whether the product works. Everything else can be moved
 * by a link on social media.
 */
export async function retention(
  cohort: 'week' | 'month',
  span: number,
): Promise<{ cohort: string; size: number; periods: number[] }[]> {
  return withLongQueries(60_000, async (c) => {
    const res = await c.query(
      `WITH cohorts AS (
         SELECT id, date_trunc($1, created_at) AS cohort FROM users
          WHERE created_at > now() - ($2 || ' ' || $1 || 's')::interval
       ),
       activity AS (
         SELECT DISTINCT c.cohort, c.id,
                (EXTRACT(epoch FROM date_trunc($1, e.created_at) - c.cohort)
                  / EXTRACT(epoch FROM ('1 ' || $1)::interval))::int AS period
           FROM cohorts c
           JOIN usage_events e ON e.user_id = c.id AND NOT e.pending
       )
       SELECT to_char(c.cohort, 'YYYY-MM-DD') AS cohort,
              count(DISTINCT c.id)::int AS size,
              (SELECT array_agg(cnt ORDER BY period) FROM (
                 SELECT period, count(DISTINCT id)::int AS cnt
                   FROM activity a WHERE a.cohort = c.cohort AND period >= 0
                  GROUP BY period ORDER BY period) p) AS periods
         FROM cohorts c
        GROUP BY c.cohort
        ORDER BY c.cohort DESC`,
      [cohort, span],
    );
    return res.rows.map((row: any) => ({
      cohort: row.cohort,
      size: row.size,
      periods: (row.periods ?? []) as number[],
    }));
  });
}

/** How many days out of the window each person showed up — the shape of habit, not its average. */
export async function returnFrequency(r: Range): Promise<{ days_active: number; users: number }[]> {
  return q<{ days_active: number; users: number }>(
    `WITH per_user AS (
       SELECT user_id, count(DISTINCT created_at::date)::int AS days_active
         FROM usage_events
        WHERE NOT pending AND created_at >= $1::date AND created_at < $2::date + 1
        GROUP BY user_id
     )
     SELECT days_active, count(*)::int AS users FROM per_user GROUP BY days_active ORDER BY days_active`,
    [r.from, r.to],
  );
}

/**
 * Session length, measured from the messages themselves.
 *
 * `ended_at` is not usable for this: it is only set when a session is summarised, so most
 * sessions have none. First message to last message is a lower bound, but it is a lower
 * bound derived from data that always exists.
 */
export async function sessionStats(r: Range): Promise<{
  buckets: { bucket: string; sessions: number }[];
  median_minutes: number | null;
  avg_messages: number | null;
}> {
  const [buckets, agg] = await Promise.all([
    q<{ bucket: string; sessions: number }>(
      `WITH spans AS (
         SELECT s.id,
                EXTRACT(epoch FROM (max(m.created_at) - min(m.created_at))) / 60 AS minutes
           FROM sessions s JOIN messages m ON m.session_id = s.id
          WHERE s.started_at >= $1::date AND s.started_at < $2::date + 1
          GROUP BY s.id
       )
       SELECT CASE
                WHEN minutes < 1 THEN '<1m'
                WHEN minutes < 5 THEN '1-5m'
                WHEN minutes < 15 THEN '5-15m'
                WHEN minutes < 60 THEN '15-60m'
                ELSE '60m+'
              END AS bucket,
              count(*)::int AS sessions
         FROM spans GROUP BY 1
         ORDER BY min(minutes)`,
      [r.from, r.to],
    ),
    one<{ median: number | null; avg_messages: number | null }>(
      `WITH spans AS (
         SELECT s.id, s.message_count,
                EXTRACT(epoch FROM (max(m.created_at) - min(m.created_at))) / 60 AS minutes
           FROM sessions s JOIN messages m ON m.session_id = s.id
          WHERE s.started_at >= $1::date AND s.started_at < $2::date + 1
          GROUP BY s.id
       )
       SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) AS median,
              avg(message_count)::float AS avg_messages FROM spans`,
      [r.from, r.to],
    ),
  ]);

  return {
    buckets,
    median_minutes: agg?.median != null ? Number(agg.median) : null,
    avg_messages: agg?.avg_messages != null ? Number(agg.avg_messages) : null,
  };
}

export async function geography(r: Range): Promise<{ country: string; visitors: number; users: number }[]> {
  return q<{ country: string; visitors: number; users: number }>(
    `SELECT e.country,
            count(DISTINCT e.anon_day)::int AS visitors,
            count(DISTINCT e.user_id)::int  AS users
       FROM app_events e
      WHERE e.country IS NOT NULL
        AND e.created_at >= $1::date AND e.created_at < $2::date + 1
      GROUP BY e.country
      ORDER BY visitors DESC
      LIMIT 60`,
    [r.from, r.to],
  );
}

export async function platforms(r: Range): Promise<{ platform: string; visitors: number }[]> {
  return q<{ platform: string; visitors: number }>(
    `SELECT COALESCE(platform, 'unknown') AS platform, count(DISTINCT anon_day)::int AS visitors
       FROM app_events
      WHERE created_at >= $1::date AND created_at < $2::date + 1
      GROUP BY 1 ORDER BY visitors DESC`,
    [r.from, r.to],
  );
}

export async function referrers(r: Range): Promise<{ referrer_host: string; visitors: number }[]> {
  return q<{ referrer_host: string; visitors: number }>(
    `SELECT referrer_host, count(DISTINCT anon_day)::int AS visitors
       FROM app_events
      WHERE referrer_host IS NOT NULL
        AND created_at >= $1::date AND created_at < $2::date + 1
      GROUP BY 1 ORDER BY visitors DESC LIMIT 30`,
    [r.from, r.to],
  );
}

/**
 * The funnel a first-time visitor walks: opened the app, signed up, said something, came
 * back another day.
 */
export async function funnel(r: Range): Promise<Record<string, number>> {
  const row = await one<Record<string, number>>(
    `SELECT
       (SELECT count(DISTINCT anon_day)::int FROM app_events
         WHERE kind = 'open' AND created_at >= $1::date AND created_at < $2::date + 1) AS visited,
       (SELECT count(*)::int FROM users
         WHERE created_at >= $1::date AND created_at < $2::date + 1) AS registered,
       (SELECT count(DISTINCT u.id)::int FROM users u
         WHERE u.created_at >= $1::date AND u.created_at < $2::date + 1
           AND EXISTS (SELECT 1 FROM usage_events e WHERE e.user_id = u.id AND NOT e.pending)) AS spoke,
       (SELECT count(DISTINCT u.id)::int FROM users u
         WHERE u.created_at >= $1::date AND u.created_at < $2::date + 1
           AND (SELECT count(DISTINCT e.created_at::date) FROM usage_events e
                 WHERE e.user_id = u.id AND NOT e.pending) > 1) AS returned`,
    [r.from, r.to],
  );
  return {
    visited: Number(row?.visited ?? 0),
    registered: Number(row?.registered ?? 0),
    spoke: Number(row?.spoke ?? 0),
    returned: Number(row?.returned ?? 0),
  };
}

/** Spend and tokens per day, from the rollup — the series behind the cost chart. */
export async function costSeries(r: Range): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, ai_calls, ai_failures,
            tokens_in, tokens_out, tokens_cache_read, tokens_cache_write,
            cost_micros, users_active, messages, sessions, anon_visitors
       FROM metrics_daily WHERE day >= $1::date AND day <= $2::date ORDER BY day`,
    [r.from, r.to],
  );
}

/**
 * Per model, over an arbitrary window, with the cache axes.
 *
 * `saved_micros` is what cache reads would have cost at the plain input price minus what they
 * cost at the cache-read price, at today's prices. The provider-reported sum covers only rows
 * where the provider reported a figure, and `our_cost_reported_micros` is our charge over the
 * same rows, so the two compare like for like. The hit rate is derived by the caller from
 * `in_tokens` (uncached input), `cache_read_tokens` and `cache_write_tokens`.
 */
export async function modelBreakdown(r: Range): Promise<ModelBreakdownRow[]> {
  const rows = await q<Record<string, any>>(
    `SELECT e.provider, e.model_id, m.label, m.kind,
            count(*)::int AS calls,
            count(*) FILTER (WHERE NOT e.ok)::int AS failures,
            sum(e.in_tokens)::bigint AS in_tokens,
            sum(e.out_tokens)::bigint AS out_tokens,
            sum(e.cache_read_tokens)::bigint AS cache_read_tokens,
            sum(e.cache_write_tokens)::bigint AS cache_write_tokens,
            sum(e.cost_micros)::bigint AS cost_micros,
            avg(e.latency_ms)::int AS avg_latency_ms,
            count(DISTINCT e.user_id)::int AS users,
            floor(sum(e.cache_read_tokens::numeric
                      * GREATEST(m.price_in_micros_per_mtok - m.price_cache_read_micros_per_mtok, 0))
                  / 1000000)::bigint AS saved_micros,
            count(e.provider_cost_micros)::int AS provider_reported_calls,
            COALESCE(sum(e.provider_cost_micros), 0)::bigint AS provider_cost_micros,
            COALESCE(sum(e.cost_micros) FILTER (WHERE e.provider_cost_micros IS NOT NULL), 0)::bigint
              AS our_cost_reported_micros
       FROM usage_events e
       LEFT JOIN models m ON m.id = e.model_pk
      WHERE NOT e.pending AND e.created_at >= $1::date AND e.created_at < $2::date + 1
      GROUP BY e.provider, e.model_id, m.label, m.kind
      ORDER BY cost_micros DESC`,
    [r.from, r.to],
  );
  return rows.map((m) => ({ ...m, cache_hit_rate: cacheHitRate(m.in_tokens, m.cache_read_tokens, m.cache_write_tokens) }));
}

/** Share of input tokens served from cache; null when there was no input at all. */
export function cacheHitRate(inTokens: unknown, read: unknown, write: unknown): number | null {
  const i = Number(inTokens), r = Number(read), w = Number(write);
  const total = i + r + w;
  return total > 0 ? r / total : null;
}

export type ModelBreakdownRow = Record<string, any> & { cache_hit_rate: number | null };

/** What kind of work the money went on: conversation, memory extraction, embeddings. */
export async function spendByKind(r: Range): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT kind, count(*)::int AS calls, sum(cost_micros)::bigint AS cost_micros,
            sum(in_tokens + out_tokens)::bigint AS tokens
       FROM usage_events
      WHERE NOT pending AND created_at >= $1::date AND created_at < $2::date + 1
      GROUP BY kind ORDER BY cost_micros DESC`,
    [r.from, r.to],
  );
}

export async function errorBreakdown(r: Range): Promise<Record<string, unknown>[]> {
  return q(
    `SELECT provider, model_id,
            left(COALESCE(error, 'unknown'), 80) AS error,
            count(*)::int AS n,
            max(created_at) AS last_seen
       FROM usage_events
      WHERE NOT pending AND NOT ok
        AND created_at >= $1::date AND created_at < $2::date + 1
      GROUP BY provider, model_id, left(COALESCE(error, 'unknown'), 80)
      ORDER BY n DESC LIMIT 40`,
    [r.from, r.to],
  );
}

/**
 * Whether the memory is working, in numbers.
 *
 * The ratio that matters is superseded to live: a healthy extractor revises facts
 * occasionally, one that produces near-duplicates revises constantly. `hit_rate` says how
 * often a recall found anything at all — a memory that never matches is just an expense.
 */
export async function memoryStats(): Promise<Record<string, unknown>> {
  const [facts, users, recall, cost] = await Promise.all([
    one(`SELECT count(*)::int AS total,
                count(*) FILTER (WHERE superseded_by IS NULL AND (valid_to IS NULL OR valid_to > now()))::int AS live,
                count(*) FILTER (WHERE superseded_by IS NOT NULL)::int AS superseded,
                count(*) FILTER (WHERE valid_to IS NOT NULL AND valid_to <= now())::int AS expired,
                count(*) FILTER (WHERE pinned)::int AS pinned,
                count(*) FILTER (WHERE embedding IS NULL)::int AS without_embedding,
                avg(confidence)::float AS avg_confidence
           FROM memory_facts`),
    one(`SELECT count(DISTINCT user_id)::int AS with_memory,
                (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY n)
                   FROM (SELECT count(*) AS n FROM memory_facts GROUP BY user_id) x) AS median_per_user
           FROM memory_facts`),
    one(`SELECT count(*)::int AS retrievals,
                (SELECT count(*)::int FROM memory_facts WHERE use_count > 0) AS ever_used,
                (SELECT count(*)::int FROM memory_facts WHERE useful_count > 0) AS ever_useful
           FROM memory_retrievals`),
    one(`SELECT COALESCE(sum(cost_micros), 0)::bigint AS month_micros,
                count(*)::int AS calls
           FROM usage_events
          WHERE kind IN ('extract','embed') AND NOT pending
            AND created_at >= date_trunc('month', now())`),
  ]);

  const byKind = await q(
    `SELECT kind, count(*)::int AS n FROM memory_facts
      WHERE superseded_by IS NULL AND (valid_to IS NULL OR valid_to > now())
      GROUP BY kind ORDER BY n DESC`,
  );

  return { facts, users, recall, cost, by_kind: byKind };
}

/** Size on disk, table by table — the "how much data is there" question, answered honestly. */
export async function storageStats(): Promise<Record<string, unknown>> {
  const [db, tables, sessions] = await Promise.all([
    one(`SELECT pg_database_size(current_database())::bigint AS bytes`),
    q(`SELECT c.relname AS table,
              pg_total_relation_size(c.oid)::bigint AS bytes,
              COALESCE(s.n_live_tup, 0)::bigint AS rows
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
        WHERE n.nspname = 'public' AND c.relkind = 'r'
        ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 20`),
    one(`SELECT count(*)::int AS total,
                count(*) FILTER (WHERE ended_at IS NULL)::int AS open
           FROM sessions`),
  ]);
  return { db, tables, sessions };
}
