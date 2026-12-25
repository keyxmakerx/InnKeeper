//! Starts the real program.

#![allow(clippy::disallowed_methods)]

use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    process::{Child, Command, Stdio},
    time::Duration,
};

use common::{ADMIN_PASSWORD, totp};
use innkeeper_server::auth::admin;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[allow(dead_code)]
mod common;

#[test]
fn a_first_start_that_cannot_keep_its_secret_can_be_tried_again() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    // A file where the secret's folder should be, so it cannot be written.
    fs::write(dir.path().join("taken"), "").unwrap();

    let result = Command::new(env!("CARGO_BIN_EXE_innkeeper"))
        .env("INNKEEPER_BIND", "127.0.0.1:0")
        .env("INNKEEPER_DATA_DIR", &data)
        .env("INNKEEPER_SECRET_FILE", dir.path().join("taken/secret"))
        .output()
        .unwrap();

    assert!(!result.status.success());
    let log = String::from_utf8(result.stdout).unwrap();
    assert!(log.contains("stopped error="), "{log}");
    // Otherwise the next start would ask for a secret that never existed.
    assert!(!innkeeper_server::db::exists(&data));
}

/// With the wrong folder it would make a new database and a useless link.
#[test]
fn an_admin_code_needs_a_database() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let secret = dir.path().join("secret");
    let result = Command::new(env!("CARGO_BIN_EXE_innkeeper"))
        .arg("admin-code")
        .env("INNKEEPER_DATA_DIR", &data)
        .env("INNKEEPER_SECRET_FILE", &secret)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(!String::from_utf8_lossy(&result.stdout).contains("#setup="));
    assert!(!data.exists() && !secret.exists());
}

async fn server_is_set_up(inn: &common::Inn) {
    sqlx::query("INSERT INTO server_setup (only_one, done_at) VALUES (1, 1)")
        .execute(&inn.db)
        .await
        .unwrap();
}

/// Without a terminal: a word in the settings has the start log one link, and the
/// same word never makes a second one.
#[tokio::test]
async fn a_word_in_the_settings_makes_one_link() {
    let inn = common::inn(true).await;
    let mut first = common::Browser::admin(&inn);
    common::set_up_admin(&inn, &mut first, "keeper@desk.example").await;
    server_is_set_up(&inn).await;
    let link = async |word: &str| {
        let word = word.to_owned().into();
        let link = admin::setup_link_for(&inn.state, &word, "https://desk.example").await;
        link.unwrap().map(inn_protocol::Private::into_inner)
    };
    let shown = link("seven kettles").await.unwrap();
    let code = shown
        .strip_prefix("https://desk.example/admin#setup=")
        .unwrap();
    assert_eq!(link("seven kettles").await, None);
    assert_eq!(link(" seven kettles\n").await, None);

    // It changes no account, and every admin hears of it.
    let start = "/admin/api/auth/setup/start";
    let session = first.get("/admin/api/auth/session").await.1;
    assert_eq!(session["notices"][0]["kind"], "setup_link_made");
    assert_eq!(first.post(start, json!({ "code": code })).await.0, 200);

    // Another word makes another link, which ends the first.
    assert!(link("eight kettles").await.is_some());
    assert_eq!(first.post(start, json!({ "code": code })).await.0, 404);
    let kept: Vec<Vec<u8>> = sqlx::query_scalar("SELECT hash FROM admin_words")
        .fetch_all(&inn.db)
        .await
        .unwrap();
    assert_eq!(kept.len(), 2);
    assert!(!kept.contains(&Sha256::digest("seven kettles").to_vec()));
}

/// A word that was there from the first start on must not make a link as soon as
/// the server is set up.
#[tokio::test]
async fn a_word_on_a_new_server_only_is_remembered() {
    let inn = common::new_inn(false, |_| {}).await;
    let word = "seven kettles".to_owned().into();
    let link = admin::setup_link_for(&inn.state, &word, "https://inn.example").await;
    assert!(link.unwrap().is_none());
    server_is_set_up(&inn).await;
    let link = admin::setup_link_for(&inn.state, &word, "https://inn.example").await;
    assert!(link.unwrap().is_none());
}

/// Stops the program also when a test fails.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
    }
}

/// One request over a connection of its own. None if nobody answers.
fn send(port: u16, method: &str, path: &str, more: &str, body: &str) -> Option<(u16, String)> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    stream
        .set_read_timeout(Some(Duration::from_secs(20)))
        .unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: inn.example\r\nConnection: close\r\n\
         Origin: https://inn.example\r\n{more}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer).ok()?;
    let status = answer.get(9..12)?.parse().ok()?;
    Some((status, answer))
}

fn json_of(answer: &str) -> Value {
    serde_json::from_str(answer.split("\r\n\r\n").nth(1).unwrap()).unwrap()
}

