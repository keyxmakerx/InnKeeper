//! Copies of the database, and the way back. `docs/install.md` is the guide.
//!
//! A copy holds what the database holds: what users wrote stays locked, but
//! email addresses can be read. It leaves out the server secret on purpose,
//! because whoever has both can read the global AI keys.

use std::{
    error::Error,
    ffi::OsString,
    fs::{self, File, TryLockError},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use sqlx::{ConnectOptions, Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use uuid::Uuid;

use crate::{auth::admin, db, files, secret::ServerSecret};

type Failure = Box<dyn Error>;

/// Anything with this in its name was cut short and is of no use. SQLite adds
/// endings of its own.
const UNFINISHED: &str = ".unfinished";

/// What SQLite keeps beside a database. It applies what it finds there to
/// whatever database has that name, so none may be left from an earlier one.
const BESIDE: [&str; 3] = ["-wal", "-shm", "-journal"];

/// Emptied when a copy is brought back. Otherwise it would let someone in who
/// was signed out since, or make a used invite, emailed link or shared story
/// work again. A test asks for a decision on every new table.
pub const FORGOTTEN: [&str; 9] = [
    "sessions",
    "admin_sessions",
    "invites",
    "admin_setup",
    "email_links",
    "shares",
    "shown_vaults",
    "together_asks",
    "together_links",
];

/// Held by everything that uses the database, so that nobody replaces it
/// underneath. Let go when dropped, also by a crash.
pub struct InUse {
    _file: Option<File>,
}

impl InUse {
    pub fn mark(data_dir: &Path) -> Result<Self, Failure> {
        let file = lock_file(data_dir)?;
        match file.try_lock_shared() {
            Ok(()) => Ok(Self { _file: Some(file) }),
            Err(TryLockError::WouldBlock) => {
                Err("a backup is being brought back right now. Try again when it is done".into())
            }
            // Some mounted folders have no locks. `restore` refuses to work there.
            Err(TryLockError::Error(_)) => Ok(Self { _file: None }),
        }
    }
}

fn lock_file(data_dir: &Path) -> io::Result<File> {
    files::private(&data_dir.join("innkeeper.lock"), false)
}

/// Removes what a backup left behind when it was cut short.
pub fn clear_unfinished(data_dir: &Path) -> io::Result<()> {
    for entry in fs::read_dir(data_dir)? {
        let path = entry?.path();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if name.contains(UNFINISHED) {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

/// Writes a copy to a file that does not exist yet, while the server runs.
/// The file appears complete or not at all.
pub async fn to_file(data_dir: &Path, target: &Path) -> Result<(), Failure> {
    if target.exists() {
        return Err(format!("{} exists already. Choose another name", target.display()).into());
    }
    let mut name = target.file_name().ok_or("name a file")?.to_owned();
    name.push(UNFINISHED);
    let unfinished = Unfinished::new(target.with_file_name(name))?;
    copy(data_dir, &unfinished.0).await?;
    fs::rename(&unfinished.0, target)?;
    files::sync_folder_of(target)?;
    Ok(())
}

/// The same for a pipe, because a Docker image without a shell offers no better
/// way out. Needs room for a second copy in the data folder while it works.
pub async fn to_writer(data_dir: &Path, out: &mut impl Write) -> Result<(), Failure> {
    let unfinished = Unfinished::new(new_name(data_dir))?;
    copy(data_dir, &unfinished.0).await?;
    io::copy(&mut File::open(&unfinished.0)?, out)?;
    out.flush()?;
    Ok(())
}

async fn copy(data_dir: &Path, target: &Path) -> Result<(), Failure> {
    let _in_use = InUse::mark(data_dir)?;
    // An empty file is allowed here, and keeps the access it was made with.
    drop(files::private(target, true)?);
    let whole = std::path::absolute(target)?;
    let mut db = db::existing(data_dir).connect().await?;
    sqlx::query("VACUUM INTO ?")
        .bind(whole.to_str().ok_or("the file's name must be plain text")?)
        .execute(&mut db)
        .await?;
    db.close().await?;
    // SQLite does not wait for the disk here.
    File::open(target)?.sync_all()?;
    check(target).await
}

/// A copy of a damaged database is worse than an error, because it is found out
/// only when it is needed.
async fn check(file: &Path) -> Result<(), Failure> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .read_only(true)
        .disable_statement_logging();
    let found: Result<(String, i64), sqlx::Error> = async {
        let mut db = SqliteConnection::connect_with(&options).await?;
        let state = sqlx::query_scalar("PRAGMA integrity_check(1)")
            .fetch_one(&mut db)
            .await?;
        let ours = sqlx::query_scalar(
            "SELECT count(*) FROM sqlite_schema WHERE name IN ('_sqlx_migrations', 'users')",
        )
        .fetch_one(&mut db)
        .await?;
        db.close().await?;
        Ok((state, ours))
    }
    .await;
    match found {
        Ok((state, 2)) if state == "ok" => Ok(()),
        _ => Err("the copy is damaged, or is not an InnKeeper backup".into()),
    }
}

/// Puts a copy in the place of the database. The server must be stopped. Works
/// with copies made by this version or an older one.
pub async fn restore(
    data_dir: &Path,
    secret_file: &Path,
    source: &mut impl Read,
    replace: bool,
) -> Result<(), Failure> {
    files::private_dir(data_dir)?;
    let lock = lock_file(data_dir)?;
    lock.try_lock()
        .map_err(|_| "stop the server first: something is using the database")?;
    clear_unfinished(data_dir)?;
    if !replace && has_people(data_dir).await? {
        return Err(
            "there are accounts here already. To delete them and everything they \
                    wrote, and put the backup in their place, add --replace"
                .into(),
        );
    }

    let unfinished = Unfinished::new(new_name(data_dir))?;
    let mut file = files::private(&unfinished.0, true)?;
    io::copy(source, &mut file)?;
    file.sync_all()?;
    drop(file);
    check(&unfinished.0).await?;
    let pool = db::open_file(&unfinished.0).await.map_err(|error| {
        if matches!(&error, sqlx::Error::Migrate(why)
            if matches!(**why, sqlx::migrate::MigrateError::VersionMissing(_)))
        {
            "the backup was made by a newer InnKeeper. Update this one first".into()
        } else {
            Failure::from(error)
        }
    })?;
    if secret_file.exists() {
        let secret = ServerSecret::load_or_create(secret_file)?;
        fits(&pool, &secret).await?;
    }
    for table in FORGOTTEN {
        // Fixed names from above, never input.
        sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM {table}")))
            .execute(&pool)
            .await?;
    }
    // An old copy can bring back a player who was taken out since.
    sqlx::query("UPDATE together_stories SET waiting = 1")
        .execute(&pool)
        .await?;
    pool.close().await;
    File::open(&unfinished.0)?.sync_all()?;

    // What is left of the old database must not be applied to the new one.
    let database = db::file(data_dir);
    remove_beside(&database)?;
    fs::rename(&unfinished.0, &database)?;
    files::sync_folder_of(&database)?;
    Ok(())
}

/// Puts the server secret back, before the database that belongs to it.
pub async fn restore_secret(
    data_dir: &Path,
    secret_file: &Path,
    source: &mut impl Read,
) -> Result<(), Failure> {
    files::private_dir(data_dir)?;
    let lock = lock_file(data_dir)?;
    lock.try_lock()
        .map_err(|_| "stop the server first: something is using the database")?;
    let mut bytes = Vec::new();
    // One more than it may have, to notice a file that is too long.
    source.take(33).read_to_end(&mut bytes)?;
    let secret = ServerSecret::from_bytes(&bytes)
        .map_err(|_| "this is not a server secret: it must be 32 bytes long")?;
    if db::exists(data_dir) {
        let mut db = db::existing(data_dir).connect().await?;
        let fits = admin::secret_fits(&mut db, &secret).await?;
        db.close().await?;
        if !fits {
            return Err("this secret does not belong to the database that is here".into());
        }
    }
    files::write_new_private(secret_file, &bytes)?;
    Ok(())
}

/// Refuses a secret that belongs to another database. Every password would
/// look wrong, with nothing to say why.
pub async fn fits(pool: &sqlx::SqlitePool, secret: &ServerSecret) -> Result<(), Failure> {
    let mut db = pool.acquire().await?;
    if admin::secret_fits(&mut db, secret).await? {
        return Ok(());
    }
    Err(
        "the server secret and the database do not belong together, so nobody could \
         sign in with a password. Bring back the secret that was saved with this database"
            .into(),
    )
}

async fn has_people(data_dir: &Path) -> Result<bool, Failure> {
    if !db::exists(data_dir) {
        return Ok(false);
    }
    let pool = db::open(data_dir).await?;
    let found =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM admins)")
            .fetch_one(&pool)
            .await?;
    pool.close().await;
    Ok(found)
}

/// Removed when dropped, unless it was renamed by then.
struct Unfinished(PathBuf);

impl Unfinished {
    fn new(path: PathBuf) -> io::Result<Self> {
        remove(&path)?;
        remove_beside(&path)?;
        Ok(Self(path))
    }
}

impl Drop for Unfinished {
    fn drop(&mut self) {
        let _ = remove(&self.0);
        let _ = remove_beside(&self.0);
    }
}

/// Never the same twice, so nothing can be waiting beside it.
fn new_name(data_dir: &Path) -> PathBuf {
    data_dir.join(format!("copy-{}{UNFINISHED}", Uuid::new_v4().simple()))
}

fn remove_beside(database: &Path) -> io::Result<()> {
    for ending in BESIDE {
        let mut name: OsString = database.into();
        name.push(ending);
        remove(Path::new(&name))?;
    }
    Ok(())
}

fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}
