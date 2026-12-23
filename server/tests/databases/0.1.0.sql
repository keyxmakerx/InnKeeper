-- server secret: e71f0c9eabb35518f01c3f50935c7617838e7743e2934f893c1deec3a36463d7 made up, gitleaks:allow
-- authenticator: 6L72NDNNMNGYWGRWN22TT4LOTSIYDZFP gitleaks:allow
CREATE TABLE _sqlx_migrations (
    version BIGINT PRIMARY KEY,
    description TEXT NOT NULL,
    installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    success BOOLEAN NOT NULL,
    checksum BLOB NOT NULL,
    execution_time BIGINT NOT NULL
);
INSERT INTO _sqlx_migrations VALUES (20261221000001, 'users', '2026-12-23 19:54:02', 1, X'2B89F6C1261EE3D86B45F2F15C9F46C6CDCB65B14519326C84E377A8CD6BD9180443356277BF49652893B54F4FCE6DED', 991774);
INSERT INTO _sqlx_migrations VALUES (20261221000100, 'accounts', '2026-12-23 19:54:02', 1, X'5DFA4C015B3310BF656598515D4DA822D20C1170A5FA49D1920F8FD9B74FDEEC693E92B600FD3FD62CE30DF6181302E0', 2313821);
INSERT INTO _sqlx_migrations VALUES (20261221000200, 'admins', '2026-12-23 19:54:02', 1, X'AD399D004DC2562D6D84BF88B51FD830E428EA88DC9981EE587CDC4AE6959D1FA053B447278E5F86A90817717C0DDE1E', 1615869);
INSERT INTO _sqlx_migrations VALUES (20261221000300, 'relay', '2026-12-23 19:54:02', 1, X'D719CAD2AA338EBA517213BFDD442D25586CB932B1A3AEC0D1F2134C59CBA6CAF63D929A34FF7290F36966692C870158', 1661676);
INSERT INTO _sqlx_migrations VALUES (20261221211500, 'records', '2026-12-23 19:54:02', 1, X'9509C467BF30B94A6CC1A5AAD0C345E98D374C794F922B927AF0F0F7080C81380E52BC0875A56F38DFD3EE5CB23D6408', 2802558);
INSERT INTO _sqlx_migrations VALUES (20261221220000, 'library', '2026-12-23 19:54:02', 1, X'CAA2E44982BF25B7C3362D4C387077BAB10230D70820E10903BF863F84CC6A8F3319A1DAD8733621B2074A073A8299A7', 5164727);
INSERT INTO _sqlx_migrations VALUES (20261222002000, 'invite conflicts', '2026-12-23 19:54:02', 1, X'5F504E4C6A14A9F5256350AAD4DC3066ED9F9893745EC4857320EC0672345F9BECA298C3A5A49930B420EA6B7566E742', 2250680);
INSERT INTO _sqlx_migrations VALUES (20261222003000, 'admin notices', '2026-12-23 19:54:02', 1, X'0C57F81FD8B4F6450E234DD651C6D2A8BC0C0C0A8B5CCFDEDDD33541E291952AA6BAFA8527709AFA3A171AE99AD9C8A1', 4830101);
INSERT INTO _sqlx_migrations VALUES (20261222013000, 'invite list', '2026-12-23 19:54:02', 1, X'1F7243A3AE959FCD7EFAC4AC420555D82B320D22C035B02AFFDE0F819962729F9F74F05AB15EFD7C8D2B38F1C61D3A84', 5209128);
INSERT INTO _sqlx_migrations VALUES (20261222052900, 'second factors', '2026-12-23 19:54:02', 1, X'8D183C1264E87987FDDA56E387C4B4385471437603282E8EB2B7C4E16879ACBBFFA9D63EA8F37CA931E71A6C3E59C56B', 1105851);
INSERT INTO _sqlx_migrations VALUES (20261222052901, 'passkeys', '2026-12-23 19:54:02', 1, X'9C686E52F9C6ACE352845852E0FD2190FD124DEAA4CC619DF981260994C796AE7CE4B97C01C38802C18FBBA4CBCF21EE', 1321749);
INSERT INTO _sqlx_migrations VALUES (20261222052902, 'admin passkeys', '2026-12-23 19:54:02', 1, X'B2C59FA2DAB33953B932E1F232CB37B0BE58CF4C3714154DF10A9E21B3E050DFF1537430F7821D243045AE986CCF6AF6', 1089263);
INSERT INTO _sqlx_migrations VALUES (20261222053311, 'model purpose', '2026-12-23 19:54:02', 1, X'2872B35A08C23A2E2E42415868BF9B4A6099925DEEE8394761F506746B9E22C5680A49D71005825C40F4F01615EA49E7', 2252956);
INSERT INTO _sqlx_migrations VALUES (20261222054400, 'email', '2026-12-23 19:54:02', 1, X'C5C58837E5C41A9459B77FF78940BB77F95B120029670363C3BBB1194952FF12FC99F4892144690A95C24B3D5297DE22', 6406299);
INSERT INTO _sqlx_migrations VALUES (20261222054401, 'reset switch', '2026-12-23 19:54:02', 1, X'EDBE2CD9CD7612B5C0EA52D784256666F037BD4539071FC77A31F2C821B167B431B1F1D277C3D5D12AB87C722A0507DF', 2056168);
INSERT INTO _sqlx_migrations VALUES (20261222054623, 'pictures', '2026-12-23 19:54:02', 1, X'F5B5A39E6135BD19C45814F090BEA5F336E0618AB44BFE931DDF35C91C2D1AB1EDE3897DBBAD28E40198EA1E680FE5EF', 8318061);
INSERT INTO _sqlx_migrations VALUES (20261222060000, 'shares', '2026-12-23 19:54:02', 1, X'90A557D58F4E28174CF19C283DE1F9C340A43A01113706C4080C6AB764120FA1CC8CF6807A6E0A0515B1B6307B169327', 2053759);
INSERT INTO _sqlx_migrations VALUES (20261222071118, 'picture versions', '2026-12-23 19:54:02', 1, X'61D9F2343AE8E90B97B6DA50700029A4E46CA497A2C5D766FA8DBD3D2EC4B7DE2FDCB25341CD447229C6B5630411BEF9', 2105771);
INSERT INTO _sqlx_migrations VALUES (20261222082000, 'vaults', '2026-12-23 19:54:02', 1, X'C8E49C1F44E9CEE78FE9CAA5AC712559CA646589DD64309964CA1AFB9D0EBBE8EF87D343386B7E7573833ADF8474983C', 2905680);
INSERT INTO _sqlx_migrations VALUES (20261222145800, 'setup', '2026-12-23 19:54:02', 1, X'F28BA5A0B7CBD32C2162EBFC9A43B2EAA652CDD01C3C44CC0D9D4AF122179E5AB6A97E8E7ECB86E4D75316165DA7B725', 1251566);
INSERT INTO _sqlx_migrations VALUES (20261222150512, 'backup settings', '2026-12-23 19:54:02', 1, X'DA462379422E368D5B7BB603C8EF25DE9F1E66B14649FFEE0BF4D0E1BD7BAC9E4786CCB9CE952D72A8A79A3E758B9B73', 1234486);
INSERT INTO _sqlx_migrations VALUES (20261222164500, 'together', '2026-12-23 19:54:02', 1, X'6FEDA670E231A76DD79AAA4BF4F337045B18DB97B3D06859351636E8FA5F44633DC5F3379C44BB028397F8F550E3496F', 5695057);
INSERT INTO _sqlx_migrations VALUES (20261222182300, 'service totals', '2026-12-23 19:54:02', 1, X'6CD85002313553618E052EBC790FD899DC8354A788DE347814D72916BD415CE86A8B5568AB464BFE13AD0E82805B81BD', 905378);
INSERT INTO _sqlx_migrations VALUES (20261222203125, 'notice browser', '2026-12-23 19:54:02', 1, X'07DE57E866452AFF3F3156669CAB0ACC22B7D694ECFBFA1D1D529218A11836BCBFD842BD2949FE6190405FBAABA2CED8', 2777896);
INSERT INTO _sqlx_migrations VALUES (20261222204400, 'starting models', '2026-12-23 19:54:02', 1, X'D5CE319A305153ED84A275472794E4DFDD1B8629D4D126533FBE1F86B79991118930B710B4602307E214F74FFE124D37', 810084);
INSERT INTO _sqlx_migrations VALUES (20261222215516, 'speech', '2026-12-23 19:54:02', 1, X'0314A4BFA8315987710F72C21268623933A952723E2434ABFF6D9E33245114B2226A8881DC096FCD9A80538C183578B4', 24114387);
INSERT INTO _sqlx_migrations VALUES (20261223053500, 'admin words', '2026-12-23 19:54:02', 1, X'FFF555B376DE39BF13BE03DDB2FBE98229148F654B18E9353731451CA4984A638B52FE5781F6D13EFBB41F3EE19D4C74', 859037);
INSERT INTO _sqlx_migrations VALUES (20261223185550, 'agreements', '2026-12-23 19:54:02', 1, X'B95A3BB150F9CD1560EFB3A89F531FCAAB9107FC1D64D8E3E72435F19922D6085E15C8610A73584CCBDD0CC2E18EFBA6', 879733);
INSERT INTO _sqlx_migrations VALUES (20261223190600, 'joining', '2026-12-23 19:54:02', 1, X'D0E50ABE99562CAECEED893C120ABE2C5A2023A66832768BF17280F3DB66F6FFC9CD0D760F2C1DA38E8319C862BA0E8D', 5581642);
CREATE TABLE users (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    created_at INTEGER NOT NULL,
    disabled   INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))
