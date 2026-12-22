-- The same table without a fixed list of kinds, so that a new kind needs no
-- change here.
CREATE TABLE new_admin_notices (
    id         INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    admin_id   BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
INSERT INTO new_admin_notices SELECT id, admin_id, kind, created_at FROM admin_notices;
DROP TABLE admin_notices;
ALTER TABLE new_admin_notices RENAME TO admin_notices;
CREATE INDEX admin_notices_admin ON admin_notices (admin_id);
