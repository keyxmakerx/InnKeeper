-- Sharing with one person. The copies are encrypted, and the server never gets
-- the secret in the link, except in a report. Who opened a share is not recorded.
-- Days are seconds since 1970, rounded down to the day, and count to their end.

CREATE TABLE shares (
    -- For the sender, to stop it. Never in the link.
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- SHA-256 of what a receiver sends to fetch the copy.
    find_hash  BLOB    NOT NULL UNIQUE CHECK (length(find_hash) = 32),
    -- SHA-256 of the encrypted copy.
    copy_hash  BLOB    NOT NULL UNIQUE CHECK (length(copy_hash) = 32),
    last_day   INTEGER NOT NULL,
    -- SHA-256 of the token that opened it. NULL until then.
    token_hash BLOB    CHECK (length(token_hash) = 32),
    -- NULL once the receiver has it.
    data       BLOB,
    CHECK (data IS NOT NULL OR token_hash IS NOT NULL)
) STRICT;
CREATE INDEX shares_user ON shares (user_id);

-- Shares that were opened, so that a report can be believed. Stopping a share or
-- deleting an account does not remove these.
CREATE TABLE share_receipts (
    copy_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(copy_hash) = 32),
    -- The sender. NULL if they have deleted their account.
    user_id   BLOB    REFERENCES users (id) ON DELETE SET NULL,
    size      INTEGER NOT NULL,
    last_day  INTEGER NOT NULL,
    -- The admin has dealt with a report, so another one changes nothing.
    closed    INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1))
) STRICT;
CREATE INDEX share_receipts_user ON share_receipts (user_id);

-- Reported copies. Deleted when the admin closes the report. Nothing here says
-- who reported.
CREATE TABLE share_reports (
    id        BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    copy_hash BLOB    NOT NULL UNIQUE CHECK (length(copy_hash) = 32),
    -- The sender. NULL if they have deleted their account.
    user_id   BLOB    REFERENCES users (id) ON DELETE SET NULL,
    day       INTEGER NOT NULL,
    size      INTEGER NOT NULL,
    -- The secret from the link, encrypted with the server secret.
    secret    BLOB    NOT NULL,
    data      BLOB    NOT NULL
) STRICT;
CREATE INDEX share_reports_user ON share_reports (user_id);

-- Accounts the admin has stopped from sharing.
CREATE TABLE share_stopped (
    user_id BLOB PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE
) STRICT;

-- A copy counts towards its sender's storage for as long as it is here.
CREATE TRIGGER shares_added AFTER INSERT ON shares BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + coalesce(length(NEW.data), 0))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER shares_changed AFTER UPDATE OF data ON shares BEGIN
    UPDATE storage
    SET bytes = bytes + coalesce(length(NEW.data), 0) - coalesce(length(OLD.data), 0)
    WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER shares_removed AFTER DELETE ON shares BEGIN
    UPDATE storage SET bytes = bytes - 200 - coalesce(length(OLD.data), 0)
    WHERE user_id = OLD.user_id;
END;
