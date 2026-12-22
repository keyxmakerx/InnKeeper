//! The copies of the database that the server keeps in a folder of its own: made
//! every night or when an admin asks, and deleted after some days.
//!
//! Only files with a name of ours count. Whatever else is in the folder is never
//! listed, sent or deleted.

use std::{
    fmt, fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use inn_protocol::{BackupCopy, BackupFailure, BackupSettings, BackupTrouble, ErrorCode};
use sqlx::{Sqlite, SqliteConnection, SqlitePool, pool::PoolConnection};
use tokio::{
    runtime::Handle,
    sync::{OwnedMutexGuard, OwnedSemaphorePermit, Semaphore},
    task::{JoinHandle, spawn_blocking},
};

use crate::{
    backup::{self, Damaged, Failure},
    config::Config,
    error::ApiError,
    files,
    locked::{self, Public},
    secret::ServerSecret,
};

const DAY: i64 = 24 * 60 * 60;
/// After a failure, so that a full disk is not tried again and again.
const TRY_AGAIN: i64 = 60 * 60;
const LOOK_EVERY: Duration = Duration::from_secs(5 * 60);
const LONGEST_KEPT: u16 = 365;
/// By hand and at night together, so that nobody fills the disk by pressing.
const MOST_A_DAY: usize = 10;
const CODE_WAITS: Duration = Duration::from_secs(60 * 60);

/// Until an admin chooses.
const NOT_CHOSEN: BackupSettings = BackupSettings {
    nightly: false,
    hour: 3,
    keep_days: 14,
};

#[derive(Clone)]
pub struct Copies(Arc<Inner>);

struct Inner {
    data_dir: PathBuf,
    folder: PathBuf,
    /// Held while a copy is made: one at a time.
    working: Arc<tokio::sync::Mutex<()>>,
    /// In memory only. After a new start the next try says it again.
    failed: Mutex<Option<BackupFailure>>,
    /// The key of a restore code that nobody has typed back yet.
    waiting: Mutex<Option<(Public, Instant)>>,
    secret: ServerSecret,
    /// One download at a time.
    sending: Arc<Semaphore>,
}

impl fmt::Debug for Copies {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Copies")
    }
}

impl Copies {
    pub fn new(config: &Config, secret: &ServerSecret) -> Self {
        Self::in_folder(&config.data_dir, &config.backup_dir, secret)
    }

    fn in_folder(data_dir: &Path, folder: &Path, secret: &ServerSecret) -> Self {
        Self(Arc::new(Inner {
            data_dir: data_dir.to_owned(),
            folder: folder.to_owned(),
            working: Arc::default(),
            failed: Mutex::default(),
            waiting: Mutex::default(),
            secret: secret.clone(),
            sending: Arc::new(Semaphore::new(1)),
        }))
    }

    /// Makes a restore code. It is kept nowhere, and counts once it was typed back.
    pub fn new_code(&self) -> Result<String, ApiError> {
        let (code, public) = locked::new_code().map_err(|_| ApiError(ErrorCode::Internal))?;
        *self.waiting() = Some((public, Instant::now()));
        Ok(code)
    }

    /// The key of the code that waits, if this is it.
    pub fn confirmed(&self, code: &str) -> Result<Public, ApiError> {
        let typed = locked::public_of(code);
        let waiting = self.waiting().filter(|(_, at)| at.elapsed() < CODE_WAITS);
        waiting
            .map(|(public, _)| public)
            .filter(|public| typed.as_ref() == Some(public))
            .ok_or(ApiError(ErrorCode::BadRequest))
    }

