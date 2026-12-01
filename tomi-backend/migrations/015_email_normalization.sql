-- One person, unlimited free accounts.
--
-- A signup hands out real money: the bonus plus the monthly allowance. The only thing
-- between a stranger and an endless supply of that was a per-address hourly limit, and an
-- address costs nothing — but neither does an alias. `user+1@gmail.com`, `user+2@gmail.com`
-- and `u.s.e.r@gmail.com` are one mailbox and were three accounts, and the same mailbox
-- could collect the bonus again by deleting the account and signing up once more.
--
-- So uniqueness moves off the address as typed and onto its normalised form, and the bonus
-- is counted per normalised address in a table that deliberately outlives the account.

-- Local part lower-cased, plus-alias cut off, dots collapsed for Google's domains only
-- (they are the ones who ignore dots; elsewhere `j.doe@` and `jdoe@` are two people).
-- IMMUTABLE because it is used in a generated value and may be indexed.
CREATE FUNCTION normalize_email(addr TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE
           WHEN p.domain = '' THEN p.local
           ELSE CASE WHEN p.domain IN ('gmail.com', 'googlemail.com')
                     THEN replace(p.local, '.', '')
                     ELSE p.local
                END
                || '@'
                || CASE WHEN p.domain = 'googlemail.com' THEN 'gmail.com' ELSE p.domain END
         END
    FROM (
      SELECT split_part(split_part(lower(btrim(addr)), '@', 1), '+', 1) AS local,
             split_part(lower(btrim(addr)), '@', 2) AS domain
    ) AS p
$$;

-- The address as the person gave it stays in `email` — that is what mail is sent to, and
-- delivery to a stripped alias is not guaranteed to reach the same inbox.
ALTER TABLE users ADD COLUMN email_normalized TEXT;

-- Backfill, grandfathering anyone who already holds two aliases of one mailbox.
--
-- Accounts created under the old rules keep working: within a group that normalises to the
-- same form, the canonical one wins the normalised value (preferring the account whose own
-- address already is that form, otherwise the oldest), and the others keep their own
-- address instead. A loser's own address can never equal the group's canonical form — if it
-- did, that row would have won it — so the unique index below still builds.
UPDATE users u
   SET email_normalized = CASE WHEN r.rn = 1 THEN normalize_email(u.email) ELSE lower(btrim(u.email)) END
  FROM (
    SELECT id,
           row_number() OVER (
             PARTITION BY normalize_email(email)
             ORDER BY (lower(btrim(email)) = normalize_email(email)) DESC, id
           ) AS rn
      FROM users
  ) r
 WHERE r.id = u.id;

ALTER TABLE users ALTER COLUMN email_normalized SET NOT NULL;
CREATE UNIQUE INDEX users_email_normalized ON users (email_normalized);

-- Maintained by the database, not by whoever writes the INSERT: `create-admin` and any
-- future path that creates a user must not be able to slip past the index by forgetting a
-- column. UPDATE OF email keeps the pair honest if an address is ever corrected by hand.
CREATE FUNCTION users_set_email_normalized() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.email_normalized := normalize_email(NEW.email);
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_email_normalized_biu
  BEFORE INSERT OR UPDATE OF email ON users
  FOR EACH ROW EXECUTE FUNCTION users_set_email_normalized();

-- The bonus ledger, keyed by mailbox rather than by account.
--
-- `first_user_id` is ON DELETE SET NULL and never CASCADE: the whole point of the table is
-- that it survives the account. Deleting a user and signing up again must not print another
-- coupon.
CREATE TABLE signup_bonuses (
  email_normalized TEXT PRIMARY KEY,
  first_user_id    INT REFERENCES users(id) ON DELETE SET NULL,
  granted_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Everyone who has already been paid is recorded as paid, so this does not hand out a
-- second bonus to the existing user base. Accounts still waiting for a confirmation click
-- have no signup row yet and are correctly left out — their bonus is still ahead of them.
INSERT INTO signup_bonuses (email_normalized, first_user_id, granted_at)
SELECT DISTINCT ON (u.email_normalized) u.email_normalized, u.id, c.created_at
  FROM users u
  JOIN credit_events c ON c.user_id = u.id AND c.reason = 'signup'
 ORDER BY u.email_normalized, c.created_at, u.id
ON CONFLICT DO NOTHING;
