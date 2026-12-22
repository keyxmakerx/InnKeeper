//! Backups in the browser: made and downloaded by an admin, brought back on a new
//! server.

#![allow(clippy::disallowed_methods)]

#[allow(dead_code)]
mod common;

use std::{fs, path::Path, time::Duration};

use axum::http::{Method, header};
use common::{
    ADMIN_PASSWORD, Browser, Inn, ORIGIN, SETUP_CODE, inn, inn_in, new_inn, set_up_admin,
    set_up_server, totp, user,
};
use inn_protocol::{ErrorCode, RestoreState, RestoreTrouble};
use innkeeper_server::{
    auth::setup, backup, copies, db, error::ApiError, locked, restore::bring_in,
};
use serde_json::{Value, json};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

const BACKUPS: &str = "/admin/api/backups";
const RESTORE: &str = "/admin/api/setup/restore";

async fn new_code(desk: &mut Browser) -> String {
    let (status, made) = desk.post(&format!("{BACKUPS}/code"), json!({})).await;
    assert_eq!(status, 200);
    let code = made["code"].as_str().unwrap().to_owned();
    let typed = json!({ "code": code.to_lowercase() });
    let confirmed = desk.post(&format!("{BACKUPS}/code/confirm"), typed).await;
    assert_eq!(confirmed.0, 204);
    code
}

