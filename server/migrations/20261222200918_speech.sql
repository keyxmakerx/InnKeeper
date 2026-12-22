-- Models that read aloud. SQLite cannot change a CHECK, so the table is made anew.
CREATE TABLE new_models (
    id               BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    service_id       BLOB    NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    model            TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    purpose          TEXT    NOT NULL
        CHECK (purpose IN ('chat', 'decisions', 'pictures', 'speech')),
    context_tokens   INTEGER,
    explicit_allowed INTEGER NOT NULL DEFAULT 0 CHECK (explicit_allowed IN (0, 1)),
    tools            INTEGER NOT NULL DEFAULT 0 CHECK (tools IN (0, 1)),
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    -- How a program makes its pictures, as JSON. Set by the admin.
    picture_setup    TEXT,
    UNIQUE (service_id, model)
) STRICT;
INSERT INTO new_models (id, service_id, model, name, purpose, context_tokens, explicit_allowed,
    tools, enabled, picture_setup)
SELECT id, service_id, model, name, purpose, context_tokens, explicit_allowed,
    tools, enabled, picture_setup
FROM service_models;
DROP TABLE service_models;
ALTER TABLE new_models RENAME TO service_models;

-- How many parts of messages were read aloud, beside the other requests.
ALTER TABLE service_totals ADD COLUMN spoken INTEGER NOT NULL DEFAULT 0;
