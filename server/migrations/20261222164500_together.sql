-- Several people in one story. Everything they write is locked in their browsers,
-- and the server never gets a key. Days are seconds since 1970, rounded down to
-- the day.

CREATE TABLE together_stories (
    id             BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    -- Whose storage it counts towards. NULL once that account is deleted.
    user_id        BLOB    REFERENCES users (id) ON DELETE SET NULL,
    -- The host as a player.
    host           BLOB    NOT NULL CHECK (length(host) = 16),
    -- New records have to be locked for this one.
    vault          BLOB    NOT NULL CHECK (length(vault) = 16),
    -- Somebody left or a backup came back. The host has to make a new key first.
    waiting        INTEGER NOT NULL DEFAULT 0 CHECK (waiting IN (0, 1)),
    -- NULL until it ends. It is deleted after this day.
    last_day       INTEGER,
    -- The list of players, signed by the host.
    list_number    INTEGER NOT NULL,
    list           BLOB    NOT NULL,
    -- The last number that everybody sees, and the last of the host's count of
    -- records for one player.
    latest         INTEGER NOT NULL DEFAULT 0,
    latest_private INTEGER NOT NULL DEFAULT 0,
    -- How many messages the present vault has had.
    messages       INTEGER NOT NULL DEFAULT 0,
    -- What it takes up, kept current by the triggers below.
    bytes          INTEGER NOT NULL DEFAULT 200
) STRICT;
CREATE INDEX together_stories_user ON together_stories (user_id);

CREATE TABLE together_players (
    story          BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    -- Made for this story only. The other players see no other name for them.
    id             BLOB    NOT NULL CHECK (length(id) = 16),
    -- NULL once the account is deleted, or 30 days after they left.
    user_id        BLOB    REFERENCES users (id) ON DELETE SET NULL,
    left_day       INTEGER,
    -- The account's own vault when they joined. Whoever got in without its key,
    -- such as after an emailed reset and a fresh start, can change nothing here.
    own_vault      BLOB    NOT NULL CHECK (length(own_vault) = 16),
    -- Their own count of the records that only they and the host get.
    latest_private INTEGER NOT NULL DEFAULT 0,
    -- Taken off every number that this player sees. Otherwise the first one would
    -- tell somebody who came later how much there was before.
    begins         INTEGER NOT NULL DEFAULT 0,
    bytes          INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (story, id)
) STRICT;
CREATE UNIQUE INDEX together_players_user ON together_players (user_id, story)
    WHERE left_day IS NULL AND user_id IS NOT NULL;
CREATE INDEX together_players_account ON together_players (user_id);

-- Every vault the story has had. A new key never takes an old one's place.
CREATE TABLE together_vaults (
    story  BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    vault  BLOB    NOT NULL CHECK (length(vault) = 16),
    -- The last number before it.
    begins INTEGER NOT NULL,
    PRIMARY KEY (story, vault)
) STRICT, WITHOUT ROWID;

-- Keys that the host handed to a player, locked for that player. Nobody gets what
-- is locked with any other.
CREATE TABLE together_keys (
    story  BLOB NOT NULL,
    player BLOB NOT NULL,
    vault  BLOB NOT NULL,
    blob   BLOB NOT NULL,
    PRIMARY KEY (story, player, vault),
    FOREIGN KEY (story, player) REFERENCES together_players (story, id) ON DELETE CASCADE,
    FOREIGN KEY (story, vault) REFERENCES together_vaults (story, vault) ON DELETE CASCADE
) STRICT;
CREATE INDEX together_keys_vault ON together_keys (story, vault);

CREATE TABLE together_records (
    story      BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    id         BLOB    NOT NULL CHECK (length(id) = 16),
    kind       TEXT    NOT NULL,
    -- The player who wrote it, by the session it came with.
    author     BLOB    NOT NULL,
    -- NULL: everybody gets it. Otherwise only this player and the host.
    only_for   BLOB    CHECK (length(only_for) = 16),
    version    INTEGER NOT NULL CHECK (version > 0),
    -- Which message of its vault it is. 0 for everything else.
    place      INTEGER NOT NULL,
    -- Rises with each change of the story. A record for one player takes it from
    -- that player's own count, so that nobody else notices.
    seq        INTEGER NOT NULL,
    -- The host's count of the records for one player.
    host_seq   INTEGER,
    -- The one it was first written for. NULL for a record for one player.
    vault      BLOB    CHECK (length(vault) = 16),
    removed    INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
    hash       BLOB    NOT NULL CHECK (length(hash) = 32),
    -- NULL if the author deleted all they wrote, or if it was for one player who
    -- has left.
    blob       BLOB,
    -- The host's half of a record for one player.
    host_hash  BLOB    CHECK (length(host_hash) = 32),
    host_blob  BLOB,
    PRIMARY KEY (story, id),
    CHECK ((only_for IS NULL) = (vault IS NOT NULL)),
    CHECK ((only_for IS NULL) = (host_seq IS NULL)),
    CHECK ((only_for IS NULL) = (host_hash IS NULL))
) STRICT;
CREATE UNIQUE INDEX together_records_shared ON together_records (story, seq)
    WHERE only_for IS NULL;
