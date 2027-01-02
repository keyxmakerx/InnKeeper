//! Runs the real program: a copy of a used server, and the way back.

#![allow(clippy::disallowed_methods)]

#[allow(dead_code)]
mod common;

use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
};

use common::{Browser, Inn, inn, set_up_admin, user};
use innkeeper_server::{
    auth::{admin, invites},
    backup::{FORGOTTEN, InUse},
    db,
};
use sqlx::{SqlitePool, sqlite::SqliteConnectOptions};
use uuid::Uuid;

/// Runs a command on `data`, with `input` as its usual input.
fn run(data: &Path, arguments: &[&str], input: &[u8]) -> Output {
    let mut program = Command::new(env!("CARGO_BIN_EXE_innkeeper"))
        .args(arguments)
        .env("INNKEEPER_DATA_DIR", data)
        .env("INNKEEPER_SECRET_FILE", data.with_extension("secret"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // It may refuse before it has read everything.
    let _ = program.stdin.take().unwrap().write_all(input);
    program.wait_with_output().unwrap()
}

fn works(output: Output) -> Vec<u8> {
    assert!(output.status.success(), "{output:?}");
    output.stdout
}

fn refuses(output: Output, why: &str) {
    let said = [output.stdout, output.stderr].concat();
    let said = String::from_utf8_lossy(&said).into_owned();
    assert!(!output.status.success() && said.contains(why), "{said}");
}

/// A server with one person, one story, a scene with a map, one admin, an open setup code, an open
/// link to reset a password, an open share and a shared story that somebody asks
/// to join.
async fn used() -> Inn {
    let inn = inn(true).await;
    let person = user(&inn).await;
    sqlx::query(
        "INSERT INTO records (user_id, id, collection, version, seq, position, blob, updated_at)
         VALUES (?, ?, 'chats', 1, 1, 1, x'31', 0)",
    )
    .bind(person.id)
    .bind(Uuid::new_v4())
    .execute(&inn.db)
    .await
    .unwrap();
    let [scene, map] = [(); 2].map(|()| Uuid::new_v4());
    for (seq, id, kind, parent) in [(2, scene, "scene", None), (3, map, "map", Some(scene))] {
        sqlx::query(
            "INSERT INTO records (user_id, id, collection, parent_id, version, seq, position, blob, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5, x'31', 0)",
        )
        .bind(person.id)
        .bind(id)
        .bind(kind)
        .bind(parent)
        .bind(seq)
        .execute(&inn.db)
        .await
        .unwrap();
    }
    for query in [
        "INSERT INTO token_usage VALUES (?, 20809, 7731773177317, 1)",
        "INSERT INTO picture_usage VALUES (?, 20809, 7731773177317)",
    ] {
        sqlx::query(query)
            .bind(person.id)
            .execute(&inn.db)
            .await
            .unwrap();
    }
    sqlx::query(
        "INSERT INTO email_links (token_hash, user_id, purpose, email, created_at, expires_at)
         VALUES (?, ?, 'reset', 'guest@inn.example', 0, 1)",
    )
    .bind(vec![7; 32])
    .bind(person.id)
    .execute(&inn.db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO shares (id, user_id, find_hash, copy_hash, last_day, data)
         VALUES (?, ?, ?, ?, 0, x'31')",
    )
    .bind(Uuid::new_v4())
    .bind(person.id)
    .bind(vec![8; 32])
    .bind(vec![9; 32])
    .execute(&inn.db)
    .await
    .unwrap();
    for sql in [
        "INSERT INTO together_stories (id, user_id, host, vault, list_number, list)
         VALUES (?2, ?1, ?2, ?2, 1, x'21')",
        "INSERT INTO together_links (id, story, find_hash, last_day, blob)
         VALUES (?2, ?2, zeroblob(32), 0, ?1)",
        "INSERT INTO together_asks (link, user_id, player, own_vault, blob)
         VALUES (?2, ?1, ?2, ?2, x'43')",
    ] {
        sqlx::query(sql)
            .bind(person.id)
            .bind(Uuid::from_bytes([4; 16]))
            .execute(&inn.db)
            .await
            .unwrap();
    }
    sqlx::query("UPDATE joining SET open = 1")
        .execute(&inn.db)
        .await
        .unwrap();
    let mut desk = Browser::admin(&inn);
    let (status, _) = set_up_admin(&inn, &mut desk, "desk@inn.example").await;
    assert_eq!(status, 200);
    admin::new_setup_code(&inn.state).await.unwrap();
    invites::create(&inn.db, "").await.unwrap();
    let data = inn.dir.path().join("data");
    fs::copy(data.join("server.secret"), data.with_extension("secret")).unwrap();
    inn
}

async fn count(data: &Path, table: &str) -> i64 {
    let db = db::open(data).await.unwrap();
    let sql = sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}"));
    let found = sqlx::query_scalar(sql).fetch_one(&db).await.unwrap();
    db.close().await;
    found
}

async fn waiting(data: &Path) -> Vec<bool> {
    let db = db::open(data).await.unwrap();
    let sql = "SELECT waiting FROM together_stories";
    let found = sqlx::query_scalar(sql).fetch_all(&db).await.unwrap();
    db.close().await;
    found
}

#[tokio::test]
async fn a_running_server_is_copied_and_brought_back_elsewhere() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    let _running = InUse::mark(&data).unwrap();

    let file = inn.dir.path().join("copy.db");
    works(run(&data, &["backup", file.to_str().unwrap()], b""));
    let piped = works(run(&data, &["backup", "-"], b""));
    assert!(piped.starts_with(b"SQLite format 3\0"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    refuses(
        run(&data, &["backup", file.to_str().unwrap()], b""),
        "exists already",
    );
    let left = |dir: &Path| {
        let names = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name());
        names
            .filter(|n| n.to_string_lossy().contains("unfinished"))
            .count()
    };
    assert_eq!((left(&data), left(inn.dir.path())), (0, 0));

    let secret = fs::read(data.with_extension("secret")).unwrap();
    for (place, copy) in [("file", fs::read(&file).unwrap()), ("pipe", piped)] {
        let new = inn.dir.path().join(place);
        works(run(&new, &["restore-secret", "-"], &secret));
        works(run(&new, &["restore", "-"], &copy));
        assert_eq!(fs::read(new.with_extension("secret")).unwrap(), secret);
        for table in ["users", "admins", "passwords"] {
            assert_eq!(count(&new, table).await, 1, "{table}");
        }
        assert_eq!(count(&new, "records").await, 3);
        let its = "records AS map JOIN records AS scene ON map.parent_id = scene.id \
                   WHERE map.collection = 'map' AND scene.collection = 'scene'";
        assert_eq!(count(&new, its).await, 1, "the map of the scene");
        for table in FORGOTTEN {
            assert_ne!(count(&data, table).await, 0, "{table}");
            assert_eq!(count(&new, table).await, 0, "{table}");
        }
        // It takes nothing new before its host has looked who is in it.
        assert_eq!(waiting(&data).await, [false]);
        assert_eq!(waiting(&new).await, [true]);
        // An admin may have closed it since.
        assert_eq!(count(&data, "joining WHERE open").await, 1);
        assert_eq!(count(&new, "joining WHERE open").await, 0);
        assert_eq!(left(&new), 0);
    }
}

#[tokio::test]
async fn what_is_there_is_not_replaced_by_mistake() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    let copy = works(run(&data, &["backup", "-"], b""));

    let running = InUse::mark(&data).unwrap();
    refuses(
        run(&data, &["restore", "-", "--replace"], &copy),
        "stop the server first",
    );
    drop(running);
    refuses(run(&data, &["restore", "-"], &copy), "add --replace");
    for bad in [&copy[..copy.len() / 2], b"", b"not a database"] {
        refuses(
            run(&data, &["restore", "-", "--replace"], bad),
            "the copy is damaged",
        );
    }
    user(&inn).await;
    assert_eq!(count(&data, "users").await, 2);
    inn.db.close().await;
    works(run(&data, &["restore", "-", "--replace"], &copy));
    assert_eq!(count(&data, "users").await, 1);
}