    fn waiting(&self) -> MutexGuard<'_, Option<(Public, Instant)>> {
        let waiting = self.0.waiting.lock();
        waiting.unwrap_or_else(PoisonError::into_inner)
    }

    /// A place for a download. Keep it until the last byte is sent.
    pub fn sending(&self) -> Result<OwnedSemaphorePermit, ApiError> {
        let place = self.0.sending.clone().try_acquire_owned();
        place.map_err(|_| ApiError(ErrorCode::RateLimited))
    }

    pub fn working(&self) -> bool {
        self.0.working.try_lock().is_err()
    }

    pub fn failed(&self) -> Option<BackupFailure> {
        *self.failure()
    }

    fn failure(&self) -> MutexGuard<'_, Option<BackupFailure>> {
        self.0.failed.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The newest first.
    pub async fn list(&self, db: &SqlitePool) -> Result<Vec<BackupCopy>, ApiError> {
        let entries = match fs::read_dir(&self.0.folder) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            entries => entries.map_err(|_| ApiError(ErrorCode::Internal))?,
        };
        let mut copies = Vec::new();
        for entry in entries.flatten() {
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let Ok(found) = entry.metadata() else {
                continue;
            };
            if !found.is_file() {
                continue;
            }
            if let Some(made_at) = made_at(db, &name).await? {
                copies.push(BackupCopy {
                    name,
                    made_at,
                    bytes: found.len(),
                });
            }
        }
        copies.sort_by(|a, b| b.name.cmp(&a.name));
        Ok(copies)
    }

    /// Where a copy lies, if `name` is one of ours and is there.
    pub fn path(&self, name: &str) -> Result<PathBuf, ApiError> {
        let path = self.0.folder.join(name);
        // The first part keeps every other path away from the disk.
        let there = is_ours(name) && fs::symlink_metadata(&path).is_ok_and(|found| found.is_file());
        there.then_some(path).ok_or(ApiError(ErrorCode::NotFound))
    }

    pub fn remove(&self, name: &str) -> Result<(), ApiError> {
        fs::remove_file(self.path(name)?).map_err(|_| ApiError(ErrorCode::Internal))
    }

    /// Makes one in the background, because a proxy may not wait for a big one.
    pub async fn start(&self, db: &SqlitePool) -> Result<(), ApiError> {
        let copies = self.list(db).await?;
        let today = copies.iter().filter(|copy| copy.made_at > now() - DAY);
        if today.count() >= MOST_A_DAY {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        let mut db = db.acquire().await?;
        if public(&mut db).await?.is_none() {
            return Err(ApiError(ErrorCode::Conflict));
        }
        let place = self.0.working.clone().try_lock_owned();
        let place = place.map_err(|_| ApiError(ErrorCode::Conflict))?;
        self.clone().make(db, place);
        Ok(())
    }

    /// Works on a thread of its own, because it reads and writes files for a while.
    /// Answers whether it worked. If not, [`Self::failed`] says why.
    fn make(self, db: PoolConnection<Sqlite>, place: OwnedMutexGuard<()>) -> JoinHandle<bool> {
        let server = Handle::current();
        spawn_blocking(move || {
            let _place = place;
            server.block_on(self.make_here(db))
        })
    }

    async fn make_here(&self, mut db: PoolConnection<Sqlite>) -> bool {
        let made = self.try_make(&mut db).await;
        match &made {
            Ok(()) => tracing::info!("a backup was made"),
            Err(_) => tracing::warn!("a backup could not be made. The admin page says why"),
        }
        *self.failure() = made.as_ref().err().map(|error| BackupFailure {
            at: now(),
            why: trouble(error),
        });
        made.is_ok()
    }

    async fn try_make(&self, db: &mut SqliteConnection) -> Result<(), Failure> {
        files::private_dir(&self.0.folder)?;
        backup::clear_unfinished(&self.0.folder)?;
        // Once as it is copied, and once locked. Often that is the same disk.
        let needed = backup::size(&self.0.data_dir)?.saturating_mul(2);
        if ![&self.0.data_dir, &self.0.folder]
            .into_iter()
            .all(|folder| files::has_room(folder, needed))
        {
            return Err(io::Error::from(io::ErrorKind::StorageFull).into());
        }
        let public = public(&mut *db)
            .await
            .map_err(|_| "the database did not answer")?;
        let public = public.ok_or("there is no restore code")?;
        let made_at = now();
        let name: String = sqlx::query_scalar(
            "SELECT strftime('innkeeper-%Y-%m-%d-%H%M%S.backup', ?, 'unixepoch')",
        )
        .bind(made_at)
        .fetch_one(&mut *db)
        .await?;
        let target = self.0.folder.join(name);
        backup::to_locked(&self.0.data_dir, &self.0.secret, public, made_at, &target).await
    }

    /// Makes the nightly copies for as long as the server runs. One that was
    /// missed because the server was off is made at the next start.
    pub async fn keep_nightly(self, db: SqlitePool) {
        let mut turns = tokio::time::interval(LOOK_EVERY);
        loop {
            turns.tick().await;
            // A failure is logged where it happens. The next round tries again.
            let _ = self.nightly(&db, now()).await;
        }
    }

    async fn nightly(&self, db: &SqlitePool, now: i64) -> Result<(), ApiError> {
        let settings = settings(db).await?;
        if !settings.nightly {
            return Ok(());
        }
        let copies = self.list(db).await?;
        let newest = copies.first().map(|copy| copy.made_at);
        let failed = self.failed().map(|failure| failure.at);
        if !due(now, settings.hour, newest, failed) {
            return Ok(());
        }
        let Ok(place) = self.0.working.clone().try_lock_owned() else {
            return Ok(());
        };
        let made = self.clone().make(db.acquire().await?, place).await;
        if made.unwrap_or(false) {
            let oldest = now - i64::from(settings.keep_days) * DAY;
            for copy in copies.iter().filter(|copy| copy.made_at < oldest) {
                let _ = self.remove(&copy.name);
            }
        }
        Ok(())
    }
}

