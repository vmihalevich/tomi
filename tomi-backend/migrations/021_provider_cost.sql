-- What the provider itself reported for a call, in micro-dollars. NULL = it reported nothing.
-- Audit only: charging uses the models price table, this column is compared against it.
ALTER TABLE usage_events ADD COLUMN provider_cost_micros BIGINT CHECK (provider_cost_micros >= 0);
