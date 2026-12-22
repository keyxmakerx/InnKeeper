-- AI services the admin offers to everyone. Nothing here comes from a user's
-- writing. The key is encrypted with the server secret (src/relay/seal.rs).
CREATE TABLE services (
    id         BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('openai_compatible', 'anthropic', 'gemini')),
    base_url   TEXT NOT NULL,
    sealed_key BLOB
) STRICT;

CREATE TABLE service_models (
    id               BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    service_id       BLOB    NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    model            TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    context_tokens   INTEGER,
    explicit_allowed INTEGER NOT NULL DEFAULT 0 CHECK (explicit_allowed IN (0, 1)),
    tools            INTEGER NOT NULL DEFAULT 0 CHECK (tools IN (0, 1)),
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    UNIQUE (service_id, model)
) STRICT;

-- One total per user and day (days since 1970, UTC). No times and no models.
CREATE TABLE token_usage (
    user_id       BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day           INTEGER NOT NULL,
    input_tokens  INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
) STRICT, WITHOUT ROWID;

-- How many tokens a user may spend in a day. The row without a user is the
-- default for everyone. No row, or no number, means no limit.
CREATE TABLE token_allowances (
    user_id      BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    daily_tokens INTEGER CHECK (daily_tokens >= 0)
) STRICT;
CREATE UNIQUE INDEX token_allowances_default
    ON token_allowances (user_id IS NULL) WHERE user_id IS NULL;
