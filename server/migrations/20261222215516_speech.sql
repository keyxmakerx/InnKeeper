-- Models that read aloud. SQLite cannot change a CHECK, so the column is made anew.
-- The table stays: dropping it would also delete what points at its rows.
ALTER TABLE service_models ADD COLUMN new_purpose TEXT NOT NULL DEFAULT 'chat'
    CHECK (new_purpose IN ('chat', 'decisions', 'pictures', 'speech'));
UPDATE service_models SET new_purpose = purpose;
ALTER TABLE service_models DROP COLUMN purpose;
ALTER TABLE service_models RENAME COLUMN new_purpose TO purpose;

-- How many parts of messages were read aloud, beside the other requests.
ALTER TABLE service_totals ADD COLUMN spoken INTEGER NOT NULL DEFAULT 0;
