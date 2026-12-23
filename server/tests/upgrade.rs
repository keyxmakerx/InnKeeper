//! A database of an older version opens in this one with everything in it.
//!
//! `databases/` holds one for each version that may still be out there. Before
//! a release, add its database with
//! `cargo test -p innkeeper-server --test upgrade -- --ignored`, and never
//! change one that is there. A failure here means that people lose data when
//! they update: write a new migration instead of changing an old one.

#![allow(clippy::disallowed_methods)]

#[allow(dead_code)]
mod common;

use std::{fmt::Write, fs, path::Path};

use common::{
    ADMIN_PASSWORD, Browser, Inn, inn, inn_in, service::model, service::settings, set_up_admin,
    sign_up_body, totp,
};
use inn_protocol::ProviderKind;
use innkeeper_server::{auth::invites, backup, db, relay::services};
use serde_json::json;
use sqlx::{AssertSqlSafe, Connection, Executor, SqliteConnection, SqlitePool};
use uuid::Uuid;

const EMAIL: &str = "maren@inn.example";
const DESK: &str = "desk@inn.example";
const BLOB: [u8; 197] = [0x31; 197];

/// First lines of a stored database, before its SQL.
const SECRET: &str = "-- server secret: ";
const TOTP: &str = "-- authenticator: ";

/// A published character with a picture, and a story with others in it. The
/// tables stand here in the order in which they refer to each other.
const SHARED: &str = "
    INSERT INTO library_creators (id, user_id, name, name_key)
        SELECT zeroblob(16), id, 'Maren', 'maren' FROM users;
    INSERT INTO library_items VALUES (zeroblob(16), zeroblob(16), 1, 'character', 'Orla',
        'Keeps the ferry.', '[]', 'sfw', '[]', zeroblob(16), '[]', 1, '{}');
    INSERT INTO library_revisions VALUES (zeroblob(16), 1, 'First', 20000);
    INSERT INTO library_pictures (id, user_id, item_id, uploaded_at, format, data)
        SELECT zeroblob(16), id, zeroblob(16), 0, 'webp', x'31' FROM users;
    UPDATE library_clock SET seq = 1;
    INSERT INTO together_stories (id, user_id, host, vault, list_number, list, latest, messages)
        SELECT zeroblob(16), id, zeroblob(16), zeroblob(16), 1, x'31', 1, 1 FROM users;
    INSERT INTO together_players (story, id, user_id, own_vault)
        SELECT zeroblob(16), zeroblob(16), id, vault FROM users;
    INSERT INTO together_vaults VALUES (zeroblob(16), zeroblob(16), 0);
    INSERT INTO together_keys VALUES (zeroblob(16), zeroblob(16), zeroblob(16), x'31');
    INSERT INTO together_records (story, id, kind, author, version, place, seq, vault, hash, blob)
        VALUES (zeroblob(16), zeroblob(16), 'message', zeroblob(16), 1, 1, 1, zeroblob(16),
            zeroblob(32), x'31');
    INSERT INTO together_pictures
        VALUES (zeroblob(16), zeroblob(16), zeroblob(16), zeroblob(16), x'31');
";
/// What an update must not lose a single row of. A migration that makes a table
/// anew can empty the ones that refer to it.
const KEPT: [&str; 14] = [
    "users",
    "wrapped_keys",
    "records",
    "blobs",
    "library_creators",
    "library_items",
    "library_revisions",
    "library_pictures",
    "together_stories",
    "together_players",
    "together_vaults",
    "together_keys",
    "together_records",
    "together_pictures",
];

#[tokio::test]
#[expect(clippy::print_stdout, reason = "shown only on failure, names the file")]
async fn databases_of_older_versions_open_in_this_one() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/databases");
    let mut tried = 0;
    for file in fs::read_dir(folder).unwrap() {
        let file = file.unwrap().path();
        let stored = fs::read_to_string(&file).unwrap();
        println!("{}", file.display());
        for brought_back in [false, true] {
            opens(&stored, brought_back).await;
        }
        tried += 1;
    }
    assert!(tried > 0);
}