CREATE UNIQUE INDEX together_records_private ON together_records (story, only_for, seq)
    WHERE only_for IS NOT NULL;
CREATE UNIQUE INDEX together_records_host ON together_records (story, host_seq)
    WHERE only_for IS NOT NULL;

CREATE TABLE together_pictures (
    story  BLOB NOT NULL,
    id     BLOB NOT NULL CHECK (length(id) = 16),
    record BLOB NOT NULL,
    author BLOB NOT NULL,
    data   BLOB NOT NULL,
    PRIMARY KEY (story, id),
    FOREIGN KEY (story, record) REFERENCES together_records (story, id) ON DELETE CASCADE
) STRICT;
CREATE INDEX together_pictures_record ON together_pictures (story, record);

-- Links to join. Each is for one person.
CREATE TABLE together_links (
    id        BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    story     BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    -- SHA-256 of what a browser sends to find it.
    find_hash BLOB    NOT NULL UNIQUE CHECK (length(find_hash) = 32),
    last_day  INTEGER NOT NULL,
    blob      BLOB    NOT NULL
) STRICT;
CREATE INDEX together_links_story ON together_links (story);

-- Who asks to be let in. The first one to ask uses up the link.
CREATE TABLE together_asks (
    link      BLOB PRIMARY KEY NOT NULL REFERENCES together_links (id) ON DELETE CASCADE,
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    player    BLOB NOT NULL UNIQUE CHECK (length(player) = 16),
    own_vault BLOB NOT NULL CHECK (length(own_vault) = 16),
    blob      BLOB NOT NULL
) STRICT;
CREATE INDEX together_asks_user ON together_asks (user_id);

-- Who sent which locked message, so that a report can be believed. They stay for
-- 90 days, or until an ended story is deleted if that is sooner. Removing a message
-- or deleting an account does not remove these.
CREATE TABLE together_receipts (
    hash     BLOB    PRIMARY KEY NOT NULL CHECK (length(hash) = 32),
    -- NULL once the account is deleted.
    user_id  BLOB    REFERENCES users (id) ON DELETE SET NULL,
    -- Not a reference, because a story can go before its last day.
    story    BLOB    NOT NULL CHECK (length(story) = 16),
    -- Who they were in the story.
    player   BLOB    NOT NULL CHECK (length(player) = 16),
    -- Where the message stood. The same bytes elsewhere prove nothing.
    record   BLOB    NOT NULL CHECK (length(record) = 16),
    version  INTEGER NOT NULL,
    day      INTEGER NOT NULL,
    last_day INTEGER NOT NULL,
    -- 1: the admin has dealt with a report, so another one changes nothing, unless
    -- it brings the picture. 2: the admin had the picture too.
    closed   INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1, 2))
) STRICT;
CREATE INDEX together_receipts_story ON together_receipts (story);
CREATE INDEX together_receipts_user ON together_receipts (user_id);
CREATE INDEX together_receipts_day ON together_receipts (last_day);

-- Reported messages, until the admin closes the report. Nothing here says who
-- reported, and the message's key is not kept.
CREATE TABLE together_reports (
    id       BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    -- The same for all messages that somebody reported together.
    report   BLOB    NOT NULL CHECK (length(report) = 16),
    hash     BLOB    NOT NULL UNIQUE CHECK (length(hash) = 32),
    -- Who sent it. NULL if they have deleted their account.
    user_id  BLOB    REFERENCES users (id) ON DELETE SET NULL,
    sent_day INTEGER NOT NULL,
    day      INTEGER NOT NULL,
    -- What the admin gets to see, encrypted with the server secret.
    content  BLOB    NOT NULL,
    picture  BLOB,
    -- It was reported with a picture that there was no room for.
    left_out INTEGER NOT NULL DEFAULT 0 CHECK (left_out IN (0, 1))
) STRICT;
CREATE INDEX together_reports_user ON together_reports (user_id);
CREATE INDEX together_reports_report ON together_reports (report);

