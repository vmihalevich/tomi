-- Tomi's needs (energy, social, fun; 0..1), so the same Tomi greets the user on another device.
-- One row per user, last write wins; `at` is the server's clock, never the client's.
CREATE TABLE companion_needs (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  energy  REAL NOT NULL CHECK (energy BETWEEN 0 AND 1),
  social  REAL NOT NULL CHECK (social BETWEEN 0 AND 1),
  fun     REAL NOT NULL CHECK (fun BETWEEN 0 AND 1),
  at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
