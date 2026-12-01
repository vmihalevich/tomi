-- The gender the user asked Tomi to be. NULL means no wish: the prompt derives one from the
-- user's own gender and age (ai/persona.ts). A column rather than a remembered fact because it
-- has to reach every prompt, and recall only brings facts that look relevant to the turn.
ALTER TABLE user_profiles
  ADD COLUMN companion_gender TEXT CHECK (companion_gender IN ('m','f','n'));
