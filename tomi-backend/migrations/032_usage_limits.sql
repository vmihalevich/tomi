-- One set of limits for every account, edited from the admin panel.
--
-- monthly_credits_micros: each balance is raised to this on the first use of a calendar
-- month (raised to, never added to, so quiet months do not stack). rpm/rpd: requests per
-- minute and per rolling day over the user-facing kinds; background kinds get their own
-- window at BACKGROUND_RATE_FACTOR times these (billing.ts).
CREATE TABLE usage_limits (
  id                     BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  monthly_credits_micros BIGINT NOT NULL DEFAULT 500000 CHECK (monthly_credits_micros >= 0),
  rpm_limit              INT    NOT NULL DEFAULT 10     CHECK (rpm_limit BETWEEN 1 AND 1000),
  rpd_limit              INT    NOT NULL DEFAULT 100    CHECK (rpd_limit BETWEEN 1 AND 100000),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A trusted account (owner, testers): no balance check and no rate limit. Per-kind daily
-- caps (reserve({cap})) still apply.
ALTER TABLE users ADD COLUMN unlimited BOOLEAN NOT NULL DEFAULT false;

-- Databases created from earlier revisions of this schema kept limits per account group;
-- carry the base group's numbers and its unlimited accounts over, then drop the old tables.
-- Dynamic SQL because a fresh database never had those tables.
DO $$
BEGIN
  IF to_regclass('plans') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO usage_limits (monthly_credits_micros, rpm_limit, rpd_limit)
      SELECT monthly_credits_micros, LEAST(GREATEST(rpm_limit, 1), 1000),
             LEAST(GREATEST(rpd_limit, 1), 100000)
        FROM plans WHERE id = 'free'
    $q$;
    EXECUTE $q$
      UPDATE users u SET unlimited = true FROM plans p WHERE p.id = u.plan_id AND p.unlimited
    $q$;
  END IF;
END
$$;
INSERT INTO usage_limits DEFAULT VALUES ON CONFLICT (id) DO NOTHING;

DROP TABLE IF EXISTS limit_resets;
DROP TABLE IF EXISTS plan_features;
DROP TABLE IF EXISTS plan_models;
ALTER TABLE users DROP COLUMN IF EXISTS plan_id;
DROP TABLE IF EXISTS plans;
DROP FUNCTION IF EXISTS plans_grant_default_model();

-- The ledger knows only these movements.
UPDATE credit_events SET reason = 'admin_grant'
 WHERE reason NOT IN ('signup','refill','usage','admin_grant','admin_deduct') AND delta_micros >= 0;
UPDATE credit_events SET reason = 'admin_deduct'
 WHERE reason NOT IN ('signup','refill','usage','admin_grant','admin_deduct');
ALTER TABLE credit_events DROP CONSTRAINT credit_reason_known;
ALTER TABLE credit_events ADD CONSTRAINT credit_reason_known
  CHECK (reason IN ('signup','refill','usage','admin_grant','admin_deduct'));
