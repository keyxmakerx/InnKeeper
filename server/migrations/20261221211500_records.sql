-- Everything a user writes, encrypted in their browser. The server can read the
-- columns here and never the contents of `blob` or `data`.
CREATE TABLE records (
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id         BLOB    NOT NULL CHECK (length(id) = 16),
    collection TEXT    NOT NULL,
    parent_id  BLOB    CHECK (length(parent_id) = 16),
    version    INTEGER NOT NULL CHECK (version > 0),
    -- Rises with each change by this user. The next value comes from the highest
    -- one present, so the newest row of a user must never be pruned.
    seq        INTEGER NOT NULL,
    -- The `seq` the record was created with. Pages follow it, so that editing an
    -- old message does not move it to the end of the chat.
    position   INTEGER NOT NULL,
    -- NULL once deleted. The row stays, so that other devices learn of it.
    blob       BLOB,
    -- Rounded down to the day: the server has no need to know more.
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
) STRICT;

CREATE UNIQUE INDEX records_by_change ON records (user_id, seq);
CREATE INDEX records_by_place ON records (user_id, collection, parent_id, position);
CREATE INDEX records_by_parent ON records (user_id, parent_id);

-- Encrypted pictures. Never changed in place.
CREATE TABLE blobs (
    user_id BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id      BLOB NOT NULL CHECK (length(id) = 16),
    data    BLOB NOT NULL,
    PRIMARY KEY (user_id, id)
) STRICT;
