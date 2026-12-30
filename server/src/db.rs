use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use sqlx::{
    ConnectOptions, Connection, SqliteConnection, SqlitePool,
    migrate::Migrator,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};

/// Everything the database went through, in order.
pub static MIGRATIONS: Migrator = sqlx::migrate!();

const FILE: &str = "innkeeper.db";

pub fn file(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

pub fn exists(data_dir: &Path) -> bool {
    file(data_dir).exists()
}

/// For a single connection to the database as it is, without upgrading it.
pub fn existing(data_dir: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(file(data_dir))
        .busy_timeout(Duration::from_secs(5))
        .disable_statement_logging()
}

/// Opens the database in `data_dir`, creating and upgrading it as needed.
pub async fn open(data_dir: &Path) -> Result<SqlitePool, sqlx::Error> {
    open_file(&file(data_dir)).await
}

pub async fn open_file(file: &Path) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5))
        // Overwrite deleted content instead of leaving it in free pages.
        .pragma("secure_delete", "ON");
    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(options)
        .await?;
    MIGRATIONS.run(&pool).await?;
    Ok(pool)
}

/// How long deleted text can stay in the write-ahead file.
const EMPTY_EVERY: Duration = Duration::from_secs(5 * 60);

/// Emptying holds up everyone who wants to write, so it gives up quickly when
/// something else is using the database.
const EMPTY_WAIT: Duration = Duration::from_millis(200);

/// Empties the write-ahead file regularly, for as long as the server runs.
/// Changes go there first, and SQLite leaves them in it long after they have
/// reached the database, so it would still hold what a user deleted.
/// Closing the database removes the file.
pub async fn keep_clean(db: SqlitePool) {
    let mut turns = tokio::time::interval(EMPTY_EVERY);
    loop {
        turns.tick().await;
        match empty_write_ahead(&db).await {
            Ok(true) => {}
            Ok(false) => tracing::warn!(
                "the write-ahead file was not emptied, because something is using the database"
            ),
            Err(error) => {
                let kind = error.as_database_error().map(|e| e.kind());
                tracing::warn!(?kind, "the write-ahead file was not emptied");
            }
        }
    }
}

/// Closes it so that the file holds everything and can be moved by itself. Closing alone is
/// not enough: if two connections end at the same moment, each leaves the write-ahead file to
/// the other. False if something else was in the way.
pub async fn close_into_one_file(db: SqlitePool) -> Result<bool, sqlx::Error> {
    db.close().await;
    empty_write_ahead(&db).await
}

/// False if something was in the way. The next turn tries again.
async fn empty_write_ahead(db: &SqlitePool) -> Result<bool, sqlx::Error> {
    let options = (*db.connect_options()).clone().busy_timeout(EMPTY_WAIT);
    let mut connection = SqliteConnection::connect_with(&options).await?;
    // SQLite reports this in the answer and not as an error.
    let busy: i64 = sqlx::query_scalar("PRAGMA wal_checkpoint(TRUNCATE)")
        .fetch_one(&mut connection)
        .await?;
    connection.close().await?;
    Ok(busy == 0)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    const MARK: &str = "zebra-marker-1190";

    fn files_with_mark(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|file| file.unwrap())
            .filter(|file| {
                let bytes = fs::read(file.path()).unwrap();
                bytes
                    .windows(MARK.len())
                    .any(|part| part == MARK.as_bytes())
            })
            .map(|file| file.file_name().into_string().unwrap())
            .collect()
    }

    async fn written_and_deleted(dir: &Path) -> SqlitePool {
        let db = open(dir).await.unwrap();
        for sql in [
            "CREATE TABLE notes (text TEXT NOT NULL) STRICT",
            "INSERT INTO notes VALUES ('zebra-marker-1190')",
            "DELETE FROM notes",
        ] {
            sqlx::query(sql).execute(&db).await.unwrap();
        }
        let left = files_with_mark(dir);
        assert_eq!(left, ["innkeeper.db-wal"], "the test proves nothing");
        db
    }

    #[tokio::test]
    async fn deleted_text_leaves_the_disk_while_the_server_runs() {
        let dir = tempfile::tempdir().unwrap();
        let db = written_and_deleted(dir.path()).await;
        let cleaning = tokio::spawn(keep_clean(db.clone()));
        for _ in 0..100 {
            if files_with_mark(dir.path()).is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        cleaning.abort();
        assert!(files_with_mark(dir.path()).is_empty());
    }

    #[tokio::test]
    async fn a_long_read_is_noticed_and_holds_nobody_up() {
        let dir = tempfile::tempdir().unwrap();
        let db = written_and_deleted(dir.path()).await;
        let mut reading = db.begin().await.unwrap();
        sqlx::query("SELECT * FROM notes")
            .fetch_all(&mut *reading)
            .await
            .unwrap();
        // The file can only be emptied up to where the reader is.
        sqlx::query("INSERT INTO notes VALUES ('later')")
            .execute(&db)
            .await
            .unwrap();
        let started = std::time::Instant::now();
        let (emptied, written) = tokio::join!(
            empty_write_ahead(&db),
            sqlx::query("INSERT INTO notes VALUES ('meanwhile')").execute(&db),
        );
        assert!(!emptied.unwrap());
        written.unwrap();
        assert!(started.elapsed() < Duration::from_secs(2));

        reading.commit().await.unwrap();
        assert!(empty_write_ahead(&db).await.unwrap());
        assert!(files_with_mark(dir.path()).is_empty());
    }

    #[tokio::test]
    async fn closing_leaves_no_deleted_text_behind() {
        let dir = tempfile::tempdir().unwrap();
        written_and_deleted(dir.path()).await.close().await;
        assert!(files_with_mark(dir.path()).is_empty());
        assert!(!dir.path().join("innkeeper.db-wal").exists());
    }
}
