//! Links sent by email, and those to a new password that an admin makes. The
//! database holds only a hash of each.

use inn_protocol::{ErrorCode, Private};
use sqlx::{SqliteConnection, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use super::{now, token};
use crate::error::ApiError;

const HOUR: i64 = 60 * 60;
const DAY: i64 = 24 * HOUR;

#[derive(Clone, Copy)]
pub enum Purpose {
    Confirm,
    Reset,
    /// A reset that an admin gives to the person. The same but for how long it
    /// works, and that is also how it is known again.
    ResetByAdmin,
}

impl Purpose {
    const fn name(self) -> &'static str {
        match self {
            Self::Confirm => "confirm",
            Self::Reset | Self::ResetByAdmin => "reset",
        }
    }

    const fn valid_for(self) -> i64 {
        match self {
            Self::Confirm | Self::ResetByAdmin => DAY,
            Self::Reset => HOUR / 2,
        }
    }
}

pub struct Link {
    hash: token::Hash,
    purpose: Purpose,
    pub user: Uuid,
    pub email: String,
    /// The one session in which a link that confirms an address works.
    pub session: Option<Uuid>,
    pub by_admin: bool,
}

pub async fn create(
    db: impl SqliteExecutor<'_>,
    purpose: Purpose,
    user: Uuid,
    session: Option<Uuid>,
    email: &str,
) -> Result<Private<String>, ApiError> {
    let (token, hash) = token::create()?;
    sqlx::query(
        "INSERT INTO email_links (token_hash, user_id, purpose, email, session_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&hash[..])
    .bind(user)
    .bind(purpose.name())
    .bind(email)
    .bind(session)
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
    let (user, email, session, lifetime): (_, _, _, i64) = sqlx::query_as(
        "SELECT user_id, email, session_id, expires_at - created_at FROM email_links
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
        session,
        by_admin: matches!(purpose, Purpose::Reset) && lifetime > HOUR,
    })
}

/// Uses a link up, and with it the user's others of the same kind.
pub async fn spend(db: &mut SqliteConnection, link: &Link) -> Result<(), ApiError> {
    let sql = "UPDATE email_links SET expires_at = 0 WHERE token_hash = ? AND expires_at > ?";
    let used = sqlx::query(sql)
        .bind(&link.hash[..])
        .bind(now())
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
    let sql = match purpose {
        // They stay in the list for a day, because they are counted.
        Purpose::Confirm => {
            "UPDATE email_links SET expires_at = 0 WHERE user_id = ? AND purpose = ?"
        }
        Purpose::Reset | Purpose::ResetByAdmin => {
            "DELETE FROM email_links WHERE user_id = ? AND purpose = ?"
        }
    };
    sqlx::query(sql)
        .bind(user)
        .bind(purpose.name())
        .execute(db)
        .await?;
    Ok(())
}

/// Voids every link of a user. Called when what protects the account changes, so
/// that nothing a stranger has asked for before outlives it.
pub async fn cancel_all(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    cancel(db, Purpose::Confirm, user).await?;
    cancel(db, Purpose::Reset, user).await
}

pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM email_links WHERE expires_at <= ? AND created_at <= ?")
        .bind(now())
        .bind(now() - DAY)
        .execute(db)
        .await?;
    Ok(())
}
