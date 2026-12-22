-- Whether the password can be reset by email. Each user decides.
ALTER TABLE users ADD COLUMN email_reset INTEGER NOT NULL DEFAULT 1 CHECK (email_reset IN (0, 1));