async fn made(desk: &mut Browser) -> Value {
    assert_eq!(
        desk.post(&format!("{BACKUPS}/make"), json!({})).await.0,
        202
    );
    loop {
        let (status, now) = desk.get(BACKUPS).await;
        assert_eq!((status, &now["failed"]), (200, &Value::Null));
        if now["working"] == false {
            return now["copies"].clone();
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// A server with one person and one admin, their browser and authenticator.
async fn used() -> (Inn, Browser, String) {
    let inn = inn(true).await;
    user(&inn).await;
    let mut desk = Browser::admin(&inn);
    let (status, totp) = set_up_admin(&inn, &mut desk, "keeper@desk.example").await;
    assert_eq!(status, 200);
    (inn, desk, totp)
}

/// Hands over a file the way the setup page does.
fn hand_over(inn: &Inn, file: &[u8]) {
    let restore = &inn.state.restore;
    restore.start(file.len() as u64).unwrap();
    for (number, piece) in file.chunks(100_000).enumerate() {
        restore.piece(number as u64 * 100_000, piece).unwrap();
    }
}

async fn accept(inn: &Inn) -> Result<(), ApiError> {
    let Inn { state, db, .. } = inn;
    let accepted = state.restore.accept(db, ORIGIN.into(), &state.restart);
    accepted.await.unwrap()
}

async fn refused(inn: &Inn, file: &[u8], code: &str) -> RestoreTrouble {
    hand_over(inn, file);
    inn.state.restore.open(code).unwrap().await.unwrap();
    match inn.state.restore.state() {
        RestoreState::Failed { why } => why,
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn a_backup_moves_everything_to_a_new_server() {
    let (old, mut desk, secret) = used().await;
    let mut stranger = Browser::admin(&old);
    for path in ["code", "code/confirm", "settings", "make", "remove"] {
        let body = json!({ "code": "", "name": "", "nightly": true, "hour": 3, "keep_days": 1 });
        let status = stranger.post(&format!("{BACKUPS}/{path}"), body).await.0;
        assert_eq!(status, 401, "{path}");
    }
    assert_eq!(stranger.get(BACKUPS).await.0, 401);

    let settings = json!({ "nightly": true, "hour": 4, "keep_days": 7 });
    let save = format!("{BACKUPS}/settings");
    assert_eq!(desk.post(&save, settings.clone()).await.0, 409, "no code");
    assert_eq!(
        desk.post(&format!("{BACKUPS}/make"), json!({})).await.0,
        409
    );
    let made_code = desk.post(&format!("{BACKUPS}/code"), json!({})).await.1;
    let (other, _) = locked::new_code().unwrap();
    let confirm = format!("{BACKUPS}/code/confirm");
    assert_eq!(desk.post(&confirm, json!({ "code": other })).await.0, 400);
    assert_eq!(desk.get(BACKUPS).await.1["has_code"], false);
    let code = new_code(&mut desk).await;
    assert_ne!(made_code["code"], code.as_str());
    assert_eq!(desk.post(&save, settings.clone()).await.0, 204);
    for (hour, keep_days) in [(24, 7), (3, 0), (3, 366)] {
        let bad = json!({ "nightly": true, "hour": hour, "keep_days": keep_days });
        assert_eq!(desk.post(&save, bad).await.0, 400);
    }
    assert_eq!(desk.get(BACKUPS).await.1["settings"], settings);

    let copies = made(&mut desk).await;
    let name = copies[0]["name"].as_str().unwrap();
    let path = format!("{BACKUPS}/{name}");
    let (status, file) = desk.send_bytes(Method::GET, &path, vec![]).await;
    assert_eq!(status, 200);
    assert_eq!(copies[0]["bytes"], file.len());
    let attached = desk.last_headers[header::CONTENT_DISPOSITION].to_str();
    assert_eq!(
        attached.unwrap(),
        format!("attachment; filename=\"{name}\"")
    );
    assert_eq!(desk.last_headers[header::CACHE_CONTROL], "no-store");
    let readable = |mark: &[u8]| file.windows(mark.len()).any(|part| part == mark);
    assert!(!readable(b"SQLite format") && !readable(b"inn.example"));
    assert_eq!(stranger.get(&path).await.0, 401);
    for bad in [
        "innkeeper.db",
        "..%2Fdata%2Finnkeeper.db",
        "..%2Fdata%2Fserver.secret",
    ] {
        assert_eq!(desk.get(&format!("{BACKUPS}/{bad}")).await.0, 404, "{bad}");
    }

    // The old server was at another address.
    sqlx::query("UPDATE server_setup SET origin = 'https://old.example'")
        .execute(&old.db)
        .await
        .unwrap();
    let copies = made(&mut desk).await;
    let path = format!("{BACKUPS}/{}", copies[0]["name"].as_str().unwrap());
    let (_, file) = desk.send_bytes(Method::GET, &path, vec![]).await;

    let new = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&new);
    let begun = page.post("/admin/api/setup/begin", json!({ "code": SETUP_CODE }));
    let token = begun.await.1["token"].as_str().unwrap().to_owned();
    // Nothing without the token.
    assert_eq!(page.get(RESTORE).await.0, 404);
    let start = json!({ "bytes": file.len() });
    for step in ["start", "open", "use", "cancel"] {
        let body = json!({ "bytes": 1, "code": code });
        assert_eq!(page.post(&format!("{RESTORE}/{step}"), body).await.0, 404);
    }
    let piece = async |page: &mut Browser, offset: &str, piece: &[u8]| {
        let path = format!("{RESTORE}/piece/{offset}");
        let sent = page.send_bytes(Method::PUT, &path, piece.to_vec()).await;
        sent.0
    };
    assert_eq!(piece(&mut page, "0", b"x").await, 404);

    page.setup = Some(token);
    assert_eq!(
        page.get(RESTORE).await,
        (200, json!({ "state": "nothing" }))
    );
    let post = async |page: &mut Browser, step: &str, body: Value| {
        page.post(&format!("{RESTORE}/{step}"), body).await.0
    };
    assert_eq!(post(&mut page, "use", json!({})).await, 409);
    assert_eq!(piece(&mut page, "0", b"x").await, 409);
    assert_eq!(post(&mut page, "start", start.clone()).await, 204);
    // Too early, too much, no number, one too big for a request, and one whose
    // answer was lost.
    assert_eq!(piece(&mut page, "5", b"x").await, 409);
    let end = file.len().to_string();
    assert_eq!(piece(&mut page, &end, b"x").await, 413);
    assert_eq!(piece(&mut page, "first", b"x").await, 400);
    assert_eq!(piece(&mut page, "0", &vec![0; (1 << 20) + 1]).await, 413);
    assert_eq!(piece(&mut page, "0", &file[..100_000]).await, 204);
    assert_eq!(piece(&mut page, "0", &file[..100_000]).await, 204);
    let receiving = json!({ "state": "receiving", "received": 100_000, "bytes": file.len() });
    assert_eq!(page.get(RESTORE).await.1, receiving);
    let right = json!({ "code": code });
    assert_eq!(post(&mut page, "open", right.clone()).await, 409, "half");
    // Again from the beginning.
    assert_eq!(post(&mut page, "cancel", json!({})).await, 204);
    assert_eq!(post(&mut page, "start", start).await, 204);
    for (number, part) in file.chunks(900_000).enumerate() {
        let offset = (number * 900_000).to_string();
        assert_eq!(piece(&mut page, &offset, part).await, 204);
    }
    let wrong = json!({ "code": other });
    assert_eq!(post(&mut page, "open", wrong).await, 400);
    assert_eq!(post(&mut page, "open", right).await, 202);
    let ready = loop {
        let now = page.get(RESTORE).await.1;
        if now["state"] != "checking" {
            break now;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let expected = json!({
        "state": "ready", "made_at": copies[0]["made_at"], "admins": ["keeper@desk.example"],
        "people": 1, "passkey_only": 0,
    });
    assert_eq!(ready, expected);
    assert_eq!(post(&mut page, "use", json!({})).await, 204);
    new.state.restart.asked().await;
    // That was the end of the setup, before the restart too.
    assert_eq!(page.get(RESTORE).await.0, 404);
    let late = page.post("/admin/api/setup/account/start", json!({})).await;
    assert_eq!(late.0, 404);

    let new = started_again(new).await;
    let mut desk = Browser::admin(&new);
    let sign_in = json!({
        "email": "keeper@desk.example", "password": ADMIN_PASSWORD, "totp": totp(&secret, 30),
    });
    let signed_in = desk.post("/admin/api/auth/sign-in", sign_in).await;
    assert_eq!(signed_in.0, 200, "the secret came along");
    let origin = setup::origin(&new.db).await.unwrap();
    assert_eq!(origin.as_deref(), Some(ORIGIN), "not the one in the backup");
    assert_eq!(desk.get(BACKUPS).await.1["has_code"], true);
    let left: Vec<_> = fs::read_dir(new.dir.path().join("data")).unwrap().collect();
    assert!(left.iter().flatten().all(|file| {
        let name = file.file_name().into_string().unwrap();
        !name.contains("unfinished") && !name.contains("restored")
    }));
}

/// The end of the service and its next start, as in `main.rs`.
async fn started_again(inn: Inn) -> Inn {
    let Inn {
        app,
        admin,
        state,
        db,
        dir,
    } = inn;
    drop((app, admin, state));
    db.close().await;
    let data = dir.path().join("data");
    bring_in(&data, &data.join("server.secret")).await.unwrap();
    inn_in(dir, true).await
}

#[tokio::test]
async fn a_backup_never_replaces_accounts() {
    let (old, mut desk, _) = used().await;
    let code = new_code(&mut desk).await;
    let copies = made(&mut desk).await;
    let folder = old.dir.path().join("backups");
    let file = fs::read(folder.join(copies[0]["name"].as_str().unwrap())).unwrap();

    // A server that is set up already takes none.
    let done = new_inn(false, |_| {}).await;
    let mut page = Browser::new(&done);
    let status = set_up_server(&mut page, SETUP_CODE, "own@desk.example")
        .await
        .0;
    assert_eq!(status, 200);
    assert_eq!(page.get(RESTORE).await.0, 404);
    hand_over(&done, &file);
    done.state.restore.open(&code).unwrap().await.unwrap();
    assert!(accept(&done).await.is_err());
    let data = done.dir.path().join("data");
    assert!(!data.join("restored.db").exists() && !data.join("server.secret.restored").exists());

    // Not even if an account came in after the backup was accepted.
    let new = new_inn(false, |_| {}).await;
    hand_over(&new, &file);
    new.state.restore.open(&code).unwrap().await.unwrap();
    accept(&new).await.unwrap();
    let Inn { dir, db, .. } = new;
    db.close().await;
    let new = inn_in(dir, true).await;
    let own = user(&new).await;
    let secret = fs::read(new.dir.path().join("data/server.secret")).unwrap();
    let new = started_again(new).await;
    let people: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM users")
        .fetch_all(&new.db)
        .await
        .unwrap();
    assert_eq!(people, [own.id]);
    assert_eq!(
        fs::read(new.dir.path().join("data/server.secret")).unwrap(),
        secret
    );
}

/// The open database inside, changed by `sql` and locked again.
async fn changed(database: &Path, secret: &[u8], public: &locked::Public, sql: &str) -> Vec<u8> {
    let at = database.with_extension("changed");
    let _ = fs::remove_file(&at);
    fs::copy(database, &at).unwrap();
    let options = SqliteConnectOptions::new().filename(&at);
    let mut db = SqliteConnection::connect_with(&options).await.unwrap();
    let sql = sqlx::AssertSqlSafe(sql.to_owned());
    sqlx::raw_sql(sql).execute(&mut db).await.unwrap();
    db.close().await.unwrap();
    locked_up(secret, &fs::read(&at).unwrap(), public)
}

fn locked_up(secret: &[u8], database: &[u8], public: &locked::Public) -> Vec<u8> {
    let content = [secret, &0_i64.to_be_bytes(), database].concat();
    let mut file = Vec::new();
    locked::lock(&mut content.as_slice(), &mut file, public).unwrap();
    file
}

#[tokio::test]
async fn a_file_that_is_not_exactly_ours_is_refused() {
    let (old, ..) = used().await;
    let data = old.dir.path().join("data");
    let plain = old.dir.path().join("plain.db");
    backup::to_file(&data, &plain).await.unwrap();
    let secret = fs::read(data.join("server.secret")).unwrap();
    let (code, public) = locked::new_code().unwrap();
    let new = inn(true).await;

    // An account without an address is one of ours too.
    let whole = "INSERT INTO users (id, created_at) VALUES (randomblob(16), 1)";
    let whole = changed(&plain, &secret, &public, whole).await;
    hand_over(&new, &whole);
    new.state.restore.open(&code).unwrap().await.unwrap();
    assert!(matches!(
        new.state.restore.state(),
        RestoreState::Ready { .. }
    ));

    // SQLite lets a trigger have the name of a table that comes after it.
    let hidden = format!(
        "CREATE TRIGGER backup_settings AFTER INSERT ON users BEGIN DELETE FROM admins; END;
         DROP TABLE backup_settings; {}",
        include_str!("../migrations/20261222150512_backup_settings.sql")
    );
    for sql in [
        "CREATE TRIGGER more AFTER INSERT ON users BEGIN DELETE FROM admins; END",
        "CREATE VIEW more AS SELECT 1",
        &hidden,
        "CREATE TABLE more (a)",
        "DROP INDEX shares_user",
        "DROP TABLE _sqlx_migrations",
        "UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 20261221000001",
        "DELETE FROM _sqlx_migrations WHERE version = 20261222060000",
        "DELETE FROM admins",
        "UPDATE admins SET email = char(0x200B)",
        "UPDATE admins SET email = 'Keeper@desk.example'",
        "UPDATE users SET email = 'wren' || char(0x200B) || '@inn.example'",
    ] {
        let file = changed(&plain, &secret, &public, sql).await;
        assert_eq!(
            refused(&new, &file, &code).await,
            RestoreTrouble::Damaged,
            "{sql}"
        );
    }
    let later = "INSERT INTO _sqlx_migrations SELECT 99991222000000, description, installed_on,
                 success, checksum, execution_time FROM _sqlx_migrations LIMIT 1";
    let file = changed(&plain, &secret, &public, later).await;
    assert_eq!(refused(&new, &file, &code).await, RestoreTrouble::Newer);

    let database = fs::read(&plain).unwrap();
    let damaged = RestoreTrouble::Damaged;
    let other_secret = locked_up(&[7; 32], &database, &public);
    assert_eq!(refused(&new, &other_secret, &code).await, damaged);
    let half = locked_up(&secret, &database[..database.len() / 2], &public);
    assert_eq!(refused(&new, &half, &code).await, damaged);
    let cut = &whole[..whole.len() - 1000];
    assert_eq!(refused(&new, cut, &code).await, damaged);
    assert_eq!(accept(&new).await, Err(ApiError(ErrorCode::Conflict)));

    // What was refused leaves nothing behind.
    new.state.restore.cancel().unwrap();
    for file in fs::read_dir(new.dir.path().join("data")).unwrap() {
        let name = file.unwrap().file_name().into_string().unwrap();
        assert!(!name.contains("unfinished"), "{name}");
    }
}

#[tokio::test]
async fn a_cut_off_change_goes_on_at_the_next_start() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    db::open(&data_dir(&data)).await.unwrap().close().await;
    let secret = data.join("server.secret");
    fs::write(&secret, [1; 32]).unwrap();
    // Not accepted to the end: the old secret must stay.
    fs::write(data.join("server.secret.restored"), [2; 32]).unwrap();
    bring_in(&data, &secret).await.unwrap();
    assert_eq!(fs::read(&secret).unwrap(), [1; 32]);
    assert!(!data.join("server.secret.restored").exists());

    // Stopped after the secret and before the database.
    fs::write(&secret, [2; 32]).unwrap();
    fs::write(data.join("restored.db"), b"new").unwrap();
    bring_in(&data, &secret).await.unwrap();
    assert_eq!(fs::read(&secret).unwrap(), [2; 32]);
    assert_eq!(fs::read(data.join("innkeeper.db")).unwrap(), b"new");
}

fn data_dir(data: &Path) -> std::path::PathBuf {
    fs::create_dir_all(data).unwrap();
    data.to_owned()
}

#[tokio::test]
async fn later_backups_open_with_the_code_that_was_typed() {
    let (old, ..) = used().await;
    let data = old.dir.path().join("data");
    let plain = old.dir.path().join("plain.db");
    backup::to_file(&data, &plain).await.unwrap();
    let secret = fs::read(data.join("server.secret")).unwrap();
    let (code, public) = locked::new_code().unwrap();
    // The key of a code that whoever brings it back does not have.
    let sql = "INSERT INTO backup_settings VALUES (1, 1, 4, 7, zeroblob(32))";
    let file = changed(&plain, &secret, &public, sql).await;

    let new = new_inn(false, |_| {}).await;
    hand_over(&new, &file);
    new.state.restore.open(&code).unwrap().await.unwrap();
    accept(&new).await.unwrap();
    let new = started_again(new).await;
    let mut db = new.db.acquire().await.unwrap();
    assert_eq!(copies::public(&mut db).await.unwrap(), Some(public));
    let kept = copies::settings(&new.db).await.unwrap();
    assert_eq!((kept.nightly, kept.hour, kept.keep_days), (true, 4, 7));
}

#[tokio::test]
async fn nobody_fills_the_disk_or_takes_backups_away_unseen() {
    let (inn, mut desk, _) = used().await;
    let mut other = Browser::admin(&inn);
    set_up_admin(&inn, &mut other, "other@desk.example").await;
    new_code(&mut desk).await;
    let save = format!("{BACKUPS}/settings");
    for nightly in [true, false] {
        let settings = json!({ "nightly": nightly, "hour": 3, "keep_days": 7 });
        assert_eq!(desk.post(&save, settings).await.0, 204);
    }
    let copies = made(&mut desk).await;
    let remove = format!("{BACKUPS}/remove");
    let name = json!({ "name": copies[0]["name"] });
    assert_eq!(desk.post(&remove, name).await.0, 204);
    let told = other.get("/admin/api/auth/session").await.1["notices"].clone();
    let told: Vec<_> = told.as_array().unwrap().iter().collect();
    for kind in ["nightly_backups_off", "backup_deleted"] {
        let times = told.iter().filter(|notice| notice["kind"] == kind);
        assert_eq!(times.count(), 1, "{kind}");
    }

    let folder = inn.dir.path().join("backups");
    let today: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%d-%H%M', 'now')")
        .fetch_one(&inn.db)
        .await
        .unwrap();
    for second in 10..20 {
        let name = format!("innkeeper-{today}{second}.backup");
        fs::write(folder.join(name), "one").unwrap();
    }
    let make = format!("{BACKUPS}/make");
    assert_eq!(desk.post(&make, json!({})).await.0, 429);
}
