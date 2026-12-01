-- Cache tokens are not input tokens, and pricing them as if they were is wrong in both
-- directions at once.
--
-- Providers bill a cached prefix at a fraction of the input price on a read, and at a
-- premium on the write that creates it. Anthropic's published ratios are 0.1x for a read
-- and 1.25x for a 5-minute write. Folding both into `in_tokens` at 1.0x — which is what
-- ai/providers.ts did — overcharges a read tenfold and undercharges a write by a fifth.
--
-- This was harmless until now only because nothing ever sent `cache_control`, so both
-- counters were always zero and `in_tokens` equalled the provider's `input_tokens`.
-- Historical rows therefore need no backfill. Server-side memory injection makes a long,
-- stable prompt prefix worth caching, which is the moment the bug would have started
-- costing real money.
--
-- Prices stay in the database for the same reason the others do: they change, and a
-- hardcoded price turns every cost report into a quiet lie.

ALTER TABLE models
  ADD COLUMN price_cache_read_micros_per_mtok  BIGINT,  -- micro-USD per 1M tokens read from cache
  ADD COLUMN price_cache_write_micros_per_mtok BIGINT;  -- micro-USD per 1M tokens written to cache

-- Anthropic publishes these ratios: a cache read is 0.1x the input price, and a 5-minute
-- cache write is 1.25x. Verified against the pricing page on 2026-07-12, same source as
-- the base prices in 002.
UPDATE models SET
  price_cache_read_micros_per_mtok  = ROUND(price_in_micros_per_mtok * 0.10),
  price_cache_write_micros_per_mtok = ROUND(price_in_micros_per_mtok * 1.25)
WHERE provider = 'anthropic';

-- Every other provider gets 1.0x — deliberately, not lazily.
--
-- Their discounts are real but unverified here, and guessing one is how a cost report
-- becomes a quiet lie. 1.0x reproduces exactly what the code did before this migration
-- (cached tokens billed as ordinary input), so nothing changes until a human checks the
-- number and edits the row in the admin panel. Erring toward the current behaviour beats
-- erring toward a plausible-looking guess.
--
-- This is not hypothetical for OpenAI: its prompt caching is automatic above ~1024 tokens,
-- so `prompt_tokens_details.cached_tokens` arrives on real traffic today and this row
-- decides what it costs.
UPDATE models SET
  price_cache_read_micros_per_mtok  = price_in_micros_per_mtok,
  price_cache_write_micros_per_mtok = price_in_micros_per_mtok
WHERE provider <> 'anthropic';

ALTER TABLE models
  ALTER COLUMN price_cache_read_micros_per_mtok  SET NOT NULL,
  ALTER COLUMN price_cache_write_micros_per_mtok SET NOT NULL;

-- The audit trail has to show the split too, or the admin panel reports a number nobody
-- can reconcile against the provider's invoice.
ALTER TABLE usage_events
  ADD COLUMN cache_read_tokens  INT NOT NULL DEFAULT 0,
  ADD COLUMN cache_write_tokens INT NOT NULL DEFAULT 0;
