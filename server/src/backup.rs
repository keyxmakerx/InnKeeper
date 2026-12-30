//! Copies of the database, and the way back. `docs/install.md` is the guide.
//!
//! A copy holds what the database holds: what users wrote stays locked, but
//! email addresses can be read. It leaves out the server secret on purpose,
//! because whoever has both can read the global AI keys.

use std::{
    error::Error,
    ffi::OsString,
    fmt,
    fs::{self, File, TryLockError},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use sqlx::{
    ConnectOptions, Connection, SqliteConnection, migrate::MigrateError,
    sqlite::SqliteConnectOptions,
};
use uuid::Uuid;

use crate::{
    auth::admin,
    db, files,
    locked::{self, Public},
    secret::ServerSecret,
};

pub type Failure = Box<dyn Error>;

/// What was copied is not a whole database of ours.
#[derive(Debug)]
pub struct Damaged;

impl fmt::Display for Damaged {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the copy is damaged, or is not an InnKeeper backup")
    }
}

impl Error for Damaged {}

/// The copy is from a later version, which this one cannot read.
#[derive(Debug)]
pub struct Newer;

impl fmt::Display for Newer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the backup was made by a newer InnKeeper. Update this one first")
    }
}

impl Error for Newer {}

/// Anything with this in its name was cut short and is of no use. SQLite adds
/// endings of its own.
const UNFINISHED: &str = ".unfinished";

/// What SQLite keeps beside a database. It applies what it finds there to
/// whatever database has that name, so none may be left from an earlier one.
const BESIDE: [&str; 3] = ["-wal", "-shm", "-journal"];

/// Emptied when a copy is brought back. Otherwise it would let someone in who
/// was signed out since, or make a used invite, emailed link or shared story
/// work again. A test asks for a decision on every new table.
pub const FORGOTTEN: [&str; 11] = [
    "sessions",
    "admin_sessions",
    "invites",
    "admin_setup",
    "email_links",
    "shares",
    "shown_vaults",
    "token_usage",
    "picture_usage",
    "together_asks",
    "together_links",
];

/// What one person used today, and the addresses of people who asked for an account.
/// Not even the copy itself holds it, because copies are kept for longer than a day.
const LEFT_OUT: [&str; 3] = ["token_usage", "picture_usage", "invites"];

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

pub(crate) fn lock_file(data_dir: &Path) -> io::Result<File> {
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
    let emptied = leave_out(target).await;
    // SQLite does not wait for the disk here.
    File::open(target)?.sync_all()?;
    match check(target).await {
        // An older program may still copy it.
        Err(error) if error.is::<Newer>() => {}
        checked => checked?,
    }
    // Later, because a damaged copy is the better reason.
    Ok(emptied?)
}

async fn leave_out(file: &Path) -> Result<(), sqlx::Error> {
    let mut db = SqliteConnectOptions::new()
        .filename(file)
        // Nothing may stay in the pages, or in a file beside this one.
        .pragma("secure_delete", "ON")
        .pragma("journal_mode", "MEMORY")
        .disable_statement_logging()
        .connect()
        .await?;
    for table in LEFT_OUT {
        // A later version may have done away with it.
        let there: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?)",
        )
        .bind(table)
        .fetch_one(&mut db)
        .await?;
        if there {
            // Fixed names from above, never input.
            sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM {table}")))
                .execute(&mut db)
                .await?;
        }
    }
    db.close().await
}

/// A copy of a damaged database is worse than an error, because it is found out
/// only when it is needed. What comes from outside may also be made to do harm,
/// so nothing in it is used before it has exactly the shape of ours.
pub(crate) async fn check(file: &Path) -> Result<(), Failure> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .read_only(true)
        .pragma("trusted_schema", "OFF")
        .pragma("cell_size_check", "ON")
        .disable_statement_logging();
    let looked: Result<Found, sqlx::Error> = async {
        let mut db = SqliteConnection::connect_with(&options).await?;
        let found = shape(&mut db).await?;
        if !found.iter().any(|(name, ..)| name == "_sqlx_migrations") {
            return Ok(Found::Damaged);
        }
        // In the order in which they ran, which is not always that of their dates.
        let ran: Vec<i64> =
            sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY rowid")
                .fetch_all(&mut db)
                .await?;
        let newest = db::MIGRATIONS.iter().map(|one| one.version).max();
        let newer = ran.iter().max().copied() > newest;
        if !newer && shape_after(&ran).await?.as_ref() != Some(&found) {
            return Ok(Found::Damaged);
        }
        let state: String = sqlx::query_scalar("PRAGMA integrity_check(1)")
            .fetch_one(&mut db)
            .await?;
        db.close().await?;
        Ok(match state.as_str() {
            "ok" if newer => Found::Newer,
            "ok" => Found::Ours,
            _ => Found::Damaged,
        })
    }
    .await;
    match looked {
        Ok(Found::Ours) => Ok(()),
        Ok(Found::Newer) => Err(Newer.into()),
        Ok(Found::Damaged) | Err(_) => Err(Damaged.into()),
    }
}

enum Found {
    Ours,
    Newer,
    Damaged,
}

/// Every table, index, trigger and view, with how it was made. A list, because a
/// trigger may have the same name as a table. `ANALYZE` and `PRAGMA optimize` add
/// tables of their own: never run them here, or every backup counts as damaged.
type Shape = Vec<(String, String, String, Option<String>)>;

async fn shape(db: &mut SqliteConnection) -> Result<Shape, sqlx::Error> {
    sqlx::query_as("SELECT name, type, tbl_name, sql FROM sqlite_schema ORDER BY 1, 2, 3, 4")
        .fetch_all(db)
        .await
}

