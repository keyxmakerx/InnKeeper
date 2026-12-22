-- Services that make pictures. SQLite cannot change a CHECK, so both tables are
-- made anew. The models go first, or dropping the services would take them along.
CREATE TABLE new_services (
    id         BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (
        kind IN ('openai_compatible', 'anthropic', 'gemini', 'automatic1111', 'comfyui')
    ),
    base_url   TEXT NOT NULL,
    sealed_key BLOB
) STRICT;
INSERT INTO new_services SELECT id, name, kind, base_url, sealed_key FROM services;

CREATE TABLE new_models (
    id               BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    service_id       BLOB    NOT NULL REFERENCES new_services (id) ON DELETE CASCADE,
    model            TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    purpose          TEXT    NOT NULL CHECK (purpose IN ('chat', 'decisions', 'pictures')),
    context_tokens   INTEGER,
    explicit_allowed INTEGER NOT NULL DEFAULT 0 CHECK (explicit_allowed IN (0, 1)),
    tools            INTEGER NOT NULL DEFAULT 0 CHECK (tools IN (0, 1)),
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    -- How a program makes its pictures, as JSON. Set by the admin.
    picture_setup    TEXT,
    UNIQUE (service_id, model)
) STRICT;
INSERT INTO new_models
SELECT id, service_id, model, name, purpose, context_tokens, explicit_allowed, tools, enabled, NULL
FROM service_models;

DROP TABLE service_models;
DROP TABLE services;
ALTER TABLE new_services RENAME TO services;
ALTER TABLE new_models RENAME TO service_models;

-- How many pictures a user asked for on a day (days since 1970, UTC).
CREATE TABLE picture_usage (
    user_id  BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day      INTEGER NOT NULL,
    pictures INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
) STRICT, WITHOUT ROWID;

-- How many a user may ask for in a day. Read like token_allowances.
CREATE TABLE picture_allowances (
    user_id        BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    daily_pictures INTEGER CHECK (daily_pictures >= 0)
) STRICT;
CREATE UNIQUE INDEX picture_allowances_default
    ON picture_allowances (user_id IS NULL) WHERE user_id IS NULL;
