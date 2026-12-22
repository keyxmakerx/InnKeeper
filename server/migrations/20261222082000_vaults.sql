-- Every vault an account has had. Rows are only added, together with the vault.
CREATE TABLE vaults (
    user_id BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vault   BLOB    NOT NULL CHECK (length(vault) = 16),
    -- A keyed hash of a value that only the vault's key gives. Null: nobody can
    -- ever show that they hold this one's key.
    proof   BLOB    CHECK (length(proof) = 32),
    -- When another vault took its place.
    left_at INTEGER,
    PRIMARY KEY (user_id, vault)
) STRICT, WITHOUT ROWID;

INSERT INTO vaults (user_id, vault, left_at)
SELECT user_id, wrapped_keys.vault,
       CASE WHEN wrapped_keys.vault = users.vault THEN NULL ELSE unixepoch() END
FROM wrapped_keys JOIN users ON users.id = user_id
GROUP BY user_id, wrapped_keys.vault;

-- The vaults whose key a session has shown it holds.
CREATE TABLE shown_vaults (
    session_id BLOB NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vault      BLOB NOT NULL CHECK (length(vault) = 16),
    PRIMARY KEY (session_id, vault)
) STRICT, WITHOUT ROWID;
