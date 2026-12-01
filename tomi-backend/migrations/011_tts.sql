-- Speech synthesis, billed per character.
--
-- Voice worked only on localhost, because the browser called the provider directly with a
-- key the browser had to hold. The gate that prevented that in production was written
-- correctly, which is precisely why the feature simply did not exist for any real user.
--
-- Moving it to the server needs a price, and a price needs a unit: TTS is sold per
-- character, not per token. The `unit` column added with embeddings already says so; this
-- adds the row.
--
-- The number below is a placeholder marked unverified on purpose. Pricing pages change,
-- and a made-up figure here would quietly misreport every voice reply in the admin panel —
-- the same reason every other provider's cache ratio was left at 1.0x rather than guessed
-- at. Check it before enabling voice for anyone but yourself.

INSERT INTO models
  (provider, model_id, label, kind, unit,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openai', 'gpt-4o-mini-tts', 'OpenAI gpt-4o-mini-tts', 'tts', 'mchar',
   600000, 0, 600000, 600000, 1, false, true, NULL,
   'UNVERIFIED — check openai.com/api/pricing before enabling voice', 1.0);

COMMENT ON COLUMN models.unit IS
  'What price_in_micros_per_mtok is per: mtok = 1M tokens, minute = 1 minute of audio, mchar = 1M characters.';
