-- How often a global service was asked in a week (weeks since 1970 that begin on a
-- Monday, UTC), by everyone together. Nothing here says who, when or how many people.
CREATE TABLE service_totals (
    service_id BLOB    NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    week       INTEGER NOT NULL,
    requests   INTEGER NOT NULL,
    PRIMARY KEY (service_id, week)
) STRICT, WITHOUT ROWID;

-- Rows for one person are now kept only while they have a daily limit, and only for
-- the day itself.
DELETE FROM token_usage;
DELETE FROM picture_usage;
