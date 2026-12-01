-- Money is stored as micro-dollars (integer millionths of a USD) everywhere.
-- Floats are not allowed anywhere near a balance: 0.1 + 0.2 != 0.3 and a balance
-- that drifts is worse than no balance at all.

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------- models & prices ----------
-- Prices live in the database, not in code. They change, and a hardcoded price
-- turns every cost report into a quiet lie. Editable from the admin panel.
CREATE TABLE models (
  id            SERIAL PRIMARY KEY,
  provider      TEXT NOT NULL,          -- openai | anthropic | google | xai | deepseek | openrouter
  model_id      TEXT NOT NULL,          -- exact id sent to the provider
  label         TEXT NOT NULL,
  price_in_micros_per_mtok  BIGINT NOT NULL, -- micro-USD per 1M input tokens
  price_out_micros_per_mtok BIGINT NOT NULL, -- micro-USD per 1M output tokens
  max_output_tokens INT NOT NULL DEFAULT 400,
  enabled       BOOLEAN NOT NULL DEFAULT true,
  is_default    BOOLEAN NOT NULL DEFAULT false,
  price_checked_at TIMESTAMPTZ,         -- when a human last verified this against the provider
  price_source  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, model_id)
);
-- exactly one default, enforced by the database rather than by hope
CREATE UNIQUE INDEX models_one_default ON models (is_default) WHERE is_default;

-- ---------- users ----------
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  pass          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  -- remaining balance; a request is refused at <= 0
  credits_micros BIGINT NOT NULL DEFAULT 0,
  credits_refilled_at TIMESTAMPTZ,
  memory_mode   TEXT NOT NULL DEFAULT 'summary' CHECK (memory_mode IN ('full','summary','important','off')),
  disabled      BOOLEAN NOT NULL DEFAULT false,
  -- bumped on password change / forced logout; tokens carrying an older value are rejected
  token_version INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ
);

-- ---------- usage ----------
-- One row per provider call. This is the audit trail: never updated, only inserted.
CREATE TABLE usage_events (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_pk      INT REFERENCES models(id) ON DELETE SET NULL,
  provider      TEXT NOT NULL,
  model_id      TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'chat', -- chat | summary
  in_tokens     INT NOT NULL DEFAULT 0,
  out_tokens    INT NOT NULL DEFAULT 0,
  -- what it cost us, computed from the price row in force at the time
  cost_micros   BIGINT NOT NULL DEFAULT 0,
  -- true when the provider didn't report usage and we had to estimate
  estimated     BOOLEAN NOT NULL DEFAULT false,
  ok            BOOLEAN NOT NULL DEFAULT true,
  error         TEXT,
  latency_ms    INT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX usage_user_time ON usage_events (user_id, created_at DESC);
CREATE INDEX usage_time ON usage_events (created_at DESC);

-- ---------- credit ledger ----------
-- Every change to a balance is a row here. The balance on `users` is a cache of
-- this ledger's sum; if they ever disagree, the ledger is right.
CREATE TABLE credit_events (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta_micros  BIGINT NOT NULL,
  reason        TEXT NOT NULL, -- signup | refill | usage | admin_grant | admin_deduct
  usage_id      BIGINT REFERENCES usage_events(id) ON DELETE SET NULL,
  actor_id      INT REFERENCES users(id) ON DELETE SET NULL, -- the admin, when a human did it
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX credit_user_time ON credit_events (user_id, created_at DESC);

-- ---------- conversations ----------
CREATE TABLE sessions (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ
);
CREATE INDEX sessions_user ON sessions (user_id, id DESC);

CREATE TABLE messages (
  id            BIGSERIAL PRIMARY KEY,
  session_id    BIGINT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_session ON messages (session_id, id);

CREATE TABLE summaries (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id    BIGINT REFERENCES sessions(id) ON DELETE SET NULL,
  content       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX summaries_user ON summaries (user_id, id DESC);

CREATE TABLE memory_notes (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT NOT NULL,
  -- reserved for semantic search; pgvector is installed, embeddings come later
  embedding     vector(1536),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX memory_user ON memory_notes (user_id, id);
