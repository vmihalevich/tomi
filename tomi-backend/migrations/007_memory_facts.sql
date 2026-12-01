-- Long-term memory that is actually read back.
--
-- What existed before: `messages` written only when memory_mode was 'full' (it defaults to
-- 'summary', so for almost everyone: nothing), `summaries` with no caller, `memory_notes`
-- with an embedding column nobody ever filled, and no code path anywhere that read any of
-- it into a prompt. The one thing that worked — notes — worked because the *client* pasted
-- them into the system prompt.
--
-- The shape here follows what the field converged on by 2026, minus the parts that need a
-- second database:
--
--   * Facts, not transcripts. One atomic statement per row, typed, about a subject. A
--     transcript answers "what was said"; a fact answers "what is true", and only the
--     second one is worth injecting into every prompt.
--   * Superseded, not deleted (Graphiti's temporal edges, without Neo4j). A contradiction
--     closes the old row with valid_to and points at the new one. History is what lets the
--     bot say "you used to work at X" instead of quietly forgetting.
--   * Add-only writes, resolution on read (where mem0 landed in its v3 rewrite). Dedup is a
--     vector comparison, not a second model call: cheaper, and one less source of
--     non-determinism in the write path.
--   * Hybrid retrieval. A vector alone misses names and exact wording; full text alone
--     misses paraphrase. Both, fused by rank.
--
-- Confidence is stored raw and decayed at read time, per kind (see memory_half_life). A
-- stored decayed value would need a job to keep it honest, and a job that falls behind
-- makes every ranking wrong in a way nobody notices.

CREATE TABLE memory_facts (
  id                BIGSERIAL PRIMARY KEY,
  user_id           INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- identity: name, age, where they live. preference: likes, dislikes, style.
  -- relation: people and pets. project: work, study, goals. event: something that happened.
  -- boundary: what NOT to bring up — the most valuable kind, and the one that must never be
  -- lost in a general bucket. state: short-lived, always carries a valid_to.
  kind              TEXT NOT NULL CHECK (kind IN
                      ('identity','preference','relation','project','event','boundary','state')),
  subject           TEXT NOT NULL,
  content           TEXT NOT NULL,
  confidence        REAL NOT NULL DEFAULT 0.8 CHECK (confidence >= 0 AND confidence <= 1),
  -- user said "remember this" — never decays, never needs searching for
  pinned            BOOLEAN NOT NULL DEFAULT false,
  source_session_id BIGINT REFERENCES sessions(id) ON DELETE SET NULL,
  valid_from        TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- NULL = open-ended. A date = stop using it after that ("on holiday until the 10th").
  valid_to          TIMESTAMPTZ,
  superseded_by     BIGINT REFERENCES memory_facts(id) ON DELETE SET NULL,
  -- reset when the user confirms the fact again; feeds the decay curve
  last_confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  use_count         INT NOT NULL DEFAULT 0,
  useful_count      INT NOT NULL DEFAULT 0,
  embedding         vector(1536),
  tsv               tsvector GENERATED ALWAYS AS
                      (to_tsvector('simple', subject || ' ' || content)) STORED,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Almost every read wants only live rows, so the index covers only those. 'simple' rather
-- than a language configuration on purpose: one column serves fifteen languages, and a
-- Russian stemmer would mangle the English rows sitting next to it.
CREATE INDEX memory_facts_live ON memory_facts (user_id, kind)
  WHERE superseded_by IS NULL AND valid_to IS NULL;
CREATE INDEX memory_facts_user ON memory_facts (user_id, id DESC);
CREATE INDEX memory_facts_fts ON memory_facts USING gin (tsv);
CREATE INDEX memory_facts_vec ON memory_facts USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

-- How fast confidence in a kind of fact decays, in days to half. A name does not go stale;
-- what someone is working on this month does. These are starting values, editable without a
-- deploy — which is the point of putting them in a table.
CREATE TABLE memory_half_life (
  kind TEXT PRIMARY KEY,
  days INT NOT NULL CHECK (days > 0)
);
INSERT INTO memory_half_life (kind, days) VALUES
  ('identity',   3650),
  ('boundary',   3650),
  ('relation',    730),
  ('preference',  365),
  ('project',      90),
  ('event',        30),
  ('state',         3);

-- Sessions grow a title and a working state: the short-term half of memory.
--
-- Working state is what is going on *right now* — the topic, the mood, a promise made two
-- turns ago. Writing that into long-term facts is how a companion ends up treating
-- yesterday's headache as a personality trait. It lives with the session and dies with it.
ALTER TABLE sessions
  ADD COLUMN title            TEXT,
  ADD COLUMN last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN message_count    INT NOT NULL DEFAULT 0,
  ADD COLUMN working_state    JSONB,
  -- how far extraction has read; without it every run re-reads the whole session and pays
  -- for the same messages again
  ADD COLUMN extracted_upto   BIGINT NOT NULL DEFAULT 0;

CREATE INDEX sessions_activity ON sessions (last_activity_at) WHERE ended_at IS NULL;

-- Summaries become searchable too, and a session can only have one.
--
-- The endpoint checked for an existing summary and then inserted, which is a race with
-- money attached: two calls both saw none, both paid a model, both inserted.
ALTER TABLE summaries
  ADD COLUMN embedding vector(1536),
  ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED;

DELETE FROM summaries a USING summaries b WHERE a.session_id = b.session_id AND a.id > b.id;
CREATE UNIQUE INDEX summaries_one_per_session ON summaries (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX summaries_fts ON summaries USING gin (tsv);
CREATE INDEX summaries_vec ON summaries USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

-- What was recalled, and when. Two uses: showing a user why the bot knows something, and
-- learning which facts are worth their place in the prompt (useful_count above).
CREATE TABLE memory_retrievals (
  id         BIGSERIAL PRIMARY KEY,
  fact_id    BIGINT NOT NULL REFERENCES memory_facts(id) ON DELETE CASCADE,
  session_id BIGINT REFERENCES sessions(id) ON DELETE SET NULL,
  score      REAL NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX memory_retrievals_time ON memory_retrievals (created_at DESC);

-- Enumerations that were previously only described in a comment. A typo in new code used to
-- create a new category in silence, and every report that grouped by these columns then
-- quietly disagreed with every other one.
ALTER TABLE usage_events  ADD CONSTRAINT usage_kind_known
  CHECK (kind IN ('chat','summary','extract','embed','stt','tts'));
ALTER TABLE credit_events ADD CONSTRAINT credit_reason_known
  CHECK (reason IN ('signup','refill','usage','admin_grant','admin_deduct'));

-- Foreign keys that will be walked on delete. Nothing deletes a user today, but the export
-- and erase endpoints in this release do, and an unindexed FK turns one erase into a
-- sequential scan of the audit trail per row.
CREATE INDEX credit_events_usage ON credit_events (usage_id);
CREATE INDEX credit_events_actor ON credit_events (actor_id);
CREATE INDEX usage_events_model ON usage_events (model_pk);
CREATE INDEX summaries_session ON summaries (session_id);
