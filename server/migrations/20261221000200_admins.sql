-- People who run the server. They have no user account and no content.
CREATE TABLE admins (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    created_at INTEGER NOT NULL,
    email      TEXT    NOT NULL UNIQUE,
    salt       BLOB    NOT NULL CHECK (length(salt) = 16),
    verifier   BLOB    NOT NULL CHECK (length(verifier) = 32),
    -- The authenticator secret, encrypted with the server secret.
    totp       BLOB    NOT NULL,
    -- The time step of the last code used. Each code works once.
    totp_step  INTEGER NOT NULL
) STRICT;

CREATE TABLE admin_sessions (
    token_hash   BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    id           BLOB    NOT NULL UNIQUE CHECK (length(id) = 16),
    admin_id     BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    confirmed_at INTEGER NOT NULL
) STRICT;

-- The code that allows making an admin. At most one at a time.
CREATE TABLE admin_setup (
    only_one   INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    token_hash BLOB    NOT NULL CHECK (length(token_hash) = 32),
    expires_at INTEGER NOT NULL,
    totp       BLOB    NOT NULL
) STRICT;

CREATE TABLE admin_notices (
    id         INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    admin_id   BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL CHECK (kind IN ('setup_link_made', 'admin_added')),
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX admin_notices_admin ON admin_notices (admin_id);
