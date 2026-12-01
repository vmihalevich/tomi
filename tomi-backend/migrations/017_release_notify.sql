-- "Tell me when it is ready" — the waiting list behind the four download pages.
--
-- The site now has /download/{ios,android,windows,mac}/ and nothing to hand over: none of
-- those builds exist yet. A download button that downloads nothing is worse than no button,
-- so the page takes an address instead, and this is where it lands.
--
-- It is a list, not a campaign. Nothing is sent from here, there is no confirmation letter
-- and no double opt-in — those need an unsubscribe token and a template, and both belong to
-- the migration that actually announces a build.
--
-- The one property that has to hold from the first row: signing up twice must be
-- indistinguishable from signing up once. The endpoint in front of this table is public and
-- unauthenticated, so anything it answers differently for a known address turns it into a
-- membership list a stranger can query one address at a time. That is what the unique index
-- below is for — the route can insert unconditionally and answer 204 either way.

CREATE TABLE release_notify (
  id               BIGSERIAL PRIMARY KEY,
  -- the address as it was typed: a stripped alias is not guaranteed to reach the same
  -- inbox, and this is the column a launch letter would eventually be addressed to
  email            TEXT NOT NULL,
  -- Uniqueness sits on the normalised form, exactly as it does for `users` (migration 015):
  -- `me+mac@gmail.com`, `me+ios@gmail.com` and `m.e@gmail.com` are one mailbox, and a list
  -- that mails all three at launch mails one person three times.
  --
  -- Generated rather than maintained by a trigger the way `users.email_normalized` is: this
  -- table is new, so there is no legacy row to grandfather, and a generated column cannot be
  -- bypassed at all — not by a future INSERT that forgets the column, and not by an UPDATE.
  email_normalized TEXT GENERATED ALWAYS AS (normalize_email(email)) STORED,
  -- Validated in the route against the same four names, and again here. The route is the
  -- gate; the constraint is what makes a typo in some future admin script fail loudly
  -- instead of quietly adding a fifth platform nobody ever ships.
  platform         TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'windows', 'mac')),
  -- Which of the twelve site languages the page was in. It costs one column and it decides
  -- what language the launch letter is written in; without it every reader gets English.
  --
  -- Deliberately the only thing recorded about the sender. The event table stores a country
  -- because nothing there identifies anybody; a row here is an email address, and a country
  -- next to a named person is a different kind of data with different obligations.
  lang             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE release_notify IS
  'Addresses waiting for a platform build. One row per mailbox per platform; nothing is sent from it yet.';

-- What makes a repeat signup a no-op instead of a second row and a second letter.
CREATE UNIQUE INDEX release_notify_mailbox ON release_notify (email_normalized, platform);

-- How it will be read: "how many are waiting for the Mac build, and who signed up last".
CREATE INDEX release_notify_platform_time ON release_notify (platform, created_at DESC);
