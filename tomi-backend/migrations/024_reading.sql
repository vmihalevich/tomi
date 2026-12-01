-- Reading trainer: the user's reading speed and the sessions that moved it.
--
-- The client owns the progression rules; the server only keeps
-- the result so it follows the account to another device, and holds the frame: speeds in a
-- sane range, a training step that cannot jump the base by more than 10 %, a daily cap.
-- Free for everybody: nothing here touches credits.

CREATE TABLE reading_progress (
  user_id        INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- null until the client sets one; it then starts from its own age table
  base_wpm       INT CHECK (base_wpm BETWEEN 10 AND 1000),
  calibrated_wpm INT CHECK (calibrated_wpm BETWEEN 10 AND 1000),
  mode           TEXT NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'rsvp', 'pacer')),
  auto           BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reading_sessions (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind        TEXT NOT NULL CHECK (kind IN ('train', 'check')),
  text_id     TEXT NOT NULL CHECK (text_id ~ '^[a-z0-9_-]{1,40}$'),
  lang        TEXT NOT NULL CHECK (char_length(lang) BETWEEN 2 AND 8),
  words       INT NOT NULL CHECK (words BETWEEN 1 AND 5000),
  -- the working speed of a training session, the measured one of a check
  wpm         INT NOT NULL CHECK (wpm BETWEEN 10 AND 1000),
  sprint_wpm  INT CHECK (sprint_wpm BETWEEN 10 AND 1000),
  correct     INT NOT NULL CHECK (correct >= 0),
  total       INT NOT NULL CHECK (total BETWEEN 0 AND 10),
  -- the base before this session, server-side only: lets the reading tool report a change
  base_before INT,
  base_after  INT CHECK (base_after BETWEEN 10 AND 1000),
  CHECK (correct <= total)
);

-- every read is "this user's latest sessions": the list, the daily cap, the history trim
CREATE INDEX reading_sessions_user_at ON reading_sessions (user_id, at DESC);
