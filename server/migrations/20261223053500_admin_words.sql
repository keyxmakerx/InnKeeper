-- Every word that INNKEEPER_ADMIN_CODE has had, as a hash under a key from the
-- server secret. One makes a link only the first time, so a setting that is left
-- behind does nothing at the next start.
CREATE TABLE admin_words (
    hash    BLOB PRIMARY KEY NOT NULL CHECK (length(hash) = 32),
    used_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
