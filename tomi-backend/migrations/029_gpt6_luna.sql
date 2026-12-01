-- GPT-6 Luna replaces GPT-5.6 Luna as the model that answers, the same way 018 put 5.6 in.
-- Prices read from developers.openai.com/api/docs/pricing on 2026-11-06: $0.10 in, $0.50 out,
-- $0.01 cached read per MTok — half of 5.6 Luna in, well under half out. The cache write is
-- the 30-minute tier, 1.25x input; OpenAI caches automatically, so the 12-hour tier is never
-- bought. Above 272K input tokens the request is billed at 2x; the 400-token reply cap and
-- the prompt ceilings keep every call far below that.
INSERT INTO models
  (provider, model_id, label, kind, unit, param_style,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openai', 'gpt-6-luna', 'GPT-6 Luna', 'chat', 'mtok', 'reasoning',
    100000, 500000,
    10000, 125000,
   400, true, false, '2026-11-06',
   'https://developers.openai.com/api/docs/pricing', 2.0)
ON CONFLICT DO NOTHING;

-- The partial unique index is not deferrable: clear the old default before setting the new.
UPDATE models SET is_default = false WHERE is_default AND kind = 'chat';
UPDATE models SET is_default = true  WHERE kind = 'chat' AND model_id = 'gpt-6-luna';

-- Switched off, not deleted: usage_events reference it and past spend must stay attributable.
-- Anyone who picked it by hand falls back to the default.
UPDATE models SET enabled = false WHERE kind = 'chat' AND model_id = 'gpt-5.6-luna';