/// Whether the hour has come since the newest copy was made.
fn due(now: i64, hour: u8, newest: Option<i64>, failed: Option<i64>) -> bool {
    let hour = i64::from(hour) * 60 * 60;
    let last_turn = (now - hour).div_euclid(DAY) * DAY + hour;
    let made = newest.is_some_and(|newest| newest >= last_turn);
    let waits = failed.is_some_and(|failed| now - failed < TRY_AGAIN);
    !made && !waits
}

pub async fn settings(db: &SqlitePool) -> Result<BackupSettings, ApiError> {
    let row: Option<(bool, u8, u16)> =
        sqlx::query_as("SELECT nightly, hour, keep_days FROM backup_settings")
            .fetch_optional(db)
            .await?;
    Ok(
        row.map_or(NOT_CHOSEN, |(nightly, hour, keep_days)| BackupSettings {
            nightly,
            hour,
            keep_days,
        }),
    )
}

/// Answers whether this switched the nightly copies off.
pub async fn set(db: &mut SqliteConnection, settings: BackupSettings) -> Result<bool, ApiError> {
    if settings.hour > 23 || !(1..=LONGEST_KEPT).contains(&settings.keep_days) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let before: Option<bool> = sqlx::query_scalar("SELECT nightly FROM backup_settings")
        .fetch_optional(&mut *db)
        .await?;
    let before = before.ok_or(ApiError(ErrorCode::Conflict))?;
    sqlx::query("UPDATE backup_settings SET nightly = ?, hour = ?, keep_days = ?")
        .bind(settings.nightly)
        .bind(settings.hour)
        .bind(settings.keep_days)
        .execute(db)
        .await?;
    Ok(before && !settings.nightly)
}

/// What locks the copies. None until an admin has a restore code.
pub async fn public(db: &mut SqliteConnection) -> Result<Option<Public>, ApiError> {
    let found: Option<Vec<u8>> = sqlx::query_scalar("SELECT public FROM backup_settings")
        .fetch_optional(db)
        .await?;
    Ok(found.and_then(|public| public.try_into().ok()))
}

pub async fn set_public(db: &mut SqliteConnection, public: Public) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO backup_settings VALUES (1, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET public = excluded.public",
    )
    .bind(NOT_CHOSEN.nightly)
    .bind(NOT_CHOSEN.hour)
    .bind(NOT_CHOSEN.keep_days)
    .bind(&public[..])
    .execute(db)
    .await?;
    Ok(())
}

const PATTERN: &[u8] = b"innkeeper-0000-00-00-000000.backup";

/// Such as `innkeeper-2026-12-22-030000.backup`. Nothing else can be a path.
fn is_ours(name: &str) -> bool {
    let fits = |(letter, pattern): (&u8, &u8)| match pattern {
        b'0' => letter.is_ascii_digit(),
        _ => letter == pattern,
    };
    name.len() == PATTERN.len() && name.as_bytes().iter().zip(PATTERN).all(fits)
}

/// From the name, because a file's own date changes when it is copied. None if
/// the name is not ours or holds no date.
async fn made_at(db: &SqlitePool, name: &str) -> Result<Option<i64>, ApiError> {
    if !is_ours(name) {
        return Ok(None);
    }
    let (day, time) = (&name[10..20], &name[21..27]);
    let when = format!("{day} {}:{}:{}", &time[..2], &time[2..4], &time[4..]);
    Ok(sqlx::query_scalar("SELECT unixepoch(?)")
        .bind(when)
        .fetch_one(db)
        .await?)
}

fn trouble(error: &Failure) -> BackupTrouble {
    if error.is::<Damaged>() {
        return BackupTrouble::Damaged;
    }
    if let Some(error) = error.downcast_ref::<io::Error>() {
        return match error.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => BackupTrouble::NoRoom,
            io::ErrorKind::NotFound
            | io::ErrorKind::PermissionDenied
            | io::ErrorKind::NotADirectory
            | io::ErrorKind::AlreadyExists
            | io::ErrorKind::ReadOnlyFilesystem => BackupTrouble::Folder,
            _ => BackupTrouble::Other,
        };
    }
    let code = error
        .downcast_ref::<sqlx::Error>()
        .and_then(sqlx::Error::as_database_error)
        .and_then(|error| error.code()?.parse::<i32>().ok());
    // The last byte is the kind. The rest is detail.
    match code.map(|code| code & 0xff) {
        // SQLITE_FULL
        Some(13) => BackupTrouble::NoRoom,
        // SQLITE_READONLY, SQLITE_CANTOPEN
        Some(8 | 14) => BackupTrouble::Folder,
        // SQLITE_CORRUPT, SQLITE_NOTADB
        Some(11 | 26) => BackupTrouble::Damaged,
        _ => BackupTrouble::Other,
    }
}

