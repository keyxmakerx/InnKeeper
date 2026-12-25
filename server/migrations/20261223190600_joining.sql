-- Who can make an account without an invite, and what they may do. One row.
CREATE TABLE joining (
    only_one   INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    open       INTEGER NOT NULL DEFAULT 0 CHECK (open IN (0, 1)),
    -- How many visitors there may be.
    places     INTEGER NOT NULL DEFAULT 50 CHECK (places >= 0),
    -- What each of them may store.
    storage_mb INTEGER NOT NULL DEFAULT 250 CHECK (storage_mb > 0),
    publish    INTEGER NOT NULL DEFAULT 0 CHECK (publish IN (0, 1)),
    -- Whether they may use the AI services an admin offers, and how much in a day.
    shared_ai  INTEGER NOT NULL DEFAULT 0 CHECK (shared_ai IN (0, 1)),
    tokens     INTEGER NOT NULL DEFAULT 100000 CHECK (tokens >= 0),
    pictures   INTEGER NOT NULL DEFAULT 5 CHECK (pictures >= 0)
) STRICT;
INSERT INTO joining (only_one) VALUES (1);

-- A visitor came without an invite. An admin can make anybody one, or a member.
ALTER TABLE users ADD COLUMN visitor INTEGER NOT NULL DEFAULT 0 CHECK (visitor IN (0, 1));

-- An invite that the server sent to somebody who asked for it. It works only for
-- this address, and makes a visitor.
ALTER TABLE invites ADD COLUMN email TEXT;

-- What each user may use in a day. No number means no limit. One of their own goes
-- first, then the one for visitors or the one for everyone else.
CREATE VIEW daily_limits (user_id, tokens, pictures) AS
SELECT users.id,
    CASE WHEN own_tokens.user_id IS NOT NULL THEN own_tokens.daily_tokens
        WHEN users.visitor THEN joining.tokens
        ELSE (SELECT daily_tokens FROM token_allowances WHERE user_id IS NULL) END,
    CASE WHEN own_pictures.user_id IS NOT NULL THEN own_pictures.daily_pictures
        WHEN users.visitor THEN joining.pictures
        ELSE (SELECT daily_pictures FROM picture_allowances WHERE user_id IS NULL) END
FROM users JOIN joining
    LEFT JOIN token_allowances AS own_tokens ON own_tokens.user_id = users.id
    LEFT JOIN picture_allowances AS own_pictures ON own_pictures.user_id = users.id;
