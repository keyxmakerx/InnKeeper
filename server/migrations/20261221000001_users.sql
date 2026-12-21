-- One row per person who uses the app. Sign-in details are added by the
-- accounts work. Nothing here may describe what a user writes.
CREATE TABLE users (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    created_at INTEGER NOT NULL,
    disabled   INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))
) STRICT;
