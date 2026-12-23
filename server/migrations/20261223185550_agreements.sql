-- Who has said that they are of age and agreed to the terms: to which version, and
-- when. Only the last time counts, and nothing else is kept about it.
CREATE TABLE agreements (
    user_id   BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    admin_id  BLOB UNIQUE REFERENCES admins (id) ON DELETE CASCADE,
    version   INTEGER NOT NULL,
    agreed_at INTEGER NOT NULL,
    CHECK ((user_id IS NULL) <> (admin_id IS NULL))
) STRICT;
