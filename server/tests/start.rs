//! Starts the real program.

#![allow(clippy::disallowed_methods)]

use std::{fs, process::Command};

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