fn now() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |since| since.as_secs().cast_signed())
}

/// For `Config`: beside the database, unless the settings name another place.
pub fn usual_folder(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;
    use crate::db;

    const NIGHT: i64 = 1_797_908_400; // 2026-12-22 03:00:00 UTC

    #[test]
    fn a_copy_is_due_once_a_night_and_after_a_night_that_was_missed() {
        assert_eq!(NIGHT % DAY, 3 * 60 * 60);
        assert!(due(NIGHT, 3, None, None));
        assert!(!due(NIGHT - 1, 3, Some(NIGHT - DAY), None));
        assert!(due(NIGHT, 3, Some(NIGHT - DAY), None));
        assert!(!due(NIGHT + DAY - 1, 3, Some(NIGHT), None));
        assert!(due(NIGHT + 5 * DAY + 7, 3, Some(NIGHT), None));
        // One that an admin made in the evening does not stand in for the night's.
        assert!(due(NIGHT, 3, Some(NIGHT - 60), None));
        assert!(!due(NIGHT + 60, 3, None, Some(NIGHT)));
        assert!(due(NIGHT + TRY_AGAIN, 3, None, Some(NIGHT)));
    }

    #[test]
    fn only_our_names_are_ours() {
        assert!(is_ours("innkeeper-2026-12-22-030000.backup"));
        for bad in [
            "",
            "innkeeper.db",
            "innkeeper-2026-12-22-03000/.backup",
            "../keeper-2026-12-22-030000.backup",
            "innkeeper-2026-12-22-030000.backup.unfinished",
        ] {
            assert!(!is_ours(bad), "{bad}");
        }
    }

    #[tokio::test]
    async fn old_copies_go_only_when_a_new_one_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("kept");
        fs::create_dir(&folder).unwrap();
        let db = db::open(dir.path()).await.unwrap();
        let secret = ServerSecret::load_or_create(&dir.path().join("secret")).unwrap();
        let copies = Copies::in_folder(dir.path(), &folder, &secret);
        let old = "innkeeper-2020-01-01-030000.backup";
        // The last one names no day.
        let others = ["letter.txt", "innkeeper-2020-19-01-030000.backup"];
        for name in [&[old], &others[..]].concat() {
            fs::write(folder.join(name), "old").unwrap();
        }
        copies.nightly(&db, now()).await.unwrap();
        assert_eq!(copies.list(&db).await.unwrap().len(), 1, "it is off");

        let settings = BackupSettings {
            nightly: true,
            ..NOT_CHOSEN
        };
        let mut writer = db.acquire().await.unwrap();
        let refused = set(&mut writer, settings).await.err();
        assert_eq!(refused, Some(ApiError(ErrorCode::Conflict)), "no code yet");
        let (code, public) = locked::new_code().unwrap();
        set_public(&mut writer, public).await.unwrap();
        set(&mut writer, settings).await.unwrap();
        drop(writer);

        // A file is in the way, so no folder can be there.
        let blocked = folder.join("letter.txt").join("copies");
        let blocked = Copies::in_folder(dir.path(), &blocked, &secret);
        let place = blocked.0.working.clone().lock_owned().await;
        assert!(
            !blocked
                .clone()
                .make(db.acquire().await.unwrap(), place)
                .await
                .unwrap()
        );
        assert_eq!(blocked.failed().unwrap().why, BackupTrouble::Folder);

        *copies.failure() = Some(BackupFailure {
            at: now(),
            why: BackupTrouble::NoRoom,
        });
        copies.nightly(&db, now()).await.unwrap();
        assert!(copies.path(old).is_ok(), "it waits after a failure");

        copies.nightly(&db, now() + TRY_AGAIN).await.unwrap();
        assert_eq!(copies.failed(), None);
        let left = copies.list(&db).await.unwrap();
        assert_eq!(left.len(), 1);
        assert!((now() - left[0].made_at).abs() < 60 && left[0].bytes > 4096);
        let file = fs::File::open(copies.path(&left[0].name).unwrap()).unwrap();
        assert!(locked::open(file, &code).is_ok());
        assert!(others.iter().all(|name| folder.join(name).exists()));
    }
}
