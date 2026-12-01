-- Credits were checked before the provider call and deducted after it. Between those two
-- moments the ledger showed nothing, so N parallel requests all saw a healthy balance and
-- an empty rate-limit window, and all N went through. A user with 1 micro-dollar could
-- fire a thousand calls at once.
--
-- Fix: reserve the worst-case cost up front, in one atomic statement that refuses to go
-- below zero. The row lands in usage_events immediately as `pending`, so in-flight calls
-- are visible to the rate limiter too. When the provider answers, the reservation is
-- settled and the difference refunded.

ALTER TABLE usage_events
  ADD COLUMN pending BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN reserved_micros BIGINT NOT NULL DEFAULT 0;

-- sweeper looks for reservations abandoned by a crashed process
CREATE INDEX usage_pending ON usage_events (pending, created_at) WHERE pending;

-- the balance must never go negative again; the database is the last line of defence
ALTER TABLE users ADD CONSTRAINT users_credits_nonneg CHECK (credits_micros >= 0);

-- rate limiting on the auth endpoints, counted in the database so it survives a restart
-- and works across processes
CREATE TABLE auth_attempts (
  id         BIGSERIAL PRIMARY KEY,
  ip         TEXT NOT NULL,
  kind       TEXT NOT NULL, -- register | login
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_attempts_ip_time ON auth_attempts (ip, kind, created_at DESC);
