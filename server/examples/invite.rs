//! Writes a new invite to a file, for the tests of `web/src/app/data`, which
//! sign up the way the app does. The server creates its database, so start it
//! first.
//!
//! Arguments: the data folder, then the file.

use std::{env, error::Error, fs, path::Path};

use innkeeper_server::{auth::invites, db};

// The file goes where the test says, not into the data folder.
#[allow(clippy::disallowed_methods)]
#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args().skip(1);
    let dir = args.next().ok_or("data folder missing")?;
    let file = args.next().ok_or("file missing")?;
    if !db::exists(Path::new(&dir)) {
        return Err("start the server first".into());
    }
    let db = db::open(Path::new(&dir)).await?;
    let invite = invites::create(&db, "")
        .await
        .map_err(|_| "the invite could not be saved")?;
    // A test helper, which never runs beside a real server.
    #[allow(clippy::disallowed_methods)]
    fs::write(file, invite.expose())?;
    db.close().await;
    Ok(())
}
