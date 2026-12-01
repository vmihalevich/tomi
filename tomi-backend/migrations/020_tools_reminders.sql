-- Model tool calling: reminders the model can set, and daily quotas for tools that spend
-- something outside the credit ledger.
--
-- A reminder fires on the device, with a phrase from the app's own dictionaries — never with
-- a model call at fire time. The
-- server only keeps the list, so it follows the account to another device.

CREATE TABLE reminders (
  id           BIGSERIAL PRIMARY KEY,
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text         TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 200),
  due_at       TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at      TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  -- 'tool' = set by the model on the user's request; 'user' is reserved for a future form
  source       TEXT NOT NULL DEFAULT 'tool' CHECK (source IN ('tool', 'user')),
  CHECK (done_at IS NULL OR cancelled_at IS NULL)
);

-- every read the client makes is "my open reminders, soonest first"
CREATE INDEX reminders_open ON reminders (user_id, due_at)
  WHERE done_at IS NULL AND cancelled_at IS NULL;

-- One row per user, tool and day, incremented with a conditional upsert: the cap holds under
-- parallel turns without a lock, because the increment and the check are one statement.
-- Web search is the first user; its cost lands on the owner's search account, not in credits.
CREATE TABLE tool_quota (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool    TEXT NOT NULL,
  day     DATE NOT NULL DEFAULT current_date,
  count   INT NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (user_id, tool, day)
);
