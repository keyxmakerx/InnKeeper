-- Which offered model does which job for people who have picked none themselves.
-- Only the admin's choices. What people picked lies in their encrypted settings.
CREATE TABLE starting_models (
    job      TEXT PRIMARY KEY NOT NULL,
    model_id BLOB NOT NULL REFERENCES service_models (id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
