-- Reasoning is off for every chat row: a companion reply is two sentences of JSON, and
-- thinking tokens are paid output that the user waits through before the first word.
--
-- Most rows turn it off with the dialect's default (see reasoningFloor in ai/providers.ts):
-- Anthropic `thinking: disabled`, OpenAI `reasoning_effort: none`, Gemini 2.x
-- `thinkingBudget: 0`, OpenRouter `reasoning.effort: none`. Some models cannot go that low
-- (Claude Opus 5.5 rejects `disabled`, Gemini 2.5 Pro has a 128-token floor, Gemini 3 Pro
-- stops at `low`), so the lowest value a row accepts lives on the row:
--   NULL      the dialect's default
--   omit      send no reasoning parameter at all
--   <number>  Gemini thinkingBudget
--   <word>    Anthropic output_config.effort ('between_tools' for Sonnet 5.5),
--             OpenAI/OpenRouter effort, Gemini thinkingLevel
ALTER TABLE models ADD COLUMN reasoning_floor TEXT
  CHECK (reasoning_floor IS NULL OR reasoning_floor ~ '^[a-z0-9_]{1,32}$');

COMMENT ON COLUMN models.reasoning_floor IS
  'Lowest reasoning setting this model accepts, in its dialect. NULL = the dialect default (off). See 025.';

-- Claude Sonnet 5 and Opus 4.8 reject temperature/top_p/top_k with a 400; 'reasoning' is the
-- row flag that keeps sampling parameters out of the request (providers.ts, anthropicBody).
UPDATE models SET param_style = 'reasoning'
 WHERE provider = 'anthropic' AND model_id IN ('claude-sonnet-5', 'claude-opus-4-8');
