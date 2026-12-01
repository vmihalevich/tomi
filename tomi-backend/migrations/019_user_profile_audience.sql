-- Who the user is, kept by the server.
--
-- The profile (name, gender, age, "about") lived on the device and was sent with every chat
-- request, which meant it was only as good as the last browser the person used, could not
-- be filled in by the conversation itself, and could not follow the account to a new phone.
-- It moves here, next to the facts, and the chat endpoint treats it as the source of truth.
-- The client copy is still accepted and adopted into an empty row, so nobody has to type it
-- again.
--
-- Age is stored two ways because people give it two ways. A birth date is exact and never
-- goes stale. "I'm 12" is a number that is wrong a year later, so it is kept together with
-- the moment it was said, and the effective age is advanced from there at read time (see
-- memory/profile.ts). The audience (child / teen / adult / senior) is derived from that age;
-- the column here is only an explicit override.

CREATE TABLE user_profiles (
  user_id            INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_name     TEXT CHECK (char_length(preferred_name) <= 80),
  gender             TEXT CHECK (gender IN ('m','f','n')),
  birth_date         DATE CHECK (birth_date >= DATE '1900-01-01'),
  age_years          SMALLINT CHECK (age_years BETWEEN 1 AND 120),
  -- when age_years was stated; NULL whenever age_years is
  age_set_at         TIMESTAMPTZ,
  audience           TEXT CHECK (audience IN ('child','teen','adult','senior')),
  occupation         TEXT CHECK (char_length(occupation) <= 120),
  -- city or region, never a street address
  location           TEXT CHECK (char_length(location) <= 120),
  timezone           TEXT CHECK (char_length(timezone) <= 64),
  preferred_language TEXT CHECK (char_length(preferred_language) <= 16),
  about              TEXT CHECK (char_length(about) <= 4000),
  -- small map of user-defined fields; key and size limits are enforced in the app, the
  -- shape here
  custom             JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(custom) = 'object'),
  -- field -> who last wrote it ('user' | 'client' | 'extract' | 'tool'). The extractor may
  -- fill and correct what it filled itself, and must never overwrite what the person typed.
  sources            JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sources) = 'object'),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((age_years IS NULL) = (age_set_at IS NULL))
);

-- ---------- a new kind of fact: how to talk to this person ----------
-- How they write, what tone and reply length they like, what cheers them up. It is neither a
-- preference about the world nor a fact about their identity, and folding it into
-- `preference` made it compete for recall with "likes coffee black" — while it is the one
-- thing that matters on every single turn. A year to half-life: style changes, slowly.
ALTER TABLE memory_facts DROP CONSTRAINT memory_facts_kind_check;
ALTER TABLE memory_facts ADD CONSTRAINT memory_facts_kind_check CHECK (kind IN
  ('identity','preference','relation','project','event','boundary','state','style'));

INSERT INTO memory_half_life (kind, days) VALUES ('style', 365)
ON CONFLICT (kind) DO NOTHING;
