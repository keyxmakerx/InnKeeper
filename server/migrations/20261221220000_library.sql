-- The public library: the only text in this database that the server can read,
-- because someone chose to publish it. Nothing here refers to a private record.

-- Pen names. This is the one link between a published item and an account.
CREATE TABLE library_creators (
    id       BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id  BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    -- What makes two names the same.
    name_key TEXT NOT NULL UNIQUE
) STRICT;
CREATE INDEX library_creators_user ON library_creators (user_id);

CREATE TABLE library_items (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    creator_id BLOB    NOT NULL REFERENCES library_creators (id) ON DELETE CASCADE,
    -- Rises with each change to the catalogue.
    seq        INTEGER NOT NULL UNIQUE,
    kind       TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    summary    TEXT    NOT NULL,
    tags       TEXT    NOT NULL,
    explicit   INTEGER NOT NULL CHECK (explicit IN (0, 1)),
    picture    BLOB    CHECK (length(picture) = 16),
    -- Every picture of the item, in the order its text counts them.
    pictures   TEXT    NOT NULL,
    revision   INTEGER NOT NULL CHECK (revision > 0),
    -- The newest text only. An update overwrites the one before.
    story      TEXT    NOT NULL
) STRICT;
CREATE INDEX library_items_creator ON library_items (creator_id);

CREATE TABLE library_revisions (
    item_id BLOB    NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    number  INTEGER NOT NULL,
    note    TEXT    NOT NULL,
    day     INTEGER NOT NULL,
    PRIMARY KEY (item_id, number)
) STRICT;

CREATE TABLE library_pictures (
    id          BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id     BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- NULL until an item uses it. Unused ones are deleted after a day.
    item_id     BLOB    REFERENCES library_items (id) ON DELETE CASCADE,
    uploaded_at INTEGER NOT NULL,
    format      TEXT    NOT NULL,
    data        BLOB    NOT NULL
) STRICT;
CREATE INDEX library_pictures_user ON library_pictures (user_id);
CREATE INDEX library_pictures_item ON library_pictures (item_id);

-- The last number given to a change. Kept apart so that it never goes down.
CREATE TABLE library_clock (seq INTEGER NOT NULL) STRICT;
INSERT INTO library_clock VALUES (0);

-- Items that left, so that every browser drops them from its catalogue.
CREATE TABLE library_gone (
    seq INTEGER PRIMARY KEY NOT NULL,
    id  BLOB    NOT NULL CHECK (length(id) = 16)
) STRICT;

-- A trigger, so that it also happens when an account is deleted.
CREATE TRIGGER library_item_left AFTER DELETE ON library_items BEGIN
    UPDATE library_clock SET seq = seq + 1;
    INSERT INTO library_gone SELECT seq, OLD.id FROM library_clock;
END;

-- Who reported what would tell what someone reads. `reporter` is a keyed hash
-- that is different for each item, and only stops a second report.
CREATE TABLE library_reports (
    item_id  BLOB NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    reporter BLOB NOT NULL CHECK (length(reporter) = 32),
    reason   TEXT NOT NULL,
    PRIMARY KEY (item_id, reporter)
) STRICT;

-- Tells the creator what the admin removed, without its text.
CREATE TABLE library_taken_down (
    item_id BLOB    PRIMARY KEY NOT NULL CHECK (length(item_id) = 16),
    user_id BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason  TEXT    NOT NULL,
    day     INTEGER NOT NULL
) STRICT;
CREATE INDEX library_taken_down_user ON library_taken_down (user_id);

-- Accounts the admin has stopped from publishing, under any pen name.
CREATE TABLE library_stopped (
    user_id BLOB PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE
) STRICT;

-- How often an account changed the catalogue on the last day it did.
CREATE TABLE library_activity (
    user_id BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day     INTEGER NOT NULL,
    changes INTEGER NOT NULL
) STRICT;