/// What a database of ours looks like after these migrations. None if one of
/// them is not ours.
async fn shape_after(ran: &[i64]) -> Result<Option<Shape>, sqlx::Error> {
    let mut db = SqliteConnection::connect("sqlite::memory:").await?;
    // Only the table that notes them.
    db::MIGRATIONS.run_to(0, &mut db).await?;
    for version in ran {
        let Some(one) = db::MIGRATIONS.iter().find(|one| one.version == *version) else {
            return Ok(None);
        };
        sqlx::raw_sql(one.sql.clone()).execute(&mut db).await?;
    }
    shape(&mut db).await.map(Some)
}

/// How much room the database takes, with what waits beside it.
pub(crate) fn size(data_dir: &Path) -> io::Result<u64> {
    let database = db::file(data_dir);
    let mut waiting = OsString::from(&database);
    waiting.push("-wal");
    let waiting = fs::metadata(waiting).map_or(0, |found| found.len());
    Ok(fs::metadata(database)?.len().saturating_add(waiting))
}

/// Makes a copy that only the restore code of `public` opens, with the server
/// secret inside. The file appears complete or not at all. Reads and writes for a
/// while without a pause, so it wants a thread of its own.
pub async fn to_locked(
    data_dir: &Path,
    secret: &ServerSecret,
    public: Public,
    made_at: i64,
    target: &Path,
) -> Result<(), Failure> {
    // The open copy stays in the data folder, where the database itself is.
    let plain = Unfinished::new(new_name(data_dir))?;
    copy(data_dir, &plain.0).await?;
    let mut name = target.file_name().ok_or("name a file")?.to_owned();
    name.push(UNFINISHED);
    let unfinished = Unfinished::new(target.with_file_name(name))?;
    let database = File::open(&plain.0)?;
    let mut file = files::private(&unfinished.0, true)?;
    let before = secret.with_date(made_at);
    let check = locked::lock(&mut before.as_slice().chain(database), &mut file, &public)?;
    file.sync_all()?;
    check.read_all(File::open(&unfinished.0)?)?;
    fs::rename(&unfinished.0, target)?;
    files::sync_folder_of(target)?;
    Ok(())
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
    let secret = secret_file
        .exists()
        .then(|| ServerSecret::load_or_create(secret_file))
        .transpose()?;
    prepare(&unfinished.0, secret.as_ref()).await?;

    put_in_place(&unfinished.0, data_dir)?;
    Ok(())
}

pub(crate) fn put_in_place(file: &Path, data_dir: &Path) -> io::Result<()> {
    // What is left of the old database must not be applied to the new one.
    let database = db::file(data_dir);
    remove_beside(&database)?;
    fs::rename(file, &database)?;
    files::sync_folder_of(&database)
}

/// Brings a checked copy up to this version, and empties what must not come back.
pub(crate) async fn prepare(file: &Path, secret: Option<&ServerSecret>) -> Result<(), Failure> {
    let pool = db::open_file(file).await.map_err(|error| {
        let sqlx::Error::Migrate(why) = &error else {
            return Failure::from(error);
        };
        match **why {
            MigrateError::VersionMissing(_) => Newer.into(),
            MigrateError::VersionMismatch(_) => Damaged.into(),
            _ => error.into(),
        }
    })?;
    if let Some(secret) = secret {
        fits(&pool, secret).await?;
    }
    for table in FORGOTTEN {
        // Fixed names from above, never input.
        sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM {table}")))
            .execute(&pool)
            .await?;
    }
    // An admin may have closed the sign-up since.
    sqlx::query("UPDATE joining SET open = 0")
        .execute(&pool)
        .await?;
    // An old copy can bring back a player who was taken out since.
    sqlx::query("UPDATE together_stories SET waiting = 1")
        .execute(&pool)
        .await?;
    if !db::close_into_one_file(pool).await? {
        return Err("something else is using the copy. Try again".into());
    }
    File::open(file)?.sync_all()?;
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

pub(crate) async fn has_people(data_dir: &Path) -> Result<bool, Failure> {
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
pub(crate) struct Unfinished(pub PathBuf);

impl Unfinished {
    pub fn new(path: PathBuf) -> io::Result<Self> {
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
pub(crate) fn new_name(data_dir: &Path) -> PathBuf {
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

pub(crate) fn remove(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_prepared_copy_is_whole_without_what_lies_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("copy.db");
        let open = "UPDATE joining SET open = 1";
        let pool = db::open_file(&file).await.unwrap();
        sqlx::query(open).execute(&pool).await.unwrap();
        pool.close().await;
        // As long as this one is there, closing the others leaves the changes beside the file.
        let mut other = SqliteConnectOptions::new()
            .filename(&file)
            .connect()
            .await
            .unwrap();
        let is_open = "SELECT count(*) FROM joining WHERE open";
        let found: i64 = sqlx::query_scalar(is_open)
            .fetch_one(&mut other)
            .await
            .unwrap();
        assert_eq!(found, 1);

        prepare(&file, None).await.unwrap();
        // Only the file itself is put in place.
        let alone = dir.path().join("alone.db");
        let mut only = files::private(&alone, true).unwrap();
        io::copy(&mut File::open(&file).unwrap(), &mut only).unwrap();
        let pool = db::open_file(&alone).await.unwrap();
        let found: i64 = sqlx::query_scalar(is_open).fetch_one(&pool).await.unwrap();
        assert_eq!(found, 0);
        pool.close().await;
        other.close().await.unwrap();
    }
}
