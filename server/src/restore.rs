//! Bringing back a backup in the browser, on a server that is being set up.
//!
//! The file arrives in pieces, because many proxies refuse a big request. It is
//! opened and checked beside the database, which it replaces only at the next
//! start of the service, when nothing else uses it.

use std::{
    fmt,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use inn_protocol::{ErrorCode, Private, RestoreState, RestoreTrouble};
use sqlx::{ConnectOptions, Connection, SqlitePool};
use tokio::{
    runtime::Handle,
    task::{JoinHandle, spawn_blocking},
};

use crate::{
    auth::{email, setup},
    backup::{self, Damaged, Failure, Newer, Unfinished},
    config::Config,
    copies, db,
    error::ApiError,
    files,
    locked::{self, Public, Refused},
    restart::Restart,
    secret::ServerSecret,
};

/// A backup that takes the database's place at the next start.
const READY: &str = "restored.db";

#[derive(Clone)]
pub struct Restore(Arc<Inner>);

struct Inner {
    data_dir: PathBuf,
    secret_file: PathBuf,
    step: Mutex<Step>,
}

#[derive(Default)]
enum Step {
    #[default]
    Nothing,
    Receiving(Arriving),
    Checking,
    Failed(RestoreTrouble),
    Ready(Checked),
}

struct Arriving {
    at: Unfinished,
    file: File,
    received: u64,
    bytes: u64,
}

struct Checked {
    database: Unfinished,
    /// Of the code that opened it.
    public: Public,
    secret: [u8; 32],
    made_at: i64,
    admins: Vec<Private<String>>,
    people: u32,
    passkey_only: u32,
}

impl fmt::Debug for Restore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Restore")
    }
}

const INTERNAL: ApiError = ApiError(ErrorCode::Internal);
const CONFLICT: ApiError = ApiError(ErrorCode::Conflict);

impl Restore {
    pub fn new(config: &Config) -> Self {
        Self(Arc::new(Inner {
            data_dir: config.data_dir.clone(),
            secret_file: config.secret_file.clone(),
            step: Mutex::default(),
        }))
    }

    fn step(&self) -> MutexGuard<'_, Step> {
        self.0.step.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn state(&self) -> RestoreState {
        match &*self.step() {
            Step::Nothing => RestoreState::Nothing,
            Step::Receiving(arriving) => RestoreState::Receiving {
                received: arriving.received,
                bytes: arriving.bytes,
            },
            Step::Checking => RestoreState::Checking,
            Step::Failed(why) => RestoreState::Failed { why: *why },
            Step::Ready(checked) => RestoreState::Ready {
                made_at: checked.made_at,
                admins: checked.admins.clone(),
                people: checked.people,
                passkey_only: checked.passkey_only,
            },
        }
    }

    /// Forgets what was there and waits for a file of this size.
    pub fn start(&self, bytes: u64) -> Result<(), ApiError> {
        let mut step = self.step();
        if matches!(*step, Step::Checking) {
            return Err(CONFLICT);
        }
        // Deletes the last one first, because the room may be needed.
        *step = Step::Nothing;
        // Once as it arrives, and once opened.
        if !files::has_room(&self.0.data_dir, bytes.saturating_mul(2)) {
            return Err(ApiError(ErrorCode::StorageFull));
        }
        let at = Unfinished::new(backup::new_name(&self.0.data_dir)).map_err(|_| INTERNAL)?;
        let file = files::private(&at.0, true).map_err(|_| INTERNAL)?;
        *step = Step::Receiving(Arriving {
            at,
            file,
            received: 0,
            bytes,
        });
        Ok(())
    }

    /// Takes the bytes that belong at `offset`. One that was here already is fine:
    /// its answer may have been lost on the way.
    pub fn piece(&self, offset: u64, piece: &[u8]) -> Result<(), ApiError> {
        let mut step = self.step();
        let Step::Receiving(arriving) = &mut *step else {
            return Err(CONFLICT);
        };
        let end = offset.saturating_add(piece.len() as u64);
        if end > arriving.bytes {
            return Err(ApiError(ErrorCode::TooLarge));
        }
        if end <= arriving.received {
            return Ok(());
        }
        if offset != arriving.received {
            return Err(CONFLICT);
        }
        if let Err(error) = arriving.file.write_all(piece) {
            // Part of it may have been written, so the file is of no more use.
            *step = Step::Failed(trouble(&error.into()));
            return Err(INTERNAL);
        }
        arriving.received = end;
        Ok(())
    }

