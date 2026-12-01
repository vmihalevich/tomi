-- DeepSeek retired deepseek-chat and deepseek-reasoner on 2026-07-24 (api-docs.deepseek.com/updates):
-- every call to them now fails. Switched off rather than renamed, because the successors
-- (deepseek-flash, deepseek-v4-pro) are priced differently and a row must not carry a price
-- nobody checked. A default never points at a dead model.
UPDATE models
   SET enabled = false,
       is_default = false,
       price_source = 'RETIRED 2026-07-24 by DeepSeek — add deepseek-flash with a checked price instead'
 WHERE provider = 'deepseek' AND model_id IN ('deepseek-chat', 'deepseek-reasoner');
