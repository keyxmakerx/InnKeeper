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
use serde_json::{Value, json};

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
    let start = || {
        let mut child = Command::new(env!("CARGO_BIN_EXE_innkeeper"))
            .env("INNKEEPER_BIND", format!("127.0.0.1:{port}"))
            .env("INNKEEPER_DATA_DIR", dir.path().join("data"))
            .env("INNKEEPER_SECRET_FILE", dir.path().join("secret"))
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut log = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut code = None;
        for line in log.by_ref() {
            let line = line.unwrap();
            if let Some((_, shown)) = line.split_once("setup code: ") {
                code = Some(shown.to_owned());
            }
            if line.contains("listening") {
                break;
            }
        }
        // Kept, so that the program can go on writing.
        (Running(child), code, log)
    };
    let (running, code, mut log) = start();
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
    let (_running, code, _log) = start();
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