, email TEXT, vault BLOB CHECK (length(vault) = 16), email_confirmed_at INTEGER, reset_at INTEGER, email_reset INTEGER NOT NULL DEFAULT 1 CHECK (email_reset IN (0, 1)), fresh_at INTEGER, visitor INTEGER NOT NULL DEFAULT 0 CHECK (visitor IN (0, 1))) STRICT;
INSERT INTO users VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', 1798055642, 0, 'maren@inn.example', X'BCCBE00DF15C46E09A8695561F6C29DE', NULL, NULL, 1, NULL, 0);
CREATE TABLE passwords (
    user_id  BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kdf      INTEGER NOT NULL,
    salt     BLOB    NOT NULL CHECK (length(salt) = 16),
    verifier BLOB    NOT NULL CHECK (length(verifier) = 32)
) STRICT;
INSERT INTO passwords VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', 1, X'07070707070707070707070707070707', X'138D4F2DEAE23B6E8FEC0173BC8390CCD896C3287B83D7CF8840AAF7D9E5685A');
CREATE TABLE wrapped_keys (
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id         BLOB    NOT NULL CHECK (length(id) = 16),
    vault      BLOB    NOT NULL CHECK (length(vault) = 16),
    kind       TEXT    NOT NULL CHECK (kind IN ('password', 'passkey', 'recovery')),
    blob       BLOB    NOT NULL,
    created_at INTEGER NOT NULL, replaced_at INTEGER,
    PRIMARY KEY (user_id, id)
) STRICT;
INSERT INTO wrapped_keys VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', X'B0612B261394474489EE577BC505485E', X'BCCBE00DF15C46E09A8695561F6C29DE', 'password', X'0202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202020202', 1798055642, NULL);
INSERT INTO wrapped_keys VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', X'0A498E847FC84C84B178B357F4AC756C', X'BCCBE00DF15C46E09A8695561F6C29DE', 'recovery', X'0303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303030303', 1798055642, NULL);
CREATE TABLE sessions (
    token_hash   BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    id           BLOB    NOT NULL UNIQUE CHECK (length(id) = 16),
    user_id      BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    -- When the person last proved who they are.
    confirmed_at INTEGER NOT NULL,
    trusted      INTEGER NOT NULL CHECK (trusted IN (0, 1)),
    -- The vault key wrapped by a key that only that browser holds.
    session_key  BLOB,
    session_key_vault BLOB, notices_seen INTEGER NOT NULL DEFAULT 0,
    CHECK ((session_key IS NULL) = (session_key_vault IS NULL))
) STRICT;
INSERT INTO sessions VALUES (X'A2A248CE9CD9AA2EC3A555E18B24688BD96A46AEB96F9A10CC63FE95FE9124DF', X'5B02447E55172F072A13EE026C56BD0D', X'B5E3B443D81FAB5F3FB2182A97B994EE', 1798055642, 1798055642, 1798055642, 0, NULL, NULL, 0);
CREATE TABLE admins (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    created_at INTEGER NOT NULL,
    email      TEXT    NOT NULL UNIQUE,
    salt       BLOB    NOT NULL CHECK (length(salt) = 16),
    verifier   BLOB    NOT NULL CHECK (length(verifier) = 32),
    -- The authenticator secret, encrypted with the server secret.
    totp       BLOB    NOT NULL,
    -- The time step of the last code used. Each code works once.
    totp_step  INTEGER NOT NULL
) STRICT;
INSERT INTO admins VALUES (X'4515F3B139BD7F96086C22A6DC0D9A69', 1798055642, 'desk@inn.example', X'CA1495806E64B06DE73A60CF95FD3865', X'83DDF81FCDD7BB1221251F1925E7CB1333DE4A77E35EB02423BDDC1DA10A7EDE', X'466F383BA9EF35E1AF1FFBB1F38B7C7C5E7FF0158E26DBC2809C7D9B4E9CB98228D93B53A8C1ADF0BAAA7A1CA4BB98D0', 0);
CREATE TABLE admin_sessions (
    token_hash   BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    id           BLOB    NOT NULL UNIQUE CHECK (length(id) = 16),
    admin_id     BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    confirmed_at INTEGER NOT NULL
) STRICT;
INSERT INTO admin_sessions VALUES (X'3A00D1F690C7924327F38CBE32B7047E81CE1D32B6090D748F3E0BF80B01988B', X'AE5454D699A3B26832B9CB90ED4BF35E', X'4515F3B139BD7F96086C22A6DC0D9A69', 1798055642, 1798055642, 1798055642);
CREATE TABLE admin_setup (
    only_one   INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    token_hash BLOB    NOT NULL CHECK (length(token_hash) = 32),
    expires_at INTEGER NOT NULL,
    totp       BLOB    NOT NULL
) STRICT;
CREATE TABLE token_usage (
    user_id       BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day           INTEGER NOT NULL,
    input_tokens  INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
) STRICT, WITHOUT ROWID;
CREATE TABLE token_allowances (
    user_id      BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    daily_tokens INTEGER CHECK (daily_tokens >= 0)
) STRICT;
CREATE TABLE records (
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id         BLOB    NOT NULL CHECK (length(id) = 16),
    collection TEXT    NOT NULL,
    parent_id  BLOB    CHECK (length(parent_id) = 16),
    version    INTEGER NOT NULL CHECK (version > 0),
    -- Rises with each change by this user. The next value comes from the highest
    -- one present, so the newest row of a user must never be pruned.
    seq        INTEGER NOT NULL,
    -- The `seq` the record was created with. Pages follow it, so that editing an
    -- old message does not move it to the end of the chat.
    position   INTEGER NOT NULL,
    -- NULL once deleted. The row stays, so that other devices learn of it.
    blob       BLOB,
    -- Rounded down to the day: the server has no need to know more.
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
) STRICT;
INSERT INTO records VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', X'9402810D69FD4A3C84D50AD530A44380', 'chats', NULL, 1, 1, 1, X'3131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131', 0);
CREATE TABLE blobs (
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id        BLOB NOT NULL CHECK (length(id) = 16),
    record_id BLOB NOT NULL CHECK (length(record_id) = 16),
    data      BLOB NOT NULL, record_version INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE
) STRICT;
INSERT INTO blobs VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', X'677C2D129B034F65BE4E4B74F27EE7FF', X'9402810D69FD4A3C84D50AD530A44380', X'3131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131313131', 1);
CREATE TABLE storage (
    user_id BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bytes   INTEGER NOT NULL
) STRICT;
INSERT INTO storage VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', 1396);
CREATE TABLE library_creators (
    id       BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id  BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    -- What makes two names the same.
    name_key TEXT NOT NULL UNIQUE,
    renamed_at INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO library_creators VALUES (X'00000000000000000000000000000000', X'B5E3B443D81FAB5F3FB2182A97B994EE', 'Maren', 'maren', 0);
CREATE TABLE library_old_names (
    name_key TEXT    PRIMARY KEY NOT NULL,
    user_id  BLOB    REFERENCES users (id) ON DELETE SET NULL,
    -- Seconds since 1970, rounded down to the day.
    until    INTEGER NOT NULL
) STRICT;
CREATE TABLE library_items (
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    creator_id BLOB    NOT NULL REFERENCES library_creators (id) ON DELETE CASCADE,
    -- Rises with each change to the catalogue.
    seq        INTEGER NOT NULL UNIQUE,
    kind       TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    summary    TEXT    NOT NULL,
    tags       TEXT    NOT NULL,
    -- What the creator chose. Readers see it together with any correction.
    level      TEXT    NOT NULL,
    themes     TEXT    NOT NULL,
    picture    BLOB    CHECK (length(picture) = 16),
    -- Every picture of the item, in the order its text counts them.
    pictures   TEXT    NOT NULL,
    revision   INTEGER NOT NULL CHECK (revision > 0),
    -- The newest text only. An update overwrites the one before.
    story      TEXT    NOT NULL
) STRICT;
INSERT INTO library_items VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', 1, 'character', 'Orla', 'Keeps the ferry.', '[]', 'sfw', '[]', X'00000000000000000000000000000000', '[]', 1, '{}');
CREATE TABLE library_corrections (
    item_id BLOB PRIMARY KEY NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    level   TEXT,
    themes  TEXT NOT NULL
) STRICT;
CREATE TABLE library_settings (highest_level TEXT NOT NULL) STRICT;
INSERT INTO library_settings VALUES ('edge');
CREATE TABLE library_revisions (
    item_id BLOB    NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    number  INTEGER NOT NULL,
    note    TEXT    NOT NULL,
    day     INTEGER NOT NULL,
    PRIMARY KEY (item_id, number)
) STRICT;
INSERT INTO library_revisions VALUES (X'00000000000000000000000000000000', 1, 'First', 20000);
CREATE TABLE library_pictures (
    id          BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id     BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- NULL until an item uses it. The server deletes unused ones after a day.
    item_id     BLOB    REFERENCES library_items (id) ON DELETE CASCADE,
    uploaded_at INTEGER NOT NULL,
    format      TEXT    NOT NULL,
    data        BLOB    NOT NULL
) STRICT;
INSERT INTO library_pictures VALUES (X'00000000000000000000000000000000', X'B5E3B443D81FAB5F3FB2182A97B994EE', X'00000000000000000000000000000000', 0, 'webp', X'31');
CREATE TABLE library_clock (seq INTEGER NOT NULL) STRICT;
INSERT INTO library_clock VALUES (1);
CREATE TABLE library_gone (
    seq INTEGER PRIMARY KEY NOT NULL,
    id  BLOB    NOT NULL CHECK (length(id) = 16)
) STRICT;
CREATE TABLE library_reports (
    item_id  BLOB NOT NULL REFERENCES library_items (id) ON DELETE CASCADE,
    reporter BLOB NOT NULL CHECK (length(reporter) = 32),
    reason   TEXT NOT NULL,
    PRIMARY KEY (item_id, reporter)
) STRICT;
CREATE TABLE library_taken_down (
    item_id BLOB    PRIMARY KEY NOT NULL CHECK (length(item_id) = 16),
    user_id BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason  TEXT    NOT NULL,
    day     INTEGER NOT NULL
) STRICT;
CREATE TABLE library_withdrawn (
    item_id   BLOB    PRIMARY KEY NOT NULL CHECK (length(item_id) = 16),
    user_id   BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- How many open reports gave each reason, as JSON.
    reasons   TEXT    NOT NULL,
    corrected INTEGER NOT NULL CHECK (corrected IN (0, 1)),
    level     TEXT,
    day       INTEGER NOT NULL
) STRICT;
CREATE TABLE library_stopped (
    user_id BLOB PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE
) STRICT;
CREATE TABLE library_activity (
    user_id BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day     INTEGER NOT NULL,
    changes INTEGER NOT NULL
) STRICT;
CREATE TABLE "admin_notices" (
    id         INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    admin_id   BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE "invites" (
    token_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    expires_at INTEGER NOT NULL,
    conflicts  INTEGER NOT NULL DEFAULT 0,
    id         BLOB    NOT NULL UNIQUE DEFAULT (randomblob(16)) CHECK (length(id) = 16),
    note       TEXT    NOT NULL DEFAULT ''
, email TEXT) STRICT;
CREATE TABLE authenticators (
    user_id   BLOB    PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The authenticator secret, encrypted with the server secret.
    totp      BLOB    NOT NULL,
    -- The time step of the last code used. Each code works once.
    totp_step INTEGER NOT NULL
) STRICT;
CREATE TABLE backup_codes (
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    code_hash BLOB NOT NULL CHECK (length(code_hash) = 32),
    PRIMARY KEY (user_id, code_hash)
) STRICT;
CREATE TABLE passkeys (
    id            BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id       BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credential_id BLOB    NOT NULL UNIQUE,
    -- The public key and counter, in the form webauthn-rs uses.
    data          BLOB    NOT NULL,
    -- The wrapped key this passkey opens. None: it signs in but cannot unlock.
    key_id        BLOB    CHECK (length(key_id) = 16),
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER,
    FOREIGN KEY (user_id, key_id) REFERENCES wrapped_keys (user_id, id)
) STRICT;
CREATE TABLE admin_passkeys (
    id            BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    admin_id      BLOB    NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
    credential_id BLOB    NOT NULL UNIQUE,
    data          BLOB    NOT NULL,
    created_at    INTEGER NOT NULL,
    last_used_at  INTEGER
) STRICT;
CREATE TABLE mail_settings (
    only_one INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    host     TEXT    NOT NULL,
    port     INTEGER NOT NULL,
    security TEXT    NOT NULL CHECK (security IN ('tls', 'start_tls', 'none')),
    username TEXT,
    -- Encrypted with the server secret.
    password BLOB,
    sender   TEXT    NOT NULL
) STRICT;
CREATE TABLE email_links (
    token_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(token_hash) = 32),
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    purpose    TEXT    NOT NULL CHECK (purpose IN ('confirm', 'reset')),
    -- Where it was sent.
    email      TEXT    NOT NULL,
    -- The session that asked, and the only one in which a link that confirms an
    -- address works. No foreign key: the links of a day are counted, also those
    -- whose session has ended.
    session_id BLOB CHECK ((session_id IS NULL) = (purpose = 'reset')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE notices (
    id         INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
, browser TEXT) STRICT;
CREATE TABLE "services" (
    id         BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (
        kind IN ('openai_compatible', 'anthropic', 'gemini', 'automatic1111', 'comfyui')
    ),
    base_url   TEXT NOT NULL,
    sealed_key BLOB
) STRICT;
INSERT INTO services VALUES (X'031799EDF7694FF2B3BEC7817B01D18A', 'Home server', 'openai_compatible', 'http://127.0.0.1:9/v1', X'01946F65A986CA4AACB5F6A1AF99818CF13CADEE872599F1F42FCE1097B890331311');
CREATE TABLE "service_models" (
    id               BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    service_id       BLOB    NOT NULL REFERENCES "services" (id) ON DELETE CASCADE,
    model            TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    context_tokens   INTEGER,
    explicit_allowed INTEGER NOT NULL DEFAULT 0 CHECK (explicit_allowed IN (0, 1)),
    tools            INTEGER NOT NULL DEFAULT 0 CHECK (tools IN (0, 1)),
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    -- How a program makes its pictures, as JSON. Set by the admin.
    picture_setup    TEXT, purpose TEXT NOT NULL DEFAULT 'chat'
    CHECK (purpose IN ('chat', 'decisions', 'pictures', 'speech')),
    UNIQUE (service_id, model)
) STRICT;
INSERT INTO service_models VALUES (X'209CDBD00E664D868BA1570B32FC0465', X'031799EDF7694FF2B3BEC7817B01D18A', 'small', 'The small', 8192, 1, 1, 1, NULL, 'chat');
CREATE TABLE picture_usage (
    user_id  BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day      INTEGER NOT NULL,
    pictures INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
) STRICT, WITHOUT ROWID;
CREATE TABLE picture_allowances (
    user_id        BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    daily_pictures INTEGER CHECK (daily_pictures >= 0)
) STRICT;
CREATE TABLE shares (
    -- For the sender, to stop it. Never in the link.
    id         BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    user_id    BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- SHA-256 of what a receiver sends to fetch the copy.
    find_hash  BLOB    NOT NULL UNIQUE CHECK (length(find_hash) = 32),
    -- SHA-256 of the encrypted copy.
    copy_hash  BLOB    NOT NULL UNIQUE CHECK (length(copy_hash) = 32),
    last_day   INTEGER NOT NULL,
    -- SHA-256 of the token that opened it. NULL until then.
    token_hash BLOB    CHECK (length(token_hash) = 32),
    -- NULL once the receiver has it.
    data       BLOB,
    CHECK (data IS NOT NULL OR token_hash IS NOT NULL)
) STRICT;
CREATE TABLE share_receipts (
    copy_hash BLOB    PRIMARY KEY NOT NULL CHECK (length(copy_hash) = 32),
    -- The sender. NULL if they have deleted their account.
    user_id   BLOB    REFERENCES users (id) ON DELETE SET NULL,
    size      INTEGER NOT NULL,
    last_day  INTEGER NOT NULL,
    -- The admin has dealt with a report, so another one changes nothing.
    closed    INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1))
) STRICT;
CREATE TABLE share_reports (
    id        BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    copy_hash BLOB    NOT NULL UNIQUE CHECK (length(copy_hash) = 32),
    -- The sender. NULL if they have deleted their account.
    user_id   BLOB    REFERENCES users (id) ON DELETE SET NULL,
    day       INTEGER NOT NULL,
    size      INTEGER NOT NULL,
    -- The secret from the link, encrypted with the server secret.
    secret    BLOB    NOT NULL,
    data      BLOB    NOT NULL
) STRICT;
CREATE TABLE share_stopped (
    user_id BLOB PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE
) STRICT;
CREATE TABLE vaults (
    user_id BLOB    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    vault   BLOB    NOT NULL CHECK (length(vault) = 16),
    -- A keyed hash of a value that only the vault's key gives. Null for a vault
    -- from before this table: nobody can ever show that they hold its key.
    proof   BLOB    CHECK (length(proof) = 32),
    -- When another vault took its place, or when this one was made ready for a
    -- change of the lock. Null: in use.
    left_at INTEGER,
    -- The session that made it ready. Null once it has been in use.
    prepared_by BLOB CHECK (length(prepared_by) = 16),
    CHECK (prepared_by IS NULL OR left_at IS NOT NULL),
    PRIMARY KEY (user_id, vault)
) STRICT, WITHOUT ROWID;
INSERT INTO vaults VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', X'BCCBE00DF15C46E09A8695561F6C29DE', X'9A09BBA425988E673EFF2590D55B21D752591B3E7C287071633545749A683B17', NULL, NULL);
CREATE TABLE shown_vaults (
    session_id BLOB NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    vault      BLOB NOT NULL CHECK (length(vault) = 16),
    PRIMARY KEY (session_id, vault)
) STRICT, WITHOUT ROWID;
INSERT INTO shown_vaults VALUES (X'5B02447E55172F072A13EE026C56BD0D', X'BCCBE00DF15C46E09A8695561F6C29DE');
CREATE TABLE server_setup (
    only_one INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    done_at  INTEGER NOT NULL,
    -- The address it was set up at, which is the app's unless the settings name
    -- another. None if it was set up before this was kept.
    origin   TEXT
) STRICT;
CREATE TABLE backup_settings (
    only_one  INTEGER PRIMARY KEY NOT NULL CHECK (only_one = 1),
    nightly   INTEGER NOT NULL CHECK (nightly IN (0, 1)),
    -- UTC.
    hour      INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
    keep_days INTEGER NOT NULL CHECK (keep_days BETWEEN 1 AND 365),
    -- Locks a copy, and cannot open it. Belongs to the restore code.
    public    BLOB    NOT NULL CHECK (length(public) = 32)
) STRICT;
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
INSERT INTO together_stories VALUES (X'00000000000000000000000000000000', X'B5E3B443D81FAB5F3FB2182A97B994EE', X'00000000000000000000000000000000', X'00000000000000000000000000000000', 0, NULL, 1, X'31', 1, 0, 1, 602);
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
INSERT INTO together_players VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'B5E3B443D81FAB5F3FB2182A97B994EE', NULL, X'BCCBE00DF15C46E09A8695561F6C29DE', 0, 0, 402);
CREATE TABLE together_vaults (
    story  BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    vault  BLOB    NOT NULL CHECK (length(vault) = 16),
    -- The last number before it.
    begins INTEGER NOT NULL,
    PRIMARY KEY (story, vault)
) STRICT, WITHOUT ROWID;
INSERT INTO together_vaults VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', 0);
CREATE TABLE together_keys (
    story  BLOB NOT NULL,
    player BLOB NOT NULL,
    vault  BLOB NOT NULL,
    blob   BLOB NOT NULL,
    PRIMARY KEY (story, player, vault),
    FOREIGN KEY (story, player) REFERENCES together_players (story, id) ON DELETE CASCADE,
    FOREIGN KEY (story, vault) REFERENCES together_vaults (story, vault) ON DELETE CASCADE
) STRICT;
INSERT INTO together_keys VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'31');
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
INSERT INTO together_records VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', 'message', X'00000000000000000000000000000000', NULL, 1, 1, 1, NULL, X'00000000000000000000000000000000', 0, X'0000000000000000000000000000000000000000000000000000000000000000', X'31', NULL, NULL);
CREATE TABLE together_pictures (
    story  BLOB NOT NULL,
    id     BLOB NOT NULL CHECK (length(id) = 16),
    record BLOB NOT NULL,
    author BLOB NOT NULL,
    data   BLOB NOT NULL,
    PRIMARY KEY (story, id),
    FOREIGN KEY (story, record) REFERENCES together_records (story, id) ON DELETE CASCADE
) STRICT;
INSERT INTO together_pictures VALUES (X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'00000000000000000000000000000000', X'31');
CREATE TABLE together_links (
    id        BLOB    PRIMARY KEY NOT NULL CHECK (length(id) = 16),
    story     BLOB    NOT NULL REFERENCES together_stories (id) ON DELETE CASCADE,
    -- SHA-256 of what a browser sends to find it.
    find_hash BLOB    NOT NULL UNIQUE CHECK (length(find_hash) = 32),
    last_day  INTEGER NOT NULL,
    blob      BLOB    NOT NULL
) STRICT;
CREATE TABLE together_asks (
    link      BLOB PRIMARY KEY NOT NULL REFERENCES together_links (id) ON DELETE CASCADE,
    user_id   BLOB NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    player    BLOB NOT NULL UNIQUE CHECK (length(player) = 16),
    own_vault BLOB NOT NULL CHECK (length(own_vault) = 16),
    blob      BLOB NOT NULL
) STRICT;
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
CREATE TABLE service_totals (
    service_id BLOB    NOT NULL REFERENCES services (id) ON DELETE CASCADE,
    week       INTEGER NOT NULL,
    requests   INTEGER NOT NULL, spoken INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (service_id, week)
) STRICT, WITHOUT ROWID;
CREATE TABLE starting_models (
    job      TEXT PRIMARY KEY NOT NULL,
    model_id BLOB NOT NULL REFERENCES service_models (id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE admin_words (
    hash    BLOB PRIMARY KEY NOT NULL CHECK (length(hash) = 32),
    used_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE agreements (
    user_id   BLOB UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    admin_id  BLOB UNIQUE REFERENCES admins (id) ON DELETE CASCADE,
    version   INTEGER NOT NULL,
    agreed_at INTEGER NOT NULL,
    CHECK ((user_id IS NULL) <> (admin_id IS NULL))
) STRICT;
INSERT INTO agreements VALUES (X'B5E3B443D81FAB5F3FB2182A97B994EE', NULL, 1, 1798055642);
INSERT INTO agreements VALUES (NULL, X'4515F3B139BD7F96086C22A6DC0D9A69', 1, 1798055642);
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
INSERT INTO joining VALUES (1, 0, 50, 250, 0, 0, 100000, 5);
CREATE UNIQUE INDEX users_email ON users (email);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE UNIQUE INDEX token_allowances_default
    ON token_allowances (user_id IS NULL) WHERE user_id IS NULL;
CREATE UNIQUE INDEX records_by_change ON records (user_id, seq);
CREATE INDEX records_by_place ON records (user_id, collection, parent_id, position);
CREATE INDEX records_by_parent ON records (user_id, parent_id);
CREATE INDEX blobs_by_record ON blobs (user_id, record_id);
CREATE TRIGGER records_added AFTER INSERT ON records BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + coalesce(length(NEW.blob), 0))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER records_changed AFTER UPDATE OF blob ON records BEGIN
    UPDATE storage
    SET bytes = bytes + coalesce(length(NEW.blob), 0) - coalesce(length(OLD.blob), 0)
    WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER records_removed AFTER DELETE ON records BEGIN
    UPDATE storage SET bytes = bytes - 200 - coalesce(length(OLD.blob), 0)
    WHERE user_id = OLD.user_id;
END;
CREATE TRIGGER blobs_added AFTER INSERT ON blobs BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + length(NEW.data))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER blobs_removed AFTER DELETE ON blobs BEGIN
    UPDATE storage SET bytes = bytes - 200 - length(OLD.data)
    WHERE user_id = OLD.user_id;
END;
CREATE INDEX library_creators_user ON library_creators (user_id);
CREATE INDEX library_old_names_user ON library_old_names (user_id);
CREATE TRIGGER library_name_changed AFTER UPDATE OF name_key ON library_creators
WHEN OLD.name_key <> NEW.name_key BEGIN
    INSERT OR REPLACE INTO library_old_names
    VALUES (OLD.name_key, OLD.user_id, unixepoch() / 86400 * 86400 + 7776000);
END;
CREATE TRIGGER library_name_dropped AFTER DELETE ON library_creators BEGIN
    INSERT OR REPLACE INTO library_old_names
    -- No user is found if it is the account that is being deleted.
    VALUES (OLD.name_key, (SELECT id FROM users WHERE id = OLD.user_id),
            unixepoch() / 86400 * 86400 + 7776000);
END;
CREATE INDEX library_items_creator ON library_items (creator_id);
CREATE INDEX library_pictures_user ON library_pictures (user_id);
CREATE INDEX library_pictures_item ON library_pictures (item_id);
CREATE TRIGGER library_item_left AFTER DELETE ON library_items BEGIN
    UPDATE library_clock SET seq = seq + 1;
    INSERT INTO library_gone SELECT seq, OLD.id FROM library_clock;
END;
CREATE INDEX library_taken_down_user ON library_taken_down (user_id);
CREATE INDEX library_withdrawn_user ON library_withdrawn (user_id);
CREATE INDEX admin_notices_admin ON admin_notices (admin_id);
CREATE INDEX passkeys_user ON passkeys (user_id);
CREATE INDEX admin_passkeys_admin ON admin_passkeys (admin_id);
CREATE INDEX email_links_user ON email_links (user_id, purpose);
CREATE INDEX notices_user ON notices (user_id);
CREATE UNIQUE INDEX picture_allowances_default
    ON picture_allowances (user_id IS NULL) WHERE user_id IS NULL;
CREATE INDEX shares_user ON shares (user_id);
CREATE INDEX share_receipts_user ON share_receipts (user_id);
CREATE INDEX share_reports_user ON share_reports (user_id);
CREATE TRIGGER shares_added AFTER INSERT ON shares BEGIN
    INSERT INTO storage VALUES (NEW.user_id, 200 + coalesce(length(NEW.data), 0))
    ON CONFLICT DO UPDATE SET bytes = bytes + excluded.bytes;
END;
CREATE TRIGGER shares_changed AFTER UPDATE OF data ON shares BEGIN
    UPDATE storage
    SET bytes = bytes + coalesce(length(NEW.data), 0) - coalesce(length(OLD.data), 0)
    WHERE user_id = NEW.user_id;
END;
CREATE TRIGGER shares_removed AFTER DELETE ON shares BEGIN
    UPDATE storage SET bytes = bytes - 200 - coalesce(length(OLD.data), 0)
    WHERE user_id = OLD.user_id;
END;
CREATE INDEX together_stories_user ON together_stories (user_id);
CREATE UNIQUE INDEX together_players_user ON together_players (user_id, story)
    WHERE left_day IS NULL AND user_id IS NOT NULL;
CREATE INDEX together_players_account ON together_players (user_id);
CREATE INDEX together_keys_vault ON together_keys (story, vault);
CREATE UNIQUE INDEX together_records_shared ON together_records (story, seq)
    WHERE only_for IS NULL;
CREATE UNIQUE INDEX together_records_private ON together_records (story, only_for, seq)
    WHERE only_for IS NOT NULL;
CREATE UNIQUE INDEX together_records_host ON together_records (story, host_seq)
    WHERE only_for IS NOT NULL;
CREATE INDEX together_pictures_record ON together_pictures (story, record);
CREATE INDEX together_links_story ON together_links (story);
CREATE INDEX together_asks_user ON together_asks (user_id);
CREATE INDEX together_receipts_story ON together_receipts (story);
CREATE INDEX together_receipts_user ON together_receipts (user_id);
CREATE INDEX together_receipts_day ON together_receipts (last_day);
CREATE INDEX together_reports_user ON together_reports (user_id);
CREATE INDEX together_reports_report ON together_reports (report);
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
