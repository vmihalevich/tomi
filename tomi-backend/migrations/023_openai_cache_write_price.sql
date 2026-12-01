-- GPT-5.6 Luna bills cache writes at 1.25x input: $0.25/MTok against $0.20 in (read $0.02 is
-- right). Writes are counted from cache_write_tokens, so at the input price they undercharge.
UPDATE models
   SET price_cache_write_micros_per_mtok = 250000,
       price_checked_at = now(),
       price_source = 'https://developers.openai.com/api/docs/pricing'
 WHERE provider = 'openai' AND model_id = 'gpt-5.6-luna';
