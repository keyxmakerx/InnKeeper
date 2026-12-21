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

-- Encrypted pictures. Never changed in place, and deleted with their record.
CREATE TABLE blobs (
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id        BLOB NOT NULL CHECK (length(id) = 16),
    record_id BLOB NOT NULL CHECK (length(record_id) = 16),
    data      BLOB NOT NULL,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX blobs_by_record ON blobs (user_id, record_id);

-- How much each user stores, kept current by the triggers below. Each row counts
-- 200 bytes on top of its contents, so that empty ones are not free.
CREATE TABLE storage (
    user_id BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bytes   INTEGER NOT NULL
) STRICT;

CREATE TRIGGER records_added AFTER INSERT ON records BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + coalesce(length(NEW.blob), 0))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER records_changed AFTER UPDATE OF blob ON records BEGIN
    UPDATE storage
    SET bytes = bytes + coalesce(length(NEW.blob), 0) - coalesce(length(OLD.blob), 0)
    WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER records_removed AFTER DELETE ON records BEGIN
    UPDATE storage SET bytes = bytes - 200 - coalesce(length(OLD.blob), 0)
    WHERE user_id = OLD.user_id;
END;
CREATE TRIGGER blobs_added AFTER INSERT ON blobs BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + length(NEW.data))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER blobs_removed AFTER DELETE ON blobs BEGIN
    UPDATE storage SET bytes = bytes - 200 - length(OLD.data)
    WHERE user_id = OLD.user_id;
END;
