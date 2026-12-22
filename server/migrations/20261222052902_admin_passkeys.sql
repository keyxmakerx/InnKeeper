-- Public halves only, as for users. Admins have nothing to unlock.
CREATE TABLE admin_passkeys (
    id            BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    admin_id      BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    credential_id BLOB    NOT NULL UNIQUE,
    data          BLOB    NOT NULL,
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER
) STRICT;
CREATE INDEX admin_passkeys_admin ON admin_passkeys (admin_id);