/// With no address in the settings: from an empty folder to a server at the
/// address of its first admin, in one run and after another start.
#[test]
fn a_new_server_is_set_up_and_goes_on_without_a_command() {
    let dir = tempfile::tempdir().unwrap();
    let free = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = free.local_addr().unwrap().port();
    drop(free);
    let start = |word: &str| {
        let mut child = Command::new(env!("CARGO_BIN_EXE_innkeeper"))
            .env("INNKEEPER_BIND", format!("127.0.0.1:{port}"))
            .env("INNKEEPER_DATA_DIR", dir.path().join("data"))
            .env("INNKEEPER_SECRET_FILE", dir.path().join("secret"))
            .env("INNKEEPER_ADMIN_CODE", word)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut log = BufReader::new(child.stdout.take().unwrap()).lines();
        let (mut code, mut links) = (None, 0);
        for line in log.by_ref() {
            let line = line.unwrap();
            if let Some((_, shown)) = line.split_once("setup code: ") {
                code = Some(shown.to_owned());
            }
            links += line.matches("https://inn.example/admin#setup=").count();
            assert!(!line.contains("kettles"), "{line}");
            if line.contains("listening") {
                break;
            }
        }
        // Kept, so that the program can go on writing.
        (Running(child), code, log, links)
    };
    let (running, code, mut log, _) = start("");
    let (status, page) = send(port, "GET", "/", "", "").unwrap();
    assert_eq!(status, 307, "{page}");

    // Nobody can guess a code that the server made, so guesses hold up nobody.
    for _ in 0..20 {
        let guess = json!({ "code": "seven brass kettles" }).to_string();
        let answer = send(port, "POST", "/admin/api/setup/begin", "", &guess).unwrap();
        assert_eq!(answer.0, 401);
    }
    let begin = json!({ "code": code.unwrap() }).to_string();
    let (status, begun) = send(port, "POST", "/admin/api/setup/begin", "", &begin).unwrap();
    assert_eq!(status, 200, "{begun}");
    let token = json_of(&begun)["token"].as_str().unwrap().to_owned();
    let token = format!("x-innkeeper-setup: {token}\r\n");
    let path = "/admin/api/setup/account/start";
    let (_, started) = send(port, "POST", path, &token, "").unwrap();
    let secret = json_of(&started)["secret"].as_str().unwrap().to_owned();
    // Someone who says nothing must not hold up the restart.
    let _silent = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let finish = json!({
        "email": "keeper@inn.example", "password": ADMIN_PASSWORD, "totp": totp(&secret, 0),
        "agreement": common::agreement(),
    });
    let path = "/admin/api/setup/account/finish";
    let (status, made) = send(port, "POST", path, &token, &finish.to_string()).unwrap();
    assert_eq!(status, 200, "{made}");
    let cookie = made
        .lines()
        .find_map(|line| line.strip_prefix("set-cookie: __Secure-innkeeper-admin="))
        .and_then(|rest| rest.split(';').next())
        .unwrap();
    let cookie = format!("Cookie: __Secure-innkeeper-admin={cookie}\r\n");

    // It listens again by itself, knows its address, and the session goes on.
    for line in log.by_ref() {
        if line.unwrap().contains("listening") {
            break;
        }
    }
    let session = "/admin/api/auth/session";
    let (status, answer) = send(port, "GET", session, &cookie, "").unwrap();
    assert_eq!(status, 200, "{answer}");
    assert_eq!(send(port, "GET", "/", "", "").unwrap().0, 404);
    let out = "/admin/api/auth/sign-out";
    assert_eq!(send(port, "POST", out, &cookie, "").unwrap().0, 204);

    drop(running);
    // For an admin who is locked out, once.
    let (running, _, _log, links) = start("seven kettles");
    assert_eq!(links, 1);
    drop(running);
    let (_running, code, _log, links) = start("seven kettles");
    assert_eq!(links, 0);
    assert_eq!(code, None, "a server that is set up asks for no code");
    let (status, answer) = send(port, "GET", "/admin/api/setup", "", "").unwrap();
    assert_eq!(status, 200);
    assert_eq!(json_of(&answer)["done"], true);
    // Changes are taken from the address it was set up at.
    let sign_in = json!({ "email": "nobody@inn.example", "password": "x", "totp": "1" });
    let path = "/admin/api/auth/sign-in";
    let (status, _) = send(port, "POST", path, "", &sign_in.to_string()).unwrap();
    assert_eq!(status, 401);
}

/// Docker lets a program have 1024 files and connections open, unless it asks.
#[cfg(target_os = "linux")]
#[test]
fn it_takes_room_for_many_connections() {
    let open_files = |soft: u64, hard: u64| {
        let dir = tempfile::tempdir().unwrap();
        let mut child = Command::new("sh")
            .arg("-c")
            .arg(format!(
                "ulimit -Sn {soft} && ulimit -Hn {hard} && exec \"$0\""
            ))
            .arg(env!("CARGO_BIN_EXE_innkeeper"))
            .env("INNKEEPER_BIND", "127.0.0.1:0")
            .env("INNKEEPER_DATA_DIR", dir.path().join("data"))
            .env("INNKEEPER_SECRET_FILE", dir.path().join("secret"))
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut log = BufReader::new(child.stdout.take().unwrap()).lines();
        let running = Running(child);
        assert!(log.any(|line| line.unwrap().contains("listening")));
        let limits = fs::read_to_string(format!("/proc/{}/limits", running.0.id())).unwrap();
        let line = limits
            .lines()
            .find(|line| line.starts_with("Max open files"));
        let mut numbers = line.unwrap().split_whitespace().skip(3);
        let mut next = || numbers.next().unwrap().parse::<u64>().unwrap();
        (next(), next())
    };
    // As far as the system lets it, and never less than it had.
    assert_eq!(open_files(300, 900), (900, 900));
    assert_eq!(open_files(700, 700), (700, 700));
}