    /// Opens and checks the file in the background. A wrong code is said at once,
    /// and the file waits for the right one.
    pub fn open(&self, code: &str) -> Result<JoinHandle<()>, ApiError> {
        let mut step = self.step();
        let Step::Receiving(arriving) = &*step else {
            return Err(CONFLICT);
        };
        if arriving.received != arriving.bytes {
            return Err(CONFLICT);
        }
        let opened = File::open(&arriving.at.0).map_err(|_| INTERNAL)?;
        let opened = match locked::open(opened, code) {
            Ok(opened) => opened,
            Err(Refused::OtherCode) => return Err(ApiError(ErrorCode::BadRequest)),
            Err(Refused::Damaged) => {
                *step = Step::Failed(RestoreTrouble::Damaged);
                return Err(CONFLICT);
            }
        };
        let public = locked::public_of(code).ok_or(INTERNAL)?;
        let Step::Receiving(arriving) = std::mem::replace(&mut *step, Step::Checking) else {
            unreachable!("looked at above, under the same lock");
        };
        drop(step);
        let this = self.clone();
        let server = Handle::current();
        Ok(spawn_blocking(move || {
            let checked = server.block_on(look_inside(&this.0.data_dir, opened, public));
            drop(arriving);
            *this.step() = match checked {
                Ok(checked) => {
                    tracing::info!("a backup was opened and checked");
                    Step::Ready(checked)
                }
                Err(error) => {
                    tracing::warn!("a backup could not be used. The setup page says why");
                    Step::Failed(trouble(&error))
                }
            };
        }))
    }

    /// Ends the setup, puts the checked backup where the next start finds it, and
    /// asks for that start. `origin` is the server's address from now on. Goes on
    /// if nobody waits for it, because half of it would be of no use.
    pub fn accept(
        &self,
        db: &SqlitePool,
        origin: String,
        restart: &Restart,
    ) -> JoinHandle<Result<(), ApiError>> {
        let (this, db, restart) = (self.clone(), db.clone(), restart.clone());
        let server = Handle::current();
        spawn_blocking(move || {
            let checked = {
                let mut step = this.step();
                match std::mem::replace(&mut *step, Step::Checking) {
                    Step::Ready(checked) => checked,
                    other => {
                        *step = other;
                        return Err(CONFLICT);
                    }
                }
            };
            let put = server.block_on(this.put(&checked, &db, &origin));
            // Before the state is seen, so that the files are gone if it failed.
            drop(checked);
            *this.step() = match &put {
                Ok(()) => Step::Nothing,
                Err(error) => Step::Failed(trouble(error)),
            };
            put.map_err(|_| INTERNAL)?;
            tracing::info!("a backup takes the database's place at the next start");
            restart.ask();
            Ok(())
        })
    }

    async fn put(&self, checked: &Checked, db: &SqlitePool, origin: &str) -> Result<(), Failure> {
        let gone = |_| Failure::from("the setup is over");
        // From here on nobody can make an account in the database that goes.
        let mut old = db.begin_with("BEGIN IMMEDIATE").await?;
        setup::end(&mut old, origin).await.map_err(gone)?;

        let new = db::open_file(&checked.database.0).await?;
        let mut moved = new.acquire().await?;
        setup::moved_to(&mut moved, origin).await.map_err(gone)?;
        // The next backups open with the code that was just typed, whatever the file
        // says: it may be from before a change, or from somebody else.
        copies::set_public(&mut moved, checked.public)
            .await
            .map_err(|_| "the key for backups was not kept")?;
        drop(moved);
        if !db::close_into_one_file(new).await? {
            return Err("something else is using the copy. Try again".into());
        }
        File::open(&checked.database.0)?.sync_all()?;

        // The database last: only with it does the next start use the secret.
        let ready = self.0.data_dir.join(READY);
        files::replace_private(&new_secret(&self.0.secret_file), &checked.secret)?;
        fs::rename(&checked.database.0, &ready)?;
        files::sync_folder_of(&ready)?;
        // The backup is brought in even if this fails: there are no accounts here.
        old.commit().await?;
        Ok(())
    }

    pub fn cancel(&self) -> Result<(), ApiError> {
        let mut step = self.step();
        if matches!(*step, Step::Checking) {
            return Err(CONFLICT);
        }
        *step = Step::Nothing;
        Ok(())
    }
}

