-- A user's authenticator. Guards sign-in, not the encryption.
CREATE TABLE authenticators (
    user_id   BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The authenticator secret, encrypted with the server secret.
    totp      BLOB    NOT NULL,
    -- The time step of the last code used. Each code works once.
    totp_step INTEGER NOT NULL
) STRICT;

-- One-time codes for a lost authenticator. They do not unlock content.
CREATE TABLE backup_codes (
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    code_hash BLOB NOT NULL CHECK (length(code_hash) = 32),
    PRIMARY KEY (user_id, code_hash)
) STRICT;
