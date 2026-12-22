-- The public library: the only text in this database that the server can read,
-- because someone chose to publish it. Nothing here refers to a private record.

-- Pen names. This is the one link between a published item and an account.
CREATE TABLE library_creators (
    id       BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id  BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    -- What makes two names the same.
    name_key TEXT NOT NULL UNIQUE,
    renamed_at INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX library_creators_user ON library_creators (user_id);

-- Names given up lately, so that nobody can pose as the one who had them. Only
-- the account that had one may take it back. Once that account is deleted, no
-- link to it is left here and nobody can.
CREATE TABLE library_old_names (
    name_key TEXT    PRIMARY KEY NOT NULL,
    user_id  BLOB    REFERENCES users (id) ON DELETE SET NULL,
    -- Seconds since 1970, rounded down to the day.
    until    INTEGER NOT NULL
) STRICT;
CREATE INDEX library_old_names_user ON library_old_names (user_id);

-- 7776000 seconds are 90 days.
CREATE TRIGGER library_name_changed AFTER UPDATE OF name_key ON library_creators
WHEN OLD.name_key <> NEW.name_key BEGIN
    INSERT OR REPLACE INTO library_old_names
    VALUES (OLD.name_key, OLD.user_id, unixepoch() / 86400 * 86400 + 7776000);
END;
CREATE TRIGGER library_name_dropped AFTER DELETE ON library_creators BEGIN
    INSERT OR REPLACE INTO library_old_names
    -- No user is found if it is the account that is being deleted.
    VALUES (OLD.name_key, (SELECT id FROM users WHERE id = OLD.user_id),
            unixepoch() / 86400 * 86400 + 7776000);
END;

CREATE TABLE library_items (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    creator_id BLOB    NOT NULL REFERENCES library_creators (id) ON DELETE CASCADE,
    -- Rises with each change to the catalogue.
    seq        INTEGER NOT NULL UNIQUE,
    kind       TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    summary    TEXT    NOT NULL,
    tags       TEXT    NOT NULL,
    -- What the creator chose. Readers see it together with any correction.
    level      TEXT    NOT NULL,
    themes     TEXT    NOT NULL,
    picture    BLOB    CHECK (length(picture) = 16),
    -- Every picture of the item, in the order its text counts them.
    pictures   TEXT    NOT NULL,
    revision   INTEGER NOT NULL CHECK (revision > 0),
    -- The newest text only. An update overwrites the one before.
    story      TEXT    NOT NULL
) STRICT;
-- What the admin changed about an item that was marked wrongly. Kept apart, so
-- that a later revision by the creator does not undo it.
CREATE TABLE library_corrections (
    item_id BLOB PRIMARY KEY NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    level   TEXT,
    themes  TEXT NOT NULL
) STRICT;

-- One row. New and updated items above `highest_level` are turned
-- away.
CREATE TABLE library_settings (highest_level TEXT NOT NULL) STRICT;
INSERT INTO library_settings VALUES ('edge');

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
    -- NULL until an item uses it. The server deletes unused ones after a day.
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

-- Items their creators withdrew while a report was open or a correction in place,
-- for 90 days. Nothing here says what they held.
CREATE TABLE library_withdrawn (
    item_id   BLOB    PRIMARY KEY NOT NULL CHECK (length(item_id) = 16),
    user_id   BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- How many open reports gave each reason, as JSON.
    reasons   TEXT    NOT NULL,
    corrected INTEGER NOT NULL CHECK (corrected IN (0, 1)),
    level     TEXT,
    day       INTEGER NOT NULL
) STRICT;
CREATE INDEX library_withdrawn_user ON library_withdrawn (user_id);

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
