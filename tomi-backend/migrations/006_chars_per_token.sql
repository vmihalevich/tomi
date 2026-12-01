-- The reservation was estimating input at three characters per token, and calling that
-- pessimistic. It is pessimistic in English. It is optimistic in Russian, and badly so:
-- Cyrillic runs closer to two characters per token on every current tokenizer, CJK closer
-- to one. So a long Russian prompt could cost more than was reserved for it.
--
-- That is not a rounding error, it is a hole. When the real cost exceeded the reservation,
-- the refund went negative, `credits_micros + (-N)` tripped the non-negative CHECK, settle
-- threw, and the error path settled the still-pending row as a failure — refunding the
-- whole reservation. The call had already been made and paid for by the key's owner. It
-- reproduces on demand by keeping the balance just inside the gap, and it also happened by
-- itself to ordinary Russian-speaking users, whose successful calls then showed up in the
-- admin panel as failures.
--
-- The ratio belongs in the database for the same reason prices do: it differs per model
-- family and per language mix, and a hardcoded guess turns every reservation into a quiet
-- lie. Two is the safe default — overshooting only costs a refund a second later, while
-- undershooting costs a call.

ALTER TABLE models
  ADD COLUMN chars_per_token NUMERIC(4,2) NOT NULL DEFAULT 2.0
    CHECK (chars_per_token > 0 AND chars_per_token <= 10);

COMMENT ON COLUMN models.chars_per_token IS
  'Characters per token assumed when reserving credits. Lower = larger reservation. 2.0 covers Cyrillic; raise only with measurements for a specific model and audience.';
