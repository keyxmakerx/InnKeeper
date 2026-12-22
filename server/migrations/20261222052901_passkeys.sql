-- Public halves only: nothing here signs in or unlocks anything.
CREATE TABLE passkeys (
    id            BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id       BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credential_id BLOB    NOT NULL UNIQUE,
    -- The public key and counter, in the form webauthn-rs uses.
    data          BLOB    NOT NULL,
    -- The wrapped key this passkey opens. None: it signs in but cannot unlock.
    key_id        BLOB    CHECK (length(key_id) = 16),
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER,
    FOREIGN KEY (user_id, key_id) REFERENCES wrapped_keys (user_id, id)
) STRICT;
CREATE INDEX passkeys_user ON passkeys (user_id);
