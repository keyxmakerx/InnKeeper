-- An id and a note, so that admins can tell open invites apart and cancel one.
CREATE TABLE new_invites (
    token_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    expires_at INTEGER NOT NULL,
    conflicts  INTEGER NOT NULL DEFAULT 0,
    id         BLOB    NOT NULL UNIQUE DEFAULT (randomblob(16)) CHECK (length(id) = 16),
    note       TEXT    NOT NULL DEFAULT ''
) STRICT;
INSERT INTO new_invites (token_hash, expires_at, conflicts)
    SELECT token_hash, expires_at, conflicts FROM invites;
DROP TABLE invites;
ALTER TABLE new_invites RENAME TO invites;
