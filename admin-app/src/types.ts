/**
 * Shapes returned by /api/admin, copied from the backend's own SQL.
 *
 * Every BIGINT (money, tokens) arrives as a JS number: the pool installs an INT8 parser,
 * and micro-dollars stay far below 2^53. They are still read through Number() at the call
 * site, because a driver change is not something a dashboard should notice.
 */

export interface StatsOverview {
  users: { total: number; active_7d: number; active_30d: number; new_7d: number; disabled: number };
  usage: {
    today_micros: number;
    today_calls: number;
    month_micros: number;
    month_in_tokens: number;
    month_out_tokens: number;
    total_micros: number;
    calls: number;
    failures: number;
    estimated: number;
  };
  latency: { p50: number | null; p95: number | null; avg: number | null };
  db: { bytes: number; messages: number; usage_rows: number };
  stale_prices: number;
  price_stale_days: number;
}

export interface OverviewCard {
  value: number;
  /** the same measure over the preceding window of equal length */
  previous: number;
}

export type OverviewKey =
  | 'active_users'
  | 'new_users'
  | 'visitors'
  | 'sessions'
  | 'messages'
  | 'ai_calls'
  | 'ai_failures'
  | 'cost_micros'
  | 'tokens'
  | 'facts';

export interface AnalyticsOverview {
  range: { from: string; to: string };
  cards: Record<OverviewKey, OverviewCard>;
}

/** One row of metrics_daily. `day` is the server's calendar day, already 'YYYY-MM-DD'. */
export interface SeriesDay {
  day: string;
  ai_calls: number;
  ai_failures: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  cost_micros: number;
  users_active: number;
  messages: number;
  sessions: number;
  anon_visitors: number;
}

export interface ActiveDay {
  day: string;
  dau: number;
  wau: number;
  mau: number;
}

export interface RetentionRow {
  cohort: string;
  size: number;
  /** periods[0] is the cohort's own period, so it is normally equal to `size` */
  periods: number[];
}

export interface FrequencyRow {
  days_active: number;
  users: number;
}

export interface SessionStats {
  buckets: { bucket: string; sessions: number }[];
  median_minutes: number | null;
  avg_messages: number | null;
}

export interface GeoResponse {
  countries: { country: string; visitors: number; users: number }[];
  platforms: { platform: string; visitors: number }[];
  referrers: { referrer_host: string; visitors: number }[];
}

export interface Funnel {
  visited: number;
  registered: number;
  spoke: number;
  returned: number;
}

export interface ModelUsage {
  provider: string;
  model_id: string;
  label: string | null;
  kind: string | null;
  calls: number;
  failures: number;
  in_tokens: number;
  out_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_micros: number;
  avg_latency_ms: number | null;
  users: number;
  cache_hit_rate: number | null;
  saved_micros: number;
  provider_reported_calls: number;
  provider_cost_micros: number;
  our_cost_reported_micros: number;
}

export interface KindSpend {
  kind: string;
  calls: number;
  cost_micros: number;
  tokens: number;
}

export interface ErrorRow {
  provider: string;
  model_id: string;
  error: string;
  n: number;
  last_seen: string;
}

export interface MemoryStats {
  facts: {
    total: number;
    live: number;
    superseded: number;
    expired: number;
    pinned: number;
    without_embedding: number;
    avg_confidence: number | null;
  } | null;
  users: { with_memory: number; median_per_user: number | null } | null;
  recall: { retrievals: number; ever_used: number; ever_useful: number } | null;
  cost: { month_micros: number; calls: number } | null;
  by_kind: { kind: string; n: number }[];
}

export interface SystemStats {
  db: { bytes: number } | null;
  tables: { table: string; bytes: number; rows: number }[];
  sessions: { total: number; open: number } | null;
  pending_reservations: { n: number; oldest: string | null } | null;
  uptime_seconds: number;
  node: string;
  memory_rss_bytes: number;
  /**
   * Configuration the backend is running *without*, in its own words.
   *
   * An array rather than a flag per setting, so a second one of these arrives without a
   * change here or a second banner below. Empty is the normal state.
   */
  warnings: string[];
}

