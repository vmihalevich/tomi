-- Chat rows that read images: a camera frame goes with the turn only to these. Families known
-- to accept image input are switched on; anything else is off until the owner checks it in the
-- admin panel (a frame sent to a text-only model is a 400 on every camera turn).
ALTER TABLE models ADD COLUMN vision BOOLEAN NOT NULL DEFAULT false;

UPDATE models SET vision = true
 WHERE kind = 'chat' AND (
   (provider = 'anthropic' AND model_id LIKE 'claude-%')
   OR (provider = 'google' AND model_id LIKE 'gemini-%')
   OR (provider = 'openai' AND (model_id LIKE 'gpt-4o%' OR model_id LIKE 'gpt-4.1%'
                                 OR model_id LIKE 'gpt-5%' OR model_id LIKE 'gpt-6%'))
   OR (provider = 'xai' AND model_id LIKE 'grok-4%')
   OR (provider = 'openrouter' AND (model_id LIKE 'anthropic/claude-%' OR model_id LIKE 'google/gemini-%'
                                     OR model_id LIKE 'openai/gpt-4o%' OR model_id LIKE 'openai/gpt-4.1%'
                                     OR model_id LIKE 'openai/gpt-5%' OR model_id LIKE 'openai/gpt-6%'))
 );
