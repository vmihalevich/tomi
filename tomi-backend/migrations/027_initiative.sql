-- Lines Tomi says unprompted are billed like a turn but counted apart: the daily ceiling on
-- them (ai/initiative.ts) reads this kind.
ALTER TABLE usage_events DROP CONSTRAINT usage_kind_known;
ALTER TABLE usage_events ADD CONSTRAINT usage_kind_known
  CHECK (kind IN ('chat','summary','extract','embed','stt','tts','initiative'));