/// Everything in the file may have been made to do harm, so nothing of it is used
/// before all of it was read and checked.
async fn look_inside(
    data_dir: &Path,
    mut opened: impl Read,
    public: Public,
) -> Result<Checked, Failure> {
    let mut secret = [0; 32];
    let mut made_at = [0; 8];
    opened.read_exact(&mut secret)?;
    opened.read_exact(&mut made_at)?;
    let database = Unfinished::new(backup::new_name(data_dir))?;
    let mut file = files::private(&database.0, true)?;
    io::copy(&mut opened, &mut file)?;
    file.sync_all()?;
    drop(file);
    backup::check(&database.0).await?;
    let ours = ServerSecret::from_bytes(&secret)?;
    backup::prepare(&database.0, Some(&ours)).await?;

    let mut db = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(&database.0)
        .disable_statement_logging()
        .connect()
        .await?;
    let admins: Vec<String> = sqlx::query_scalar("SELECT email FROM admins ORDER BY created_at")
        .fetch_all(&mut db)
        .await?;
    let users: Vec<String> = sqlx::query_scalar("SELECT email FROM users WHERE email IS NOT NULL")
        .fetch_all(&mut db)
        .await?;
    let (people, passkey_only) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE id NOT IN (SELECT user_id FROM passwords))
         FROM users",
    )
    .fetch_one(&mut db)
    .await?;
    db.close().await?;
    // Only an admin can have made it, and without one nobody could go on.
    if admins.is_empty() {
        return Err(Damaged.into());
    }
    // Whoever brings it back decides by these names, so none may be one that cannot
    // be seen or that looks like another.
    let plain = |address: &String| email::parse(address).is_ok_and(|same| same == *address);
    if !admins.iter().chain(&users).all(plain) {
        return Err(Damaged.into());
    }
    Ok(Checked {
        database,
        public,
        secret,
        made_at: i64::from_be_bytes(made_at),
        admins: admins.into_iter().map(Private::new).collect(),
        people,
        passkey_only,
    })
}

fn trouble(error: &Failure) -> RestoreTrouble {
    if error.is::<Newer>() {
        return RestoreTrouble::Newer;
    }
    let full = error
        .downcast_ref::<io::Error>()
        .is_some_and(|error| error.kind() == io::ErrorKind::StorageFull);
    if full {
        RestoreTrouble::NoRoom
    } else {
        RestoreTrouble::Damaged
    }
}

fn new_secret(secret_file: &Path) -> PathBuf {
    let mut name = secret_file.file_name().unwrap_or_default().to_owned();
    name.push(".restored");
    secret_file.with_file_name(name)
}

/// Called before the service opens its database. Puts an accepted backup in its
/// place. Cut off at any point, the next start goes on where this one was.
pub async fn bring_in(data_dir: &Path, secret_file: &Path) -> Result<(), Failure> {
    let ready = data_dir.join(READY);
    let secret = new_secret(secret_file);
    if !ready.exists() {
        // From a backup that was not accepted to the end.
        backup::remove(&secret)?;
        return Ok(());
    }
    let lock = backup::lock_file(data_dir)?;
    if let Err(fs::TryLockError::WouldBlock) = lock.try_lock() {
        return Err("a backup waits to be brought in, but something uses the database".into());
    }
    if backup::has_people(data_dir).await? {
        backup::remove(&ready)?;
        backup::remove(&secret)?;
        tracing::warn!("a backup was not brought in, because there are accounts here already");
        return Ok(());
    }
    if secret.exists() {
        fs::rename(&secret, secret_file)?;
        files::sync_folder_of(secret_file)?;
    }
    backup::put_in_place(&ready, data_dir)?;
    tracing::info!("the backup is in place. Everybody has to sign in again");
    Ok(())
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqliteConnectOptions;

    use super::*;

    #[tokio::test]
    async fn an_accepted_backup_is_whole_without_what_lies_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let restore = Restore(Arc::new(Inner {
            data_dir: dir.path().to_owned(),
            secret_file: dir.path().join("secret"),
            step: Mutex::default(),
        }));
        let database = Unfinished::new(backup::new_name(dir.path())).unwrap();
        db::open_file(&database.0).await.unwrap().close().await;
        // As long as this one is there, closing the others leaves the changes beside the file.
        let mut other = SqliteConnectOptions::new()
            .filename(&database.0)
            .connect()
            .await
            .unwrap();
        sqlx::query("SELECT count(*) FROM server_setup")
            .execute(&mut other)
            .await
            .unwrap();
        let (_, public) = locked::new_code().unwrap();
        let checked = Checked {
            database,
            public,
            secret: [0; 32],
            made_at: 0,
            admins: Vec::new(),
            people: 0,
            passkey_only: 0,
        };

        let here = db::open(dir.path()).await.unwrap();
        let origin = "https://inn.example";
        restore.put(&checked, &here, origin).await.unwrap();
        // Only the file itself is brought in.
        let alone = dir.path().join("alone.db");
        let mut only = files::private(&alone, true).unwrap();
        io::copy(&mut File::open(dir.path().join(READY)).unwrap(), &mut only).unwrap();
        let new = db::open_file(&alone).await.unwrap();
        assert_eq!(setup::origin(&new).await.unwrap().as_deref(), Some(origin));
        let kept: Vec<u8> = sqlx::query_scalar("SELECT public FROM backup_settings")
            .fetch_one(&new)
            .await
            .unwrap();
        assert_eq!(kept, public);
        new.close().await;
        here.close().await;
        other.close().await.unwrap();
    }
}