-- What records and pictures take up, for the story and for whoever wrote them.
-- Each row counts 200 bytes on top, as in a user's own store.
CREATE TRIGGER together_records_added AFTER INSERT ON together_records BEGIN
    UPDATE together_stories SET bytes = bytes + 200
        + coalesce(length(NEW.blob), 0) + coalesce(length(NEW.host_blob), 0)
    WHERE id = NEW.story;
    UPDATE together_players SET bytes = bytes + 200
        + coalesce(length(NEW.blob), 0) + coalesce(length(NEW.host_blob), 0)
    WHERE story = NEW.story AND id = NEW.author;
END;
CREATE TRIGGER together_records_changed AFTER UPDATE OF blob, host_blob ON together_records BEGIN
    UPDATE together_stories SET bytes = bytes
        + coalesce(length(NEW.blob), 0) + coalesce(length(NEW.host_blob), 0)
        - coalesce(length(OLD.blob), 0) - coalesce(length(OLD.host_blob), 0)
    WHERE id = NEW.story;
    UPDATE together_players SET bytes = bytes
        + coalesce(length(NEW.blob), 0) + coalesce(length(NEW.host_blob), 0)
        - coalesce(length(OLD.blob), 0) - coalesce(length(OLD.host_blob), 0)
    WHERE story = NEW.story AND id = NEW.author;
END;
CREATE TRIGGER together_pictures_added AFTER INSERT ON together_pictures BEGIN
    UPDATE together_stories SET bytes = bytes + 200 + length(NEW.data) WHERE id = NEW.story;
    UPDATE together_players SET bytes = bytes + 200 + length(NEW.data)
    WHERE story = NEW.story AND id = NEW.author;
END;
CREATE TRIGGER together_pictures_removed AFTER DELETE ON together_pictures BEGIN
    UPDATE together_stories SET bytes = bytes - 200 - length(OLD.data) WHERE id = OLD.story;
    UPDATE together_players SET bytes = bytes - 200 - length(OLD.data)
    WHERE story = OLD.story AND id = OLD.author;
END;

-- A story counts towards its host's storage for as long as it is here.
CREATE TRIGGER together_stories_added AFTER INSERT ON together_stories BEGIN
    INSERT INTO storage VALUES (NEW.user_id, NEW.bytes)
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER together_stories_changed AFTER UPDATE OF bytes ON together_stories BEGIN
    UPDATE storage SET bytes = bytes + NEW.bytes - OLD.bytes WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER together_stories_removed AFTER DELETE ON together_stories BEGIN
    UPDATE storage SET bytes = bytes - OLD.bytes WHERE user_id = OLD.user_id;
END;

-- Whoever leaves, is taken out or deletes the account is cut off here, whichever
-- way it happens. The story then waits for a new key. If it was the host, it ends
-- and stays readable for 30 days.
CREATE TRIGGER together_player_gone AFTER UPDATE OF user_id, left_day ON together_players
WHEN OLD.left_day IS NULL AND OLD.user_id IS NOT NULL
     AND (NEW.left_day IS NOT NULL OR NEW.user_id IS NULL)
BEGIN
    DELETE FROM together_keys WHERE story = NEW.story AND player = NEW.id;
    -- Their half of what was for them. The host keeps the other one.
    UPDATE together_records SET blob = NULL WHERE story = NEW.story AND only_for = NEW.id;
    UPDATE together_stories SET waiting = 1 WHERE id = NEW.story;
    UPDATE together_stories SET last_day = (unixepoch() / 86400 + 30) * 86400
    WHERE id = NEW.story AND host = NEW.id AND last_day IS NULL;
END;
CREATE TRIGGER together_story_ended AFTER UPDATE OF last_day ON together_stories
WHEN OLD.last_day IS NULL AND NEW.last_day IS NOT NULL
BEGIN
    DELETE FROM together_links WHERE story = NEW.id;
    UPDATE together_receipts SET last_day = NEW.last_day
    WHERE story = NEW.id AND last_day > NEW.last_day;
END;
