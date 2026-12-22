//! Limits, and the token counts they need. A count says who used how much on
//! which day, and nothing about when, with which model or for what.

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use inn_protocol::{Allowance, ErrorCode, OwnAllowance};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::error::ApiError;

const WINDOW: Duration = Duration::from_secs(60);

/// Kept in memory only, so no record of request times exists anywhere.
#[derive(Debug, Clone)]
pub(super) struct Limits {
    users: Arc<Mutex<HashMap<Uuid, Recent>>>,
    /// How many one user can have running at once.
    at_once: usize,
    /// How many one user can start within [`WINDOW`].
    per_window: usize,
}

#[derive(Debug, Default)]
struct Recent {
    running: usize,
    started: VecDeque<Instant>,
}

/// Held while a reply runs.
#[derive(Debug)]
pub(super) struct Turn {
    limits: Limits,
    user: Uuid,
}

impl Limits {
    pub fn new(at_once: usize, per_window: usize) -> Self {
        Self {
            users: Arc::default(),
            at_once,
            per_window,
        }
    }

    pub fn start(&self, user: Uuid) -> Result<Turn, ApiError> {
        self.start_at(user, Instant::now())
    }

    fn start_at(&self, user: Uuid, now: Instant) -> Result<Turn, ApiError> {
        let mut users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        let fresh = |started: &Instant| now.saturating_duration_since(*started) < WINDOW;
        // Forget everyone who has gone quiet, so the list cannot grow forever.
        users.retain(|_, recent| {
            recent.started.retain(fresh);
            recent.running > 0 || !recent.started.is_empty()
        });
        let recent = users.entry(user).or_default();
        if recent.running >= self.at_once || recent.started.len() >= self.per_window {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        recent.running += 1;
        recent.started.push_back(now);
        Ok(Turn {
            limits: self.clone(),
            user,
        })
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut users = self
            .limits
            .users
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(recent) = users.get_mut(&self.user) {
            recent.running -= 1;
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Tokens {
    pub input: u32,
    pub output: u32,
}

/// Sets how many tokens may be spent in a day: for one user, or with no user
/// for everyone who has no number of their own. `None` means no limit. Call it
/// in a transaction, because it takes two steps.
pub async fn set_allowance(
    db: &mut SqliteConnection,
    user: Option<Uuid>,
    daily_tokens: Option<u32>,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM token_allowances WHERE user_id IS ?")
        .bind(user)
        .execute(&mut *db)
        .await?;
    sqlx::query("INSERT INTO token_allowances (user_id, daily_tokens) VALUES (?, ?)")
        .bind(user)
        .bind(daily_tokens)
        .execute(db)
        .await?;
    Ok(())
}

/// The numbers above, with none for everyone if none was ever set.
pub async fn allowances(db: &SqlitePool) -> Result<Allowance, ApiError> {
    let rows: Vec<(Option<Uuid>, Option<u32>)> =
        sqlx::query_as("SELECT user_id, daily_tokens FROM token_allowances ORDER BY user_id")
            .fetch_all(db)
            .await?;
    Ok(allowance(&rows))
}

fn allowance(rows: &[(Option<Uuid>, Option<u32>)]) -> Allowance {
    let everyone = rows.iter().find(|(user, _)| user.is_none());
    Allowance {
        everyone: everyone.and_then(|(_, daily)| *daily),
        own: rows
            .iter()
            .filter_map(|&(user, daily)| user.map(|user| OwnAllowance { user, daily }))
            .collect(),
    }
}

/// Puts a user back on the allowance for everyone.
pub async fn clear_allowance(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM token_allowances WHERE user_id = ?")
        .bind(user)
        .execute(db)
        .await?;
    Ok(())
}

/// Refuses once today's tokens are spent. A reply that is already running may
/// go past the number.
pub(super) async fn check_allowance(db: &SqlitePool, user: Uuid) -> Result<(), ApiError> {
    let allowed: Option<Option<i64>> = sqlx::query_scalar(
        "SELECT daily_tokens FROM token_allowances WHERE user_id = ? OR user_id IS NULL \
         ORDER BY user_id IS NULL LIMIT 1",
    )
    .bind(user)
    .fetch_optional(db)
    .await?;
    let Some(allowed) = allowed.flatten() else {
        return Ok(());
    };
    let spent: Option<i64> = sqlx::query_scalar(
        "SELECT input_tokens + output_tokens FROM token_usage WHERE user_id = ? AND day = ?",
    )
    .bind(user)
    .bind(today())
    .fetch_optional(db)
    .await?;
    if spent.unwrap_or_default() < allowed {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::AllowanceSpent))
    }
}

pub(super) async fn record(db: &SqlitePool, user: Uuid, tokens: Tokens) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO token_usage (user_id, day, input_tokens, output_tokens) VALUES (?, ?, ?, ?) \
         ON CONFLICT (user_id, day) DO UPDATE SET \
         input_tokens = input_tokens + excluded.input_tokens, \
         output_tokens = output_tokens + excluded.output_tokens",
    )
    .bind(user)
    .bind(today())
    .bind(tokens.input)
    .bind(tokens.output)
    .execute(db)
    .await?;
    Ok(())
}

