-- Prices in micro-USD per 1M tokens. $0.15 / MTok = 150000 micros.
--
-- IMPORTANT: verify these in the admin panel before switching a model on. Provider prices
-- change, promotional rates expire, and a stale row here means every cost report and
-- every credit deduction is wrong in the same direction. `price_checked_at` is what
-- tells you how much to trust a row — the admin panel flags anything older than 30 days.
--
-- Anthropic figures taken from the official pricing page on 2026-07-12.
-- Note: Sonnet 5 is on introductory pricing ($2/$10) only through 2026-08-31,
-- after which it becomes $3/$15. Set a reminder — that is a 50% cost jump.
--
-- OpenAI / Google / xAI / DeepSeek figures below come from secondary sources and are
-- marked as unverified. Check them against each provider's own pricing page.

INSERT INTO models
  (provider, model_id, label, price_in_micros_per_mtok, price_out_micros_per_mtok, max_output_tokens, enabled, is_default, price_checked_at, price_source)
VALUES
  ('anthropic', 'claude-haiku-4-5-20251001', 'Claude Haiku 4.5',
     1000000,  5000000, 400, true,  true,  '2026-07-12', 'platform.claude.com/docs/en/about-claude/pricing'),
  ('anthropic', 'claude-sonnet-5', 'Claude Sonnet 5 (intro price until 2026-08-31)',
     2000000, 10000000, 400, true,  false, '2026-07-12', 'platform.claude.com/docs/en/about-claude/pricing'),
  ('anthropic', 'claude-opus-4-8', 'Claude Opus 4.8',
     5000000, 25000000, 400, false, false, '2026-07-12', 'platform.claude.com/docs/en/about-claude/pricing'),

  ('openai', 'gpt-4o-mini', 'GPT-4o mini',
      150000,   600000, 400, true,  false, NULL, 'UNVERIFIED — check openai.com/api/pricing'),
  ('google', 'gemini-2.5-flash', 'Gemini 2.5 Flash',
      300000,  2500000, 400, false, false, NULL, 'UNVERIFIED — check ai.google.dev/pricing'),
  ('deepseek', 'deepseek-chat', 'DeepSeek Chat',
      280000,  1100000, 400, false, false, NULL, 'UNVERIFIED — check api-docs.deepseek.com/quick_start/pricing');
