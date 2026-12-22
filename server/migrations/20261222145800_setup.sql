-- One row once the server is set up, which it is for good: it does not go back
-- when the last admin is removed.
CREATE TABLE server_setup (
    only_one INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    done_at  INTEGER NOT NULL,
    -- The address it was set up at, which is the app's unless the settings name
    -- another. None if it was set up before this was kept.
    origin   TEXT
) STRICT;

INSERT INTO server_setup (only_one, done_at)
SELECT 1, unixepoch()
WHERE EXISTS (SELECT 1 FROM admins) OR EXISTS (SELECT 1 FROM users);
