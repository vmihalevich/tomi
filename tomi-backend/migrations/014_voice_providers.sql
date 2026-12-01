-- Voice stops being "OpenAI, hardcoded" and becomes a row in this table.
--
-- The transcription and speech endpoints called api.openai.com from inside the route
-- handler, so switching provider meant editing TypeScript, and running the models on our
-- own hardware was not expressible at all. Both are ordinary operational decisions and
-- belong in the same place every other price and model already lives.
--
-- `base_url` is what makes that work: almost every speech API speaks OpenAI's shape
-- (/audio/transcriptions, /audio/speech), so pointing a row at a different host is the
-- whole integration. NULL means api.openai.com, which is what the existing rows want.
-- ElevenLabs is the one exception worth carrying anyway — see its rows below.
--
-- `min_billed_units` exists because Groq bills a 10-second minimum per request regardless
-- of clip length. Our own endpointer produces plenty of clips shorter than that — a
-- two-second "yes, do it" is a normal utterance — so a ledger that ignored the minimum
-- would quietly understate every voice session. It is a property of the price, not of the
-- provider's code, so it sits next to the price.
--
-- `voices` exists because every provider names its voices differently — "nova" at OpenAI,
-- "Eve" at xAI, a 20-character id at ElevenLabs — and the client cannot know which row the
-- admin has enabled today. The route honours the client's preference only when the row
-- lists it; anything else falls back to the first name on the list instead of becoming a
-- 502 from the provider. NULL keeps the old behaviour: pass the client's choice through.

ALTER TABLE models
  ADD COLUMN base_url TEXT,
  ADD COLUMN min_billed_units INT NOT NULL DEFAULT 0,
  ADD COLUMN voices TEXT;

-- Per-second billing joins the unit list: audio APIs sell time, and expressing $0.04/hour
-- as a token price would be arithmetic fiction of exactly the kind `unit` exists to prevent.
ALTER TABLE models DROP CONSTRAINT models_unit_check;
ALTER TABLE models ADD CONSTRAINT models_unit_check
  CHECK (unit IN ('mtok','minute','mchar','second'));

COMMENT ON COLUMN models.unit IS
  'What price_in_micros_per_mtok is per: mtok = 1M tokens, minute = 1 minute of audio, '
  'mchar = 1M characters, second = 1M seconds of audio.';
COMMENT ON COLUMN models.base_url IS
  'OpenAI-compatible API root, e.g. https://api.groq.com/openai/v1. NULL = api.openai.com.';
COMMENT ON COLUMN models.min_billed_units IS
  'Provider-imposed floor per request, in this row''s unit. Groq bills 10s minimum; 0 = none.';
COMMENT ON COLUMN models.voices IS
  'Comma-separated voice names this row accepts; the first is the default. '
  'NULL = pass the client''s choice through.';

-- The voices OpenAI's speech endpoint actually accepts, old hardcoded default first.
-- Before this list existed the route trusted the client's string outright.
UPDATE models SET voices = 'nova,alloy,ash,coral,echo,fable,onyx,sage,shimmer'
 WHERE provider = 'openai' AND kind = 'tts';

-- Groq's Whisper large-v3-turbo: $0.04 per hour of audio, verified 2026-07-29 against
-- groq.com/pricing. That is $0.04/3600s = 11.11 micro-dollars per second, i.e. 11_111_111
-- micro-dollars per 1M seconds — roughly nine times cheaper than OpenAI's whisper-1
-- ($0.36/hr) and five times cheaper than gpt-4o-mini-transcribe (≈$0.18/hr).
--
-- Disabled, like every row that spends money: which provider hears the user is an owner's
-- decision in the admin panel, not a migration's. Switching to it is two toggles — enable
-- this row, make it the default for its kind.
INSERT INTO models
  (provider, model_id, label, kind, unit, base_url, min_billed_units,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('groq', 'whisper-large-v3-turbo', 'Groq Whisper large-v3-turbo', 'stt', 'second',
   'https://api.groq.com/openai/v1', 10,
   11111111, 0, 11111111, 11111111, 1, false, false,
   '2026-07-29', 'groq.com/pricing — $0.04 per hour of audio, 10s minimum per request', 1.0);

-- Speech through OpenRouter: one account, several ears, and the only route around a
-- regional lockout.
--
-- OpenRouter's /api/v1/audio/transcriptions and /api/v1/audio/speech are OpenAI-shaped and
-- run on the same key as chat. The "openai/" in the Whisper slug is authorship, not the
-- seller: whisper-large-v3-turbo is an open-weights model OpenAI released but never sold
-- through its own API, which is how renting it here costs $0.04/hour while OpenAI's own
-- whisper-1 costs $0.36. Grok's ear is xAI's closed model at 2.5x that; Google's Chirp 3
-- is 24x — it is here because it is the only reachable Google speech from a region where
-- Gemini refuses to issue a key, not because it is a bargain. All verified 2026-07-29
-- against openrouter.ai; every row ships disabled, and trying one out is two admin toggles.
--
-- Deliberately NOT here: OpenAI's TTS (OpenRouter carries no OpenAI voice at all — an
-- earlier draft of this migration assumed it did) and Google's gemini-3.1-flash-tts-preview
-- (priced per token, and /audio/speech answers with bare audio, so there is no usage
-- object to bill from).
--
-- min_billed_units stays 0 because OpenRouter publishes no per-request floor. If a bill
-- ever comes in above what usage_events adds up to, that is the number to check first: an
-- upstream provider's own minimum would be invisible from this side.
INSERT INTO models
  (provider, model_id, label, kind, unit, base_url, min_billed_units,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openrouter', 'openai/whisper-large-v3-turbo', 'OpenRouter Whisper large-v3-turbo', 'stt', 'second',
   'https://openrouter.ai/api/v1', 0,
   11111111, 0, 11111111, 11111111, 1, false, false,
   '2026-07-29', 'openrouter.ai/openai/whisper-large-v3-turbo — $0.04 per hour of audio', 1.0),
  ('openrouter', 'x-ai/grok-stt-1.0', 'OpenRouter Grok STT', 'stt', 'second',
   'https://openrouter.ai/api/v1', 0,
   27777778, 0, 27777778, 27777778, 1, false, false,
   '2026-07-29', 'openrouter.ai/x-ai/grok-stt-1.0 — $0.10 per hour of audio', 1.0),
  ('openrouter', 'google/chirp-3', 'OpenRouter Google Chirp 3', 'stt', 'second',
   'https://openrouter.ai/api/v1', 0,
   266666667, 0, 266666667, 266666667, 1, false, false,
   '2026-07-29', 'openrouter.ai/google/chirp-3 — $0.016 per minute of audio', 1.0);

