-- Speech-to-text, billed by what the provider actually meters: tokens.
--
-- Unlike TTS there is real usage in the response — gpt-4o-mini-transcribe returns audio
-- input tokens and text output tokens — so the reservation is an estimate from the audio
-- duration and settle closes on the real figures, the same shape as chat.
--
-- Prices verified 2026-07-29 against developers.openai.com/api/docs/pricing: audio input
-- $3.00/1M tokens, text output $5.00/1M, which is the page's own "≈ $0.003 per minute" at
-- roughly a thousand audio tokens per minute. Text input tokens (a transcription prompt,
-- which this app does not send) would be $1.25/1M; billing any input at the audio rate
-- overstates by fractions of a micro-dollar and keeps the row to one input price.
--
-- max_output_tokens doubles as the reservation's output ceiling: a minute of speech
-- transcribes to 200-300 text tokens, so 500 covers the longest clip the endpoint accepts.

INSERT INTO models
  (provider, model_id, label, kind, unit,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openai', 'gpt-4o-mini-transcribe', 'OpenAI gpt-4o-mini-transcribe', 'stt', 'mtok',
   3000000, 5000000, 3000000, 3000000, 500, true, true,
   '2026-07-29', 'developers.openai.com/api/docs/pricing — audio in $3.00/1M, text out $5.00/1M, ≈$0.003/min', 1.0);

-- The TTS placeholder gets its real price. The provider sells audio output at $12/1M audio
-- tokens plus $0.60/1M text tokens — their own estimate is ≈ $0.015 per minute of speech.
-- This row bills per character, so the per-minute figure has to be converted: speech runs
-- at roughly 800-1000 characters per minute, which puts the true cost at $15-19 per 1M
-- characters. $20/1M covers the slow end and the text-input component. The old figure was
-- $0.60/1M characters — 25x under reality, which is exactly why the row shipped disabled.
--
-- It stays disabled here: verified price or not, turning spend on for every user is an
-- owner's decision, made in the admin panel, not a migration side effect.
UPDATE models
   SET price_in_micros_per_mtok = 20000000,
       price_cache_read_micros_per_mtok = 20000000,
       price_cache_write_micros_per_mtok = 20000000,
       price_checked_at = '2026-07-29',
       price_source = 'developers.openai.com/api/docs/pricing — $0.60/1M text + $12/1M audio tokens ≈ $0.015/min ≈ $20 per 1M chars at ~800-1000 chars/min'
 WHERE kind = 'tts' AND model_id = 'gpt-4o-mini-tts';
