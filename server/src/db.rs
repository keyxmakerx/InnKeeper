use std::{path::Path, time::Duration};

use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};

const FILE: &str = "innkeeper.db";

pub fn exists(data_dir: &Path) -> bool {
    data_dir.join(FILE).exists()
}

/// Opens the database in `data_dir`, creating and upgrading it as needed.
pub async fn open(data_dir: &Path) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(data_dir.join(FILE))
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
    sqlx::migrate!().run(&pool).await?;
    Ok(pool)
}

/// How long deleted text can stay in the write-ahead file.
const EMPTY_EVERY: Duration = Duration::from_secs(5 * 60);

/// Empties the write-ahead file regularly, for as long as the server runs. Changes go there first, and SQLite leaves them in it long after
/// they have reached the database, so it would still hold what a user deleted.
/// Closing the database removes the file.
pub async fn keep_clean(db: SqlitePool) {
    let mut turns = tokio::time::interval(EMPTY_EVERY);
    loop {
        turns.tick().await;
        // If the database is busy, SQLite leaves the rest for the next turn.
        if let Err(error) = empty_write_ahead(&db).await {
            tracing::warn!(kind = ?error.as_database_error().map(|e| e.kind()), "the write-ahead file was not emptied");
        }
    }
}

async fn empty_write_ahead(db: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
        .execute(db)
        .await?;
    Ok(())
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
    async fn closing_leaves_no_deleted_text_behind() {
        let dir = tempfile::tempdir().unwrap();
        written_and_deleted(dir.path()).await.close().await;
        assert!(files_with_mark(dir.path()).is_empty());
        assert!(!dir.path().join("innkeeper.db-wal").exists());
    }
}
