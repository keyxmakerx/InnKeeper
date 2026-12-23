//! Limits, and the counts they need. What one person used is written down only while
//! they have a daily limit, only for today, and is never shown to an admin. Beside
//! that there is one number for each service and week, for everyone together.

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use inn_protocol::{Allowance, DailyUse, ErrorCode, OwnAllowance, OwnUse};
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
        .execute(&mut *db)
        .await?;
    forget_tokens(db).await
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
        .execute(&mut *db)
        .await?;
    forget_tokens(db).await
}

/// Deletes today's count of everyone who has no limit now. A number of their own
/// goes before the one for everyone.
async fn forget_tokens(db: &mut SqliteConnection) -> Result<(), ApiError> {
    sqlx::query(
        "DELETE FROM token_usage WHERE (SELECT daily_tokens FROM token_allowances a \
         WHERE a.user_id = token_usage.user_id OR a.user_id IS NULL \
         ORDER BY a.user_id IS NULL LIMIT 1) IS NULL",
    )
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

/// Counts a reply. Without a limit for this user, nothing says that it was theirs.
pub(super) async fn record(
    db: &SqlitePool,
    user: Uuid,
    service: Uuid,
    tokens: Tokens,
) -> Result<(), ApiError> {
    spend(db, user, tokens).await?;
    count_for_all(db, service, Counted::Requests).await
}

async fn spend(db: &SqlitePool, user: Uuid, tokens: Tokens) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO token_usage (user_id, day, input_tokens, output_tokens) \
         SELECT ?1, ?2, ?3, ?4 WHERE (SELECT daily_tokens FROM token_allowances \
         WHERE user_id = ?1 OR user_id IS NULL ORDER BY user_id IS NULL LIMIT 1) IS NOT NULL \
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

/// Counts one part that was read aloud: for everyone together on a line of its own,
/// and as tokens for the user, unless it was free.
pub(super) async fn record_speech(
    db: &SqlitePool,
    user: Uuid,
    service: Uuid,
    tokens: Option<Tokens>,
) -> Result<(), ApiError> {
    if let Some(tokens) = tokens {
        spend(db, user, tokens).await?;
    }
    count_for_all(db, service, Counted::Spoken).await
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
        .execute(&mut *db)
        .await?;
    forget_pictures(db).await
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
        .execute(&mut *db)
        .await?;
    forget_pictures(db).await
}

/// Deletes today's count of everyone who has no limit now. A number of their own
/// goes before the one for everyone.
async fn forget_pictures(db: &mut SqliteConnection) -> Result<(), ApiError> {
    sqlx::query(
        "DELETE FROM picture_usage WHERE (SELECT daily_pictures FROM picture_allowances a \
         WHERE a.user_id = picture_usage.user_id OR a.user_id IS NULL \
         ORDER BY a.user_id IS NULL LIMIT 1) IS NULL",
    )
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

/// The same as [`record`], for a picture.
pub(super) async fn record_picture(
    db: &SqlitePool,
    user: Uuid,
    service: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO picture_usage (user_id, day, pictures) \
         SELECT ?1, ?2, 1 WHERE (SELECT daily_pictures FROM picture_allowances \
         WHERE user_id = ?1 OR user_id IS NULL ORDER BY user_id IS NULL LIMIT 1) IS NOT NULL \
         ON CONFLICT (user_id, day) DO UPDATE SET pictures = pictures + 1",
    )
    .bind(user)
    .bind(today())
    .execute(db)
    .await?;
    count_for_all(db, service, Counted::Requests).await
}

/// Replies and pictures, or parts that were read aloud.
enum Counted {
    Requests,
    Spoken,
}

/// Adds one to this week's number, unless the service was removed meanwhile. Always
/// after the row that a limit needs, which has to be there even if this fails.
async fn count_for_all(db: &SqlitePool, service: Uuid, what: Counted) -> Result<(), ApiError> {
    let (requests, spoken) = match what {
        Counted::Requests => (1, 0),
        Counted::Spoken => (0, 1),
    };
    sqlx::query(
        "INSERT INTO service_totals (service_id, week, requests, spoken) \
         SELECT id, ?, ?, ? FROM services WHERE id = ? \
         ON CONFLICT (service_id, week) DO UPDATE SET \
         requests = requests + excluded.requests, spoken = spoken + excluded.spoken",
    )
    .bind(week_of(today()))
    .bind(requests)
    .bind(spoken)
    .bind(service)
    .execute(db)
    .await?;
    Ok(())
}

/// How many weeks an admin sees. The one that still runs is not among them, because
/// watching it grow would show who is here.
const WEEKS: i64 = 4;

/// With fewer people, the total would say what one of them does.
const ENOUGH_PEOPLE: i64 = 3;

/// How often each service was asked.
pub struct Totals {
    weeks: usize,
    services: HashMap<Uuid, Weeks>,
}

/// The numbers of one service, the oldest first.
#[derive(Default)]
pub struct Weeks {
    pub requests: Vec<u32>,
    pub spoken: Vec<u32>,
}

impl Totals {
    /// `None` if no week may be shown.
    pub fn take(&mut self, service: Uuid) -> Option<Weeks> {
        let none = || Weeks::none(self.weeks);
        (self.weeks > 0).then(|| self.services.remove(&service).unwrap_or_else(none))
    }
}

impl Weeks {
    fn none(weeks: usize) -> Self {
        Self {
            requests: vec![0; weeks],
            spoken: vec![0; weeks],
        }
    }
}

/// How often each service was asked in the last finished weeks, rounded up to tens
/// for the same reason. A week counts only if enough of the people who are here now
/// had joined before it began, which is worked out anew each time.
pub async fn totals(db: &SqlitePool) -> Result<Totals, ApiError> {
    let this_week = week_of(today());
    let joined: Vec<i64> = sqlx::query_scalar(
        "SELECT created_at FROM users WHERE disabled = 0 ORDER BY created_at LIMIT ?",
    )
    .bind(ENOUGH_PEOPLE)
    .fetch_all(db)
    .await?;
    let enough = |week: &i64| {
        let begins = (week * 7 - 3) * 86_400;
        joined.iter().filter(|joined| **joined < begins).count() as i64 >= ENOUGH_PEOPLE
    };
    let first = (this_week - WEEKS..this_week)
        .find(enough)
        .unwrap_or(this_week);
    let weeks = usize::try_from(this_week - first).unwrap_or_default();
    let rows: Vec<(Uuid, i64, u32, u32)> = sqlx::query_as(
        "SELECT service_id, week, requests, spoken FROM service_totals \
         WHERE week >= ? AND week < ?",
    )
    .bind(first)
    .bind(this_week)
    .fetch_all(db)
    .await?;
    let mut services = HashMap::new();
    for (service, week, requests, spoken) in rows {
        let at = usize::try_from(week - first).unwrap_or_default();
        let counts = services
            .entry(service)
            .or_insert_with(|| Weeks::none(weeks));
        counts.requests[at] = rounded(requests);
        counts.spoken[at] = rounded(spoken);
    }
    Ok(Totals { weeks, services })
}

fn rounded(count: u32) -> u32 {
    count.div_ceil(10).saturating_mul(10)
}

/// What a user has used today of each limit they have.
pub(super) async fn own(db: &SqlitePool, user: Uuid) -> Result<OwnUse, ApiError> {
    let tokens: Option<(Option<u32>, i64)> = sqlx::query_as(
        "SELECT daily_tokens, coalesce((SELECT input_tokens + output_tokens FROM token_usage \
         WHERE user_id = ?1 AND day = ?2), 0) FROM token_allowances \
         WHERE user_id = ?1 OR user_id IS NULL ORDER BY user_id IS NULL LIMIT 1",
    )
    .bind(user)
    .bind(today())
    .fetch_optional(db)
    .await?;
    let pictures: Option<(Option<u32>, i64)> = sqlx::query_as(
        "SELECT daily_pictures, coalesce((SELECT pictures FROM picture_usage \
         WHERE user_id = ?1 AND day = ?2), 0) FROM picture_allowances \
         WHERE user_id = ?1 OR user_id IS NULL ORDER BY user_id IS NULL LIMIT 1",
    )
    .bind(user)
    .bind(today())
    .fetch_optional(db)
    .await?;
    let used = |found: Option<(Option<u32>, i64)>| {
        let (daily, used) = found?;
        Some(DailyUse {
            daily: daily?,
            used: used.try_into().unwrap_or(u32::MAX),
        })
    };
    Ok(OwnUse {
        tokens: used(tokens),
        pictures: used(pictures),
    })
}

/// Deletes what earlier days left, and weeks that nobody is shown.
pub async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    let today = today();
    for (query, before) in [
        ("DELETE FROM token_usage WHERE day < ?", today),
        ("DELETE FROM picture_usage WHERE day < ?", today),
        (
            "DELETE FROM service_totals WHERE week < ?",
            week_of(today) - WEEKS,
        ),
    ] {
        sqlx::query(query).bind(before).execute(db).await?;
    }
    Ok(())
}

/// 1 January 1970 was a Thursday.
fn week_of(day: i64) -> i64 {
    (day + 3) / 7
}

pub(super) fn today() -> i64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    (since.as_secs() / 86_400) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weeks_begin_on_a_monday() {
        // 20 and 21 December 2026, a Sunday and a Monday.
        let (sunday, monday) = (20_807, 20_808);
        assert_eq!(week_of(sunday) + 1, week_of(monday));
        assert_eq!(week_of(monday), week_of(monday + 6));
    }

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
