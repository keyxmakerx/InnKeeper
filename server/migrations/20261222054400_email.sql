-- The mail server that sends confirmations and resets. At most one.
CREATE TABLE mail_settings (
    only_one INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    host     TEXT    NOT NULL,
    port     INTEGER NOT NULL,
    security TEXT    NOT NULL CHECK (security IN ('tls', 'start_tls', 'none')),
    username TEXT,
    -- Encrypted with the server secret.
    password BLOB,
    sender   TEXT    NOT NULL
) STRICT;

-- Resets go only to an address its owner has confirmed.
ALTER TABLE users ADD COLUMN email_confirmed_at INTEGER;

-- When the password was last reset by email. Whoever did that may be a stranger,
-- so wrapped keys from before are not deleted at once when they are replaced.
ALTER TABLE users ADD COLUMN reset_at INTEGER;
ALTER TABLE wrapped_keys ADD COLUMN replaced_at INTEGER;

-- Links sent by email. Each works once.
CREATE TABLE email_links (
    token_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    purpose    TEXT    NOT NULL CHECK (purpose IN ('confirm', 'reset')),
    -- Where it was sent.
    email      TEXT    NOT NULL,
    -- The session that asked, and the only one in which a link that confirms an
    -- address works. No foreign key: the links of a day are counted, also those
    -- whose session has ended.
    session_id BLOB CHECK ((session_id IS NULL) = (purpose = 'reset')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX email_links_user ON email_links (user_id, purpose);

-- What a user should know about their account. Kept for 90 days, whoever has
-- read it: a stranger who got in must not be able to clear the traces.
CREATE TABLE notices (
    id         INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX notices_user ON notices (user_id);
-- The last notice that was read in this session. Each new one shows them again.
ALTER TABLE sessions ADD COLUMN notices_seen INTEGER NOT NULL DEFAULT 0;
