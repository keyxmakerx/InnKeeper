-- Sign-ups that failed because the email already had an account. An invite
-- stops working after a few, so it cannot be used to look for accounts.
ALTER TABLE invites ADD COLUMN conflicts INTEGER NOT NULL DEFAULT 0;
