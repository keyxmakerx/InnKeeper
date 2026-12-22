-- The copies that the server keeps. At most one row. Without it there is no
-- restore code yet, and none are made.
CREATE TABLE backup_settings (
    only_one  INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    nightly   INTEGER NOT NULL CHECK (nightly IN (0, 1)),
    -- UTC.
    hour      INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
    keep_days INTEGER NOT NULL CHECK (keep_days BETWEEN 1 AND 365),
    -- Locks a copy, and cannot open it. Belongs to the restore code.
    public    BLOB    NOT NULL CHECK (length(public) = 32)
) STRICT;
