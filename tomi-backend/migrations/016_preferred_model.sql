-- Which chat model a user picked, when they picked one. The choice lives on the user and not
-- in the request body: /api/chat never accepts `model`, or any signed-in stranger could bill
-- the dearest model to the owner's key. Stored here it is validated once, when it is set, and
-- re-checked on every turn (a disabled pick falls back to the default).
--
-- IF NOT EXISTS: databases created before this file had its current name already hold the
-- column and apply it again under the new name.
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_model_pk INT REFERENCES models(id) ON DELETE SET NULL;
