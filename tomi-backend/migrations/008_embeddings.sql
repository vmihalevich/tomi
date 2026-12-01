-- Models stop being "a chat model" and start carrying what they are and what they cost per
-- their own unit.
--
-- Embeddings bill per input token and produce no output. Speech-to-text bills per minute of
-- audio, text-to-speech per character. The table knew only about input and output tokens,
-- so any of those would have had to be priced by pretending it was a chat model — which is
-- how a cost report becomes fiction. `unit` says what a "token" means for this row.

ALTER TABLE models
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'chat'
    CHECK (kind IN ('chat','embedding','stt','tts')),
  ADD COLUMN unit TEXT NOT NULL DEFAULT 'mtok'
    CHECK (unit IN ('mtok','minute','mchar'));

-- Only one default per kind, not one overall: a default chat model and a default embedding
-- model have to coexist.
DROP INDEX models_one_default;
CREATE UNIQUE INDEX models_one_default_per_kind ON models (kind, is_default) WHERE is_default;

-- text-embedding-3-small: 1536 dimensions, which is exactly the width already in the schema,
-- so nothing has to migrate. $0.02 per 1M tokens (batch $0.01) as published on 2026-07-29;
-- text-embedding-3-large is $0.13 at 3072 dimensions and buys accuracy this app has no use
-- for. There is nothing newer — the text-embedding-3 family is still current.
--
-- price_checked_at is set because this number was verified against several trackers on that
-- date; re-check it in the admin panel before it matters financially. Output price is zero
-- because embeddings return vectors, not tokens.
INSERT INTO models
  (provider, model_id, label, kind, unit,
   price_in_micros_per_mtok, price_out_micros_per_mtok,
   price_cache_read_micros_per_mtok, price_cache_write_micros_per_mtok,
   max_output_tokens, enabled, is_default, price_checked_at, price_source, chars_per_token)
VALUES
  ('openai', 'text-embedding-3-small', 'OpenAI text-embedding-3-small', 'embedding', 'mtok',
   20000, 0, 20000, 20000, 1, true, true, '2026-07-29', 'openai.com pricing, cross-checked', 2.0);

-- Embedding the same text twice costs the same as embedding it once and returns the same
-- vector. Facts get re-embedded on edit, and dedup embeds every candidate — the repeats are
-- not hypothetical. Keyed by hash, so the cache never stores the text itself.
CREATE TABLE embedding_cache (
  hash       BYTEA PRIMARY KEY,
  model_id   TEXT NOT NULL,
  embedding  vector(1536) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX embedding_cache_age ON embedding_cache (created_at);