/// Sets how many pictures may be asked for in a day, like [`set_allowance`].
pub async fn set_picture_allowance(
    db: &mut SqliteConnection,
    user: Option<Uuid>,
    daily_pictures: Option<u32>,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM picture_allowances WHERE user_id IS ?")
        .bind(user)
        .execute(&mut *db)
        .await?;
    sqlx::query("INSERT INTO picture_allowances (user_id, daily_pictures) VALUES (?, ?)")
        .bind(user)
        .bind(daily_pictures)
        .execute(db)
        .await?;
    Ok(())
}

/// The same as [`allowances`], for pictures.
pub async fn picture_allowances(db: &SqlitePool) -> Result<Allowance, ApiError> {
    let rows: Vec<(Option<Uuid>, Option<u32>)> =
        sqlx::query_as("SELECT user_id, daily_pictures FROM picture_allowances ORDER BY user_id")
            .fetch_all(db)
            .await?;
    Ok(allowance(&rows))
}

/// Puts a user back on the allowance for everyone.
pub async fn clear_picture_allowance(
    db: &mut SqliteConnection,
    user: Uuid,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM picture_allowances WHERE user_id = ?")
        .bind(user)
        .execute(db)
        .await?;
    Ok(())
}

pub(super) async fn check_pictures(db: &SqlitePool, user: Uuid) -> Result<(), ApiError> {
    let allowed: Option<Option<i64>> = sqlx::query_scalar(
        "SELECT daily_pictures FROM picture_allowances WHERE user_id = ? OR user_id IS NULL \
         ORDER BY user_id IS NULL LIMIT 1",
    )
    .bind(user)
    .fetch_optional(db)
    .await?;
    let Some(allowed) = allowed.flatten() else {
        return Ok(());
    };
    let made: Option<i64> =
        sqlx::query_scalar("SELECT pictures FROM picture_usage WHERE user_id = ? AND day = ?")
            .bind(user)
            .bind(today())
            .fetch_optional(db)
            .await?;
    if made.unwrap_or_default() < allowed {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::AllowanceSpent))
    }
}

pub(super) async fn record_picture(db: &SqlitePool, user: Uuid) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO picture_usage (user_id, day, pictures) VALUES (?, ?, 1) \
         ON CONFLICT (user_id, day) DO UPDATE SET pictures = pictures + 1",
    )
    .bind(user)
    .bind(today())
    .execute(db)
    .await?;
    Ok(())
}

fn today() -> i64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    (since.as_secs() / 86_400) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_user_cannot_take_every_place() {
        let limits = Limits::new(4, 60);
        let (ada, ben) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let now = Instant::now();
        let mut running: Vec<Turn> = (0..4).map(|_| limits.start_at(ada, now).unwrap()).collect();
        assert!(limits.start_at(ada, now).is_err());
        assert!(limits.start_at(ben, now).is_ok());
        running.pop();
        assert!(limits.start_at(ada, now).is_ok());
    }

    #[test]
    fn the_rate_limit_passes_and_quiet_users_are_forgotten() {
        let limits = Limits::new(4, 60);
        let ada = Uuid::from_u128(1);
        let now = Instant::now();
        for _ in 0..60 {
            limits.start_at(ada, now).unwrap();
        }
        assert!(limits.start_at(ada, now).is_err());
        assert!(limits.start_at(ada, now + WINDOW).is_ok());
        let _ = limits.start_at(Uuid::from_u128(2), now + WINDOW * 3);
        assert_eq!(limits.users.lock().unwrap().len(), 1);
    }
}
