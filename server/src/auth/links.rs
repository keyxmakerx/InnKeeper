//! Links sent by email. The database holds only a hash of each.

use inn_protocol::{ErrorCode, Private};
use sqlx::{SqliteConnection, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use super::{now, token};
use crate::error::ApiError;

const HOUR: i64 = 60 * 60;

#[derive(Clone, Copy)]
pub enum Purpose {
    Confirm,
    Reset,
}

impl Purpose {
    const fn name(self) -> &'static str {
        match self {
            Self::Confirm => "confirm",
            Self::Reset => "reset",
        }
    }

    const fn valid_for(self) -> i64 {
        match self {
            Self::Confirm => 24 * HOUR,
            Self::Reset => HOUR / 2,
        }
    }
}

pub struct Link {
    hash: token::Hash,
    purpose: Purpose,
    pub user: Uuid,
    pub email: String,
}

pub async fn create(
    db: impl SqliteExecutor<'_>,
    purpose: Purpose,
    user: Uuid,
    email: &str,
) -> Result<Private<String>, ApiError> {
    let (token, hash) = token::create()?;
    sqlx::query(
        "INSERT INTO email_links (token_hash, user_id, purpose, email, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&hash[..])
    .bind(user)
    .bind(purpose.name())
    .bind(email)
    .bind(now())
    .bind(now() + purpose.valid_for())
    .execute(db)
    .await?;
    Ok(token)
}

/// How many of a user's links were made after a moment.
pub async fn count_since(
    db: impl SqliteExecutor<'_>,
    purpose: Purpose,
    user: Uuid,
    since: i64,
) -> Result<i64, ApiError> {
    let sql = "SELECT COUNT(*) FROM email_links
               WHERE user_id = ? AND purpose = ? AND created_at > ?";
    Ok(sqlx::query_scalar(sql)
        .bind(user)
        .bind(purpose.name())
        .bind(since)
        .fetch_one(db)
        .await?)
}

pub async fn find(
    db: &SqlitePool,
    purpose: Purpose,
    token: &Private<String>,
) -> Result<Link, ApiError> {
    let gone = ApiError(ErrorCode::NotFound);
    let hash = token::hash(token.expose()).ok_or(gone)?;
    let (user, email) = sqlx::query_as(
        "SELECT user_id, email FROM email_links
         WHERE token_hash = ? AND purpose = ? AND expires_at > ?",
    )
    .bind(&hash[..])
    .bind(purpose.name())
    .bind(now())
    .fetch_optional(db)
    .await?
    .ok_or(gone)?;
    Ok(Link {
        hash,
        purpose,
        user,
        email,
    })
}

/// Uses a link up, and with it the user's others of the same kind.
pub async fn spend(db: &mut SqliteConnection, link: &Link) -> Result<(), ApiError> {
    let used = sqlx::query("DELETE FROM email_links WHERE token_hash = ?")
        .bind(&link.hash[..])
        .execute(&mut *db)
        .await?
        .rows_affected();
    if used != 1 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    cancel(db, link.purpose, link.user).await
}

pub async fn cancel(
    db: &mut SqliteConnection,
    purpose: Purpose,
    user: Uuid,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM email_links WHERE user_id = ? AND purpose = ?")
        .bind(user)
        .bind(purpose.name())
        .execute(db)
        .await?;
    Ok(())
}

pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM email_links WHERE expires_at <= ?")
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}
