-- A row with score = 1 is a thread Tomi was offered to pick up at the start of a conversation
-- (memory/recall.ts: recentLifeFacts), so the same question is not asked again and again.
CREATE INDEX memory_retrievals_offered ON memory_retrievals (fact_id, created_at DESC) WHERE score > 0;
