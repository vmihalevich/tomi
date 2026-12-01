-- GPT-5.6 Luna becomes the model that answers — and the models table learns that not every
-- OpenAI-shaped endpoint accepts the same parameters.
--
-- ---------- why the model ----------
-- The cheap end of the market moved. Luna is $0.20 in / $1.20 out per MTok against Haiku
-- 4.5's $1 / $5 — five times cheaper on input, four on output — and a cached read is $0.02,
-- a tenth of its own input price rather than the full price OpenAI rows have carried here
-- since migration 004. A companion turn is a long assembled prompt and a short reply, so
-- input dominates: this is close to a fivefold cut in the cost of every conversation.
--
-- Prices read from developers.openai.com/api/docs/models/gpt-5.6-luna on 2026-09-09, which
-- is what `price_checked_at` records; the admin panel starts flagging the row a month later.
--
-- One thing this table cannot express: above the long-context threshold Luna bills $0.40 /
-- $1.80 instead. That cannot be reached from here — MAX_TOTAL_INPUT_CHARS is 24000
-- characters, some twelve thousand tokens — so the row carries the standard rate. Raise
-- that ceiling past a hundred thousand tokens and this row starts undercharging.
--
-- ---------- why a new column ----------
-- Luna is a reasoning model, and reasoning models on the chat-completions route refuse the
-- three parameters `callOpenAiCompatible` has always sent: `max_tokens` is rejected outright
-- in favour of `max_completion_tokens`, and `temperature` and `top_p` are not accepted at
-- all. Making this the default without saying so somewhere would answer every user with
-- "the model is unavailable right now" the moment it shipped.
--
-- The dialect is a property of the row, not of the provider: `openai` still serves
-- classic models, and the same reasoning model reached through `openrouter` would need the
-- same treatment. So it lives next to `base_url`, `min_billed_units` and `voices` — the
-- other columns that exist because one provider's API is not another's.
--
-- Default 'classic' on purpose. It is what every existing row does today, and a row added
-- later by someone who has never heard of this column keeps working against every model
-- that predates the reasoning families. A new reasoning model has to say so — the failure
-- direction is one broken model rather than every one of them.

ALTER TABLE models
  ADD COLUMN param_style TEXT NOT NULL DEFAULT 'classic'
    CHECK (param_style IN ('classic', 'reasoning'));

COMMENT ON COLUMN models.param_style IS
  'Which parameter dialect the chat endpoint speaks. classic = max_tokens + temperature/top_p. reasoning = max_completion_tokens, reasoning_effort, no sampling parameters (GPT-5 family and later).';

-- ---------- the row ----------
-- Inserted switched on but NOT as the default: the unique index models_one_default_per_kind
-- allows exactly one default chat row, and Haiku still holds it two statements below.
INSERT INTO models
  (provider, model_id, label, kind, unit, param_style,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openai', 'gpt-5.6-luna', 'GPT-5.6 Luna', 'chat', 'mtok', 'reasoning',
    200000, 1200000,
   -- The cache read is a verified 10%, not the 1.0x every other OpenAI row carries. That
   -- 1.0x was never a discount policy, it was an unverified number left alone deliberately
   -- (see 004); this one is published on the model's own page and was read there today.
   -- It matters more here than anywhere else: OpenAI caches automatically above ~1024
   -- tokens, the assembled system prompt clears that on the first turn, and this row is now
   -- the default — so cached reads are about to become the largest single line of spend.
    20000,
   -- No write premium exists on this API: a cache miss is an ordinary input token, and
   -- callOpenAiCompatible always reports cacheWriteTokens as 0. Equal to the input price so
   -- that a future provider which does charge one cannot be priced at zero by accident.
    200000,
   -- Same 400-token reply cap as every other chat row. Safe despite Luna being a reasoning
   -- model only because the request sends reasoning_effort 'none' — see providers.ts. Were
   -- reasoning switched on, the thinking tokens would be counted inside this ceiling and a
   -- 400-token budget would return an empty reply having spent all of it.
   400, true, false, '2026-09-09',
   'developers.openai.com/api/docs/models/gpt-5.6-luna', 2.0);

-- ---------- make it the one that answers ----------
-- Two statements, in this order: the partial unique index is not deferrable, so the old
-- default has to be cleared before the new one is set even inside a transaction.
UPDATE models SET is_default = false WHERE is_default AND kind = 'chat';
UPDATE models SET is_default = true  WHERE kind = 'chat' AND model_id = 'gpt-5.6-luna';

-- ---------- what it replaces ----------
-- GPT-4o mini is switched off rather than deleted. `usage_events.model_pk` references it
-- with ON DELETE SET NULL, so a DELETE would quietly detach every historical row that was
-- charged to it and make past spend unattributable — and the audit trail is the one thing in
-- this schema that is never rewritten. Disabled is enough: modelForUser and modelsForUser
-- both filter on `enabled`, so it leaves the picker and stops being a fallback immediately,
-- and re-enabling it is one toggle in the admin panel.
--
-- Its price was never verified (UNVERIFIED in the 002 seed, price_checked_at NULL) and is
-- now historical, so it is left exactly as it is. Nothing new will be charged against it.
UPDATE models SET enabled = false WHERE kind = 'chat' AND model_id = 'gpt-4o-mini';