INSERT INTO models
  (provider, model_id, label, kind, unit, base_url, min_billed_units, voices,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openrouter', 'x-ai/grok-voice-tts-1.0', 'OpenRouter Grok Voice', 'tts', 'mchar',
   'https://openrouter.ai/api/v1', 0, 'Eve,Ara,Rex,Sal,Leo',
   15000000, 0, 15000000, 15000000, 1, false, false,
   '2026-07-29', 'openrouter.ai/x-ai/grok-voice-tts-1.0 — $15 per 1M characters', 1.0);

-- ElevenLabs: the voice worth a second API dialect.
--
-- Its synthesis is the best on the market and its API is nobody's clone: the key travels
-- in `xi-api-key`, the voice id in the URL path, the model in the body — so routes/voice.ts
-- speaks to it in a dedicated branch instead of through the OpenAI shape above. Two models,
-- both per character: multilingual v2 is the proven quality voice, flash v2.5 is half the
-- credits and a fraction of the latency.
--
-- The prices are honest but soft: ElevenLabs sells credits by subscription, so a character
-- costs whatever the plan makes it. These rows assume Creator ($22 for 100k credits →
-- $0.22 per 1k; multilingual burns 1 credit per character, flash 0.5). On a bigger plan
-- the same characters get cheaper — recheck against the actual subscription before
-- enabling, or the ledger will charge users more than the real invoice.
--
-- The seeded voices are premade ids every account has: Rachel first (the default), Adam
-- second. Cloned voices are per-account — append their ids to `voices` when they exist.
INSERT INTO models
  (provider, model_id, label, kind, unit, base_url, min_billed_units, voices,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('elevenlabs', 'eleven_multilingual_v2', 'ElevenLabs Multilingual v2', 'tts', 'mchar',
   'https://api.elevenlabs.io/v1', 0, '21m00Tcm4TlvDq8ikWAM,pNInz6obpgDQGcFmaJgB',
   220000000, 0, 220000000, 220000000, 1, false, false,
   '2026-07-29', 'elevenlabs.io — 1 credit/char, Creator-plan $0.22 per 1k credits; recheck against the actual plan', 1.0),
  ('elevenlabs', 'eleven_flash_v2_5', 'ElevenLabs Flash v2.5', 'tts', 'mchar',
   'https://api.elevenlabs.io/v1', 0, '21m00Tcm4TlvDq8ikWAM,pNInz6obpgDQGcFmaJgB',
   110000000, 0, 110000000, 110000000, 1, false, false,
   '2026-07-29', 'elevenlabs.io — 0.5 credits/char, Creator-plan $0.22 per 1k credits; recheck against the actual plan', 1.0);

-- The same table can point at our own containers instead of anyone's API. Kept here as a
-- pair of disabled rows rather than a README paragraph, because the alternative is
-- discovering at 2am that the schema cannot express it.
--
-- Neither row costs money — the resource they spend is CPU, and the rate limiter already
-- guards that. Both need an OpenAI-compatible service behind the URL (speaches for
-- transcription, any /v1/audio/speech wrapper for Piper); nothing in the stack runs one
-- today, which is why they ship disabled and pointed at names that do not resolve yet.
INSERT INTO models
  (provider, model_id, label, kind, unit, base_url, min_billed_units,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('local', 'Systran/faster-whisper-small', 'Self-hosted faster-whisper small', 'stt', 'second',
   'http://tomi-stt:8000/v1', 0,
   0, 0, 0, 0, 1, false, false,
   NULL, 'self-hosted — costs CPU, not money', 1.0),
  ('local', 'piper', 'Self-hosted Piper', 'tts', 'mchar',
   'http://tomi-tts:5000/v1', 0,
   0, 0, 0, 0, 1, false, false,
   NULL, 'self-hosted — costs CPU, not money', 1.0);
