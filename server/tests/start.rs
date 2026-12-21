//! Starts the real program.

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
    // Otherwise the next start would ask for a secret that never existed.
    assert!(!innkeeper_server::db::exists(&data));
}