#[tokio::test]
async fn a_secret_of_another_server_is_noticed() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    let copy = works(run(&data, &["backup", "-"], b""));
    refuses(
        run(&data, &["restore-secret", "-"], &[7; 32]),
        "does not belong to the database",
    );
    for length in [31, 33] {
        refuses(
            run(&data, &["restore-secret", "-"], &vec![7; length]),
            "32 bytes",
        );
    }

    let new = inn.dir.path().join("new");
    works(run(&new, &["restore-secret", "-"], &[7; 32]));
    refuses(
        run(&new, &["restore", "-"], &copy),
        "do not belong together",
    );
    assert!(!db::exists(&new));

    // The same at a start, if the files were put there by hand.
    inn.db.close().await;
    fs::write(data.with_extension("secret"), [7; 32]).unwrap();
    refuses(run(&data, &[], b""), "do not belong together");
}

#[tokio::test]
async fn a_copy_made_by_a_newer_version_is_refused() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    sqlx::query("INSERT INTO _sqlx_migrations VALUES (99999999999999, 'later', 0, 1, x'00', 0)")
        .execute(&inn.db)
        .await
        .unwrap();
    let copy = works(run(&data, &["backup", "-"], b""));
    let new = inn.dir.path().join("new");
    refuses(run(&new, &["restore", "-"], &copy), "newer InnKeeper");
    assert!(!db::exists(&new));
}