async fn opens(stored: &str, brought_back: bool) {
    let line = |start| {
        let found = stored.lines().find_map(|line| line.strip_prefix(start));
        let value = found.and_then(|line| line.split(' ').next());
        value.unwrap().to_owned()
    };
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    fs::create_dir_all(&data).unwrap();
    let secret: Uuid = line(SECRET)[..32].parse().unwrap();
    let rest: Uuid = line(SECRET)[32..].parse().unwrap();
    let secret = [secret.into_bytes(), rest.into_bytes()].concat();
    fs::write(data.join("server.secret"), &secret).unwrap();

    let old = if brought_back {
        dir.path().join("old.db")
    } else {
        db::file(&data)
    };
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(&old)
        .foreign_keys(false)
        .create_if_missing(true);
    let mut writing = SqliteConnection::connect_with(&options).await.unwrap();
    writing
        .execute(AssertSqlSafe(stored.to_owned()))
        .await
        .unwrap();
    writing.close().await.unwrap();
    if brought_back {
        let mut copy = fs::File::open(&old).unwrap();
        backup::restore(&data, &data.join("server.secret"), &mut copy, false)
            .await
            .unwrap();
    }

    let upgraded = inn_in(dir, true).await;
    let broken = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&upgraded.db)
        .await
        .unwrap();
    assert!(broken.is_empty());
    let new = inn(true).await;
    assert_eq!(shape(&upgraded.db).await, shape(&new.db).await);

    for table in KEPT {
        let row = format!("INSERT INTO {table} VALUES");
        let before = stored.lines().filter(|line| line.starts_with(&row)).count();
        let count = AssertSqlSafe(format!("SELECT count(*) FROM {table}"));
        let after: i64 = sqlx::query_scalar(count)
            .fetch_one(&upgraded.db)
            .await
            .unwrap();
        assert_eq!(after, i64::try_from(before).unwrap(), "{table}");
    }

    // The password still works, which also takes the right secret.
    let mut browser = Browser::new(&upgraded);
    let body = json!({ "email": EMAIL, "proof": common::blob(1, 32), "trust_device": false });
    let (status, answer) = browser.post("/api/auth/password/sign-in", body).await;
    assert_eq!(status, 200, "{answer}");
    assert_eq!(answer["keys"].as_array().unwrap().len(), 2);
    // Whoever is from before the terms is asked once.
    let agreed = stored.contains("INSERT INTO agreements VALUES");
    assert_eq!(answer["account"]["agreed"], agreed);
    let (kept, picture): (Vec<u8>, Vec<u8>) = sqlx::query_as(
        "SELECT records.blob, data FROM records JOIN blobs ON record_id = records.id",
    )
    .fetch_one(&upgraded.db)
    .await
    .unwrap();
    assert_eq!((&kept[..], &picture[..]), (&BLOB[..], &BLOB[..]));

    let mut desk = Browser::admin(&upgraded);
    let code = totp(&line(TOTP), 0);
    let body = json!({ "email": DESK, "password": ADMIN_PASSWORD, "totp": code });
    let (status, answer) = desk.post("/admin/api/auth/sign-in", body).await;
    assert_eq!(status, 200, "{answer}");
    assert_eq!(answer["agreed"], agreed);

    let offered = services::offered(&upgraded.db, &upgraded.state.secret)
        .await
        .unwrap();
    assert_eq!(offered.len(), 1);
}

/// Every table, index and trigger, as SQLite describes them.
async fn shape(db: &SqlitePool) -> Vec<(String, String)> {
    sqlx::query_as("SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name")
        .fetch_all(db)
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "writes the database of the current version, for a release"]
async fn keep_the_database_of_this_version() {
    let inn = inn(true).await;
    let invite = invites::create(&inn.db, "").await.unwrap();
    let mut browser = Browser::new(&inn);
    let body = sign_up_body(invite.expose(), EMAIL);
    let (status, account) = browser.post("/api/auth/sign-up", body).await;
    assert_eq!(status, 200);
    let user: Uuid = account["account"]["user"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let record = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO records (user_id, id, collection, version, seq, position, blob, updated_at)
         VALUES (?, ?, 'chats', 1, 1, 1, ?, 0)",
    )
    .bind(user)
    .bind(record)
    .bind(&BLOB[..])
    .execute(&inn.db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO blobs (user_id, id, record_id, data, record_version)
         VALUES (?, ?, ?, ?, 1)",
    )
    .bind(user)
    .bind(Uuid::new_v4())
    .bind(record)
    .bind(&BLOB[..])
    .execute(&inn.db)
    .await
    .unwrap();
    inn.db.execute(SHARED).await.unwrap();
    let mut desk = Browser::admin(&inn);
    let (status, authenticator) = set_up_admin(&inn, &mut desk, DESK).await;
    assert_eq!(status, 200);
    // Long ago, so that a code works at once when this is read again.
    sqlx::query("UPDATE admins SET totp_step = 0")
        .execute(&inn.db)
        .await
        .unwrap();
    let offer = settings(ProviderKind::OpenaiCompatible, "http://127.0.0.1:9/v1");
    let mut db = inn.db.acquire().await.unwrap();
    let id = services::add(
        &mut db,
        &inn.state.secret,
        offer,
        Some("a key".to_owned().into()),
    )
    .await
    .unwrap();
    services::add_model(&mut db, id, model("small"))
        .await
        .unwrap();

    drop(db);
    let secret = fs::read(inn.dir.path().join("data/server.secret")).unwrap();
    let secret: String = secret.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut out =
        format!("{SECRET}{secret} made up, gitleaks:allow\n{TOTP}{authenticator} gitleaks:allow\n");
    dump(&inn, &mut out).await;
    let name = format!("tests/databases/{}.sql", env!("CARGO_PKG_VERSION"));
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
    assert!(!file.exists(), "raise the version in Cargo.toml first");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, out).unwrap();
}

/// The database as SQL: tables, rows, and then what reacts to rows.
async fn dump(inn: &Inn, out: &mut String) {
    let parts: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT type, name, sql FROM sqlite_schema
         WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type <> 'table', rowid",
    )
    .fetch_all(&inn.db)
    .await
    .unwrap();
    for (kind, name, sql) in parts {
        writeln!(out, "{sql};").unwrap();
        if kind != "table" {
            continue;
        }
        let columns: Vec<String> = sqlx::query_scalar("SELECT name FROM pragma_table_info(?)")
            .bind(&name)
            .fetch_all(&inn.db)
            .await
            .unwrap();
        let quoted: Vec<String> = columns
            .iter()
            .map(|name| format!("quote({name})"))
            .collect();
        let rows = format!("SELECT {} FROM {name}", quoted.join(" || ', ' || "));
        let rows: Vec<String> = sqlx::query_scalar(AssertSqlSafe(rows))
            .fetch_all(&inn.db)
            .await
            .unwrap();
        for row in rows {
            writeln!(out, "INSERT INTO {name} VALUES ({row});").unwrap();
        }
    }
}
