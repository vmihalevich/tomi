-- Email confirmation, armed by configuration rather than by code.
--
-- Every signup is handed real money (the bonus plus the monthly allowance), which
-- makes an unconfirmed mailbox a coupon printer. The fix has always been blocked on one
-- thing: there was no way to send mail. So the schema and the flow ship now, and the
-- switch is SMTP_HOST in the environment — unset, registration behaves exactly as before
-- and every account is confirmed on the spot.
--
-- Accounts that predate this migration are grandfathered as confirmed: they were created
-- under the old rules, and retroactively locking every existing user out of chat until
-- they find a confirmation email they never expected would be hostile.

ALTER TABLE users ADD COLUMN email_confirmed_at TIMESTAMPTZ;
UPDATE users SET email_confirmed_at = created_at;

-- Outbound mail goes through the database, not straight to the socket.
--
-- A registration that fails because the SMTP server had a bad second would lose the
-- confirmation email forever; a row in this table survives the outage and is retried by
-- the maintenance timer. It also makes the flow testable without a mail server: the test
-- asserts the row and its link, and delivery stays the deliverer's problem.
CREATE TABLE mail_outbox (
  id         BIGSERIAL PRIMARY KEY,
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body_text  TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ,
  attempts   INT NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX mail_outbox_unsent ON mail_outbox (created_at) WHERE sent_at IS NULL;