/// What a restore that was cut off leaves behind belongs to another copy, and
/// SQLite would apply it to this one.
#[tokio::test]
async fn nothing_left_behind_gets_into_the_next_copy() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    let good = works(run(&data, &["backup", "-"], b""));

    // An earlier copy, cut off while its records were being deleted.
    let half = inn.dir.path().join("half.db");
    fs::write(&half, &good).unwrap();
    let db = db::open_file(&half).await.unwrap();
    sqlx::query("DELETE FROM records")
        .execute(&db)
        .await
        .unwrap();
    let left = fs::read(half.with_extension("db-wal")).unwrap();
    assert!(!left.is_empty(), "the test proves nothing");

    let new = inn.dir.path().join("new");
    fs::create_dir(&new).unwrap();
    let names = ["restore.unfinished", "copy-1.unfinished", "innkeeper.db"];
    for name in names {
        fs::write(new.join(format!("{name}-wal")), &left).unwrap();
        fs::write(new.join(format!("{name}-journal")), &left).unwrap();
    }
    works(run(&new, &["restore", "-"], &good));
    assert_eq!(count(&new, "records").await, 3);
    let found = fs::read_dir(&new).unwrap().map(|e| e.unwrap().file_name());
    let mut found: Vec<_> = found.collect();
    found.sort();
    assert_eq!(found, ["innkeeper.db", "innkeeper.lock"]);

    // The same beside a file of one's own choice.
    let target = inn.dir.path().join("copy.db");
    let beside = inn.dir.path().join("copy.db.unfinished-wal");
    fs::write(&beside, &left).unwrap();
    works(run(&data, &["backup", target.to_str().unwrap()], b""));
    assert!(!beside.exists());
    let copied = fs::read(&target).unwrap();
    let newer = inn.dir.path().join("newer");
    works(run(&newer, &["restore", "-"], &copied));
    assert_eq!(count(&newer, "records").await, 3);
}

/// Copies are kept for longer than the day that these rows are for.
#[tokio::test]
async fn a_copy_does_not_say_what_one_person_used() {
    let inn = used().await;
    let data = inn.dir.path().join("data");
    let copy = works(run(&data, &["backup", "-"], b""));
    let count = 7_731_773_177_317_i64.to_be_bytes();
    // As SQLite writes a number of this size.
    let trace = |file: &[u8]| file.windows(6).any(|part| part == &count[2..]);
    assert!(!trace(&copy));
    let file = inn.dir.path().join("copy.db");
    fs::write(&file, &copy).unwrap();
    let options = SqliteConnectOptions::new().filename(&file).read_only(true);
    let db = SqlitePool::connect_with(options).await.unwrap();
    for table in ["token_usage", "picture_usage"] {
        let query = format!("SELECT count(*) FROM {table}");
        let rows: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(rows, 0, "{table}");
    }
    db.close().await;

    // The test would notice it: the server's own file has it.
    inn.db.close().await;
    assert!(trace(&fs::read(db::file(&data)).unwrap()));
}

/// For a new table: does an old copy of it let someone in, or let something be
/// used twice? Then it belongs in `FORGOTTEN` in `server/src/backup.rs`. If
/// not, it belongs here.
#[tokio::test]
async fn every_table_is_either_kept_or_forgotten() {
    const KEPT: &[&str] = &[
        "_sqlx_migrations",
        "admin_notices",
        "admin_passkeys",
        "admin_words",
        "admins",
        "agreements",
        "authenticators",
        "backup_codes",
        "backup_settings",
        "blobs",
        "joining",
        "library_activity",
        "library_clock",
        "library_corrections",
        "library_creators",
        "library_gone",
        "library_items",
        "library_old_names",
        "library_pictures",
        "library_reports",
        "library_revisions",
        "library_settings",
        "library_stopped",
        "library_taken_down",
        "library_withdrawn",
        "mail_settings",
        "notices",
        "passkeys",
        "passwords",
        "picture_allowances",
        "records",
        "service_models",
        "services",
        "server_setup",
        "service_totals",
        "share_receipts",
        "share_reports",
        "share_stopped",
        "starting_models",
        "storage",
        "together_keys",
        "together_pictures",
        "together_players",
        "together_receipts",
        "together_records",
        "together_reports",
        "together_stories",
        "together_vaults",
        "token_allowances",
        "users",
        "vaults",
        "wrapped_keys",
    ];
    let inn = inn(true).await;
    let found: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_schema
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .fetch_all(&inn.db)
    .await
    .unwrap();
    let mut decided: Vec<&str> = KEPT.iter().copied().chain(FORGOTTEN).collect();
    decided.sort_unstable();
    assert_eq!(found, decided);
}

#[tokio::test]
async fn a_copy_holds_no_address_of_whoever_only_asked_to_join() {
    let inn = used().await;
    sqlx::query("INSERT INTO invites (token_hash, expires_at, email) VALUES (?, ?, ?)")
        .bind(vec![3; 32])
        .bind(i64::MAX)
        .bind("only-asked@post.example")
        .execute(&inn.db)
        .await
        .unwrap();
    let data = inn.dir.path().join("data");
    let copy = works(run(&data, &["backup", "-"], b""));
    let address = b"only-asked";
    assert!(!copy.windows(address.len()).any(|part| part == address));
}
