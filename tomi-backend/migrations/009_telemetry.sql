-- Enough telemetry to answer "who uses this, how often, from where" — and not one field
-- more.
--
-- The backend could already tell you what every AI call cost. It could not tell you how
-- many people opened the app, how long they stayed, whether they came back, or what country
-- they were in, because none of that was ever written down: `last_seen_at` moved only on
-- login (with a 30-day token, that is roughly never), sessions had no end, and the only
-- place an IP address appeared was the auth-attempt table, unlinked to any user and deleted
-- after a week.
--
-- Two decisions shape this table, both deliberate:
--
--   * A country code, never an address. A country cannot identify anyone; an IP address is
--     personal data under the GDPR, has to be protected, has to have a retention period,
--     and has to be handed over on request. "Which countries use this" needs the first and
--     not the second.
--   * A daily-salted hash for anonymous visitors, not a cookie or a stable id. The salt
--     rotates every day and is never stored, so the hash counts distinct people *within a
--     day* and cannot link yesterday to today. This is the pattern privacy-first analytics
--     settled on, and it is deliberately unable to build a profile.

CREATE TABLE app_events (
  id            BIGSERIAL PRIMARY KEY,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id       INT REFERENCES users(id) ON DELETE SET NULL,  -- NULL for anonymous visits
  anon_day      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('open','heartbeat','message','error','install','voice')),
  country       CHAR(2),
  platform      TEXT,          -- ios | android | desktop, derived; never the full user agent
  app_version   TEXT,
  referrer_host TEXT,          -- host only: a full URL is a browsing history
  session_id    BIGINT REFERENCES sessions(id) ON DELETE SET NULL,
  meta          JSONB
);

CREATE INDEX app_events_time ON app_events (created_at DESC);
CREATE INDEX app_events_user_time ON app_events (user_id, created_at DESC);
CREATE INDEX app_events_kind_time ON app_events (kind, created_at DESC);
CREATE INDEX app_events_anon_day ON app_events (anon_day, created_at DESC);

ALTER TABLE users
  ADD COLUMN country CHAR(2),
  ADD COLUMN last_platform TEXT;

-- Spend could not be tied to a request in the log, or to the conversation it belonged to.
-- Both are one column each, and both are the difference between "someone spent $4 today"
-- and being able to see what they were doing.
ALTER TABLE usage_events
  ADD COLUMN request_id TEXT,
  ADD COLUMN session_id BIGINT REFERENCES sessions(id) ON DELETE SET NULL;

CREATE INDEX usage_events_session ON usage_events (session_id) WHERE session_id IS NOT NULL;
