-- A day of the service, pre-aggregated.
--
-- Every dashboard question ("how many people last month", "what did we spend by day") is
-- otherwise a scan of usage_events and app_events, on every page load, forever — and
-- usage_events is deliberately never pruned, because it is the audit trail behind the
-- credit ledger. The panel would get slower every week without anything appearing to
-- change.
--
-- Yesterday and earlier are immutable, so they are computed once. Today and the two days
-- behind it are recomputed hourly, which covers late-arriving rows and clock skew without
-- rewriting history.

CREATE TABLE metrics_daily (
  day                DATE PRIMARY KEY,
  users_active       INT NOT NULL DEFAULT 0,   -- distinct users who made a call
  users_seen         INT NOT NULL DEFAULT 0,   -- distinct users who merely opened the app
  users_new          INT NOT NULL DEFAULT 0,
  anon_visitors      INT NOT NULL DEFAULT 0,   -- distinct daily hashes, signed in or not
  sessions           INT NOT NULL DEFAULT 0,
  messages           INT NOT NULL DEFAULT 0,
  ai_calls           INT NOT NULL DEFAULT 0,
  ai_failures        INT NOT NULL DEFAULT 0,
  tokens_in          BIGINT NOT NULL DEFAULT 0,
  tokens_out         BIGINT NOT NULL DEFAULT 0,
  tokens_cache_read  BIGINT NOT NULL DEFAULT 0,
  tokens_cache_write BIGINT NOT NULL DEFAULT 0,
  cost_micros        BIGINT NOT NULL DEFAULT 0,
  facts_added        INT NOT NULL DEFAULT 0,
  countries          JSONB,                     -- {"RU": 12, "DE": 3}
  computed_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
