-- Every vault an account has had. Rows are only added, together with the vault.
CREATE TABLE vaults (
    user_id BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vault   BLOB    NOT NULL CHECK (length(vault) = 16),
    -- A keyed hash of a value that only the vault's key gives. Null for a vault
    -- from before this table: nobody can ever show that they hold its key.
    proof   BLOB    CHECK (length(proof) = 32),
    -- When another vault took its place, or when this one was made ready for a
    -- change of the lock. Null: in use.
    left_at INTEGER,
    -- The session that made it ready. Null once it has been in use.
    prepared_by BLOB CHECK (length(prepared_by) = 16),
    CHECK (prepared_by IS NULL OR left_at IS NOT NULL),
    PRIMARY KEY (user_id, vault)
) STRICT, WITHOUT ROWID;

INSERT INTO vaults (user_id, vault, left_at)
SELECT user_id, wrapped_keys.vault,
       CASE WHEN wrapped_keys.vault = users.vault THEN NULL ELSE unixepoch() END
FROM wrapped_keys JOIN users ON users.id = user_id
GROUP BY user_id, wrapped_keys.vault;

-- The last fresh start. Deleting the account waits 30 days after it, as after an
-- emailed reset.
ALTER TABLE users ADD COLUMN fresh_at INTEGER;

-- The vaults whose key a session has shown it holds.
CREATE TABLE shown_vaults (
    session_id BLOB NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vault      BLOB NOT NULL CHECK (length(vault) = 16),
    PRIMARY KEY (session_id, vault)
) STRICT, WITHOUT ROWID;