export interface UserRow {
  id: number;
  email: string;
  role: 'user' | 'admin';
  credits_micros: number;
  disabled: boolean;
  created_at: string;
  last_seen_at: string | null;
  /** trusted account: no balance check and no rate limit */
  unlimited: boolean;
  month_micros: number;
  month_calls: number;
}

export interface UsageEvent {
  id: number;
  provider: string;
  model_id: string;
  kind: string;
  in_tokens: number;
  out_tokens: number;
  cost_micros: number;
  estimated: boolean;
  ok: boolean;
  error: string | null;
  created_at: string;
}

export interface CreditEvent {
  id: number;
  delta_micros: number;
  reason: string;
  note: string | null;
  created_at: string;
}

export interface UserDetail {
  /** the row itself plus the global limits it runs under */
  user: Omit<UserRow, 'month_micros' | 'month_calls'> & {
    rpm_limit: number;
    rpd_limit: number;
    monthly_cap_micros: number;
    memory_mode: string;
    preferred_model_pk: number | null;
    /** the brain this user picked for themselves, if any */
    preferred_model_label: string | null;
  };
  usage: UsageEvent[];
  credits: CreditEvent[];
  /** spend in the current calendar month, and when the counter rolls over */
  month: { micros: number; calls: number; resets_at: string };
}

/** GET /admin/limits — one set for every account; money in integer micro-dollars. */
export interface Limits {
  monthly_credits_micros: number;
  rpm_limit: number;
  rpd_limit: number;
}

export interface ModelRow {
  id: number;
  provider: string;
  model_id: string;
  label: string;
  kind: string;
  unit: string;
  price_in_micros_per_mtok: number;
  price_out_micros_per_mtok: number;
  price_cache_read_micros_per_mtok: number | null;
  price_cache_write_micros_per_mtok: number | null;
  max_output_tokens: number;
  chars_per_token: number | string;
  min_billed_units: number;
  /** where the row answers; null means the provider's own default address */
  base_url: string | null;
  param_style: string;
  /** lowest reasoning setting the model accepts, in its dialect; null = the dialect's "off" (025) */
  reasoning_floor: string | null;
  /** what this row's floor may hold (OpenRouter narrowed to its upstream); null = no floor */
  reasoning_vocab: ReasoningVocab | null;
  /** why the stored floor is invalid for this row, or null */
  reasoning_floor_problem: string | null;
  voices: string | null;
  enabled: boolean;
  /** chat rows: reads camera frames (migration 031) */
  vision: boolean;
  is_default: boolean;
  price_checked_at: string | null;
  price_source: string | null;
  price_stale: boolean;
}

/**
 * A provider this server knows how to talk to.
 *
 * `hasKey` is the only thing the panel ever learns about the key — the key itself stays in
 * the server process, which is the entire reason that process exists.
 */
export interface ProviderRow {
  id: string;
  label: string;
  kinds: string[];
  chatDialect: 'anthropic' | 'google' | 'openai' | null;
  needsBaseUrl: boolean;
  keyless: boolean;
  docs: string;
  hasKey: boolean;
  /** what `reasoning_floor` may hold on this provider's chat rows; null = no floor at all */
  reasoningFloors: ReasoningVocab | null;
}

/** the backend's REASONING_FLOORS entry: these words, or (Gemini) a budget budgetMin (default 0)..budgetMax */
export interface ReasoningVocab {
  words: string[];
  budgetMin?: number;
  budgetMax?: number;
}

export interface ProvidersPayload {
  providers: ProviderRow[];
  counts: { provider: string; kind: string; n: number; on: number }[];
  embeddingDims: number;
}

export interface RecentCall {
  id: number;
  user_id: number;
  email: string;
  provider: string;
  model_id: string;
  kind: string;
  in_tokens: number;
  out_tokens: number;
  cost_micros: number;
  estimated: boolean;
  ok: boolean;
  error: string | null;
  latency_ms: number | null;
  created_at: string;
}

export interface LedgerRow {
  id: number;
  user_id: number;
  email: string;
  delta_micros: number;
  reason: string;
  note: string | null;
  created_at: string;
  actor_email: string | null;
}

export interface HourCell {
  dow: number;
  hour: number;
  calls: number;
  cost_micros: number;
}
