-- Sign-in details. Tokens and sign-in halves are stored only as hashes.
ALTER TABLE users ADD COLUMN email TEXT;
-- The vault key that new records use. Made in the browser.
ALTER TABLE users ADD COLUMN vault BLOB CHECK (length(vault) = 16);
CREATE UNIQUE INDEX users_email ON users (email);

-- A user who signs in only with passkeys has no row here.
CREATE TABLE passwords (
    user_id  BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kdf      INTEGER NOT NULL,
    salt     BLOB    NOT NULL CHECK (length(salt) = 16),
    verifier BLOB    NOT NULL CHECK (length(verifier) = 32)
) STRICT;

-- Copies of a vault key that only the user can open.
CREATE TABLE wrapped_keys (
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id         BLOB    NOT NULL CHECK (length(id) = 16),
    vault      BLOB    NOT NULL CHECK (length(vault) = 16),
    kind       TEXT    NOT NULL CHECK (kind IN ('password', 'passkey', 'recovery')),
    blob       BLOB    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
) STRICT;

CREATE TABLE sessions (
    token_hash   BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    id           BLOB    NOT NULL UNIQUE CHECK (length(id) = 16),
    user_id      BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    -- When the person last proved who they are.
    confirmed_at INTEGER NOT NULL,
    trusted      INTEGER NOT NULL CHECK (trusted IN (0, 1)),
    -- The vault key wrapped by a key that only that browser holds.
    session_key  BLOB,
    session_key_vault BLOB,
    CHECK ((session_key IS NULL) = (session_key_vault IS NULL))
) STRICT;
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE invites (
    token_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    expires_at INTEGER NOT NULL
) STRICT;
