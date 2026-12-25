//! Signing up without an invite, if an admin allows it.
//!
//! Whoever asks gets an invite by email that works only for that address. So the
//! sign-up has one way in, every visitor has a mailbox of their own, and nobody
//! learns here who has an account.

use axum::{
    Json,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use inn_protocol::{AskForAccount, ErrorCode, JoinInfo, JoinSettings, Joining};
use sqlx::{FromRow, SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{Side, caller::Caller, email, limits, now, reset, token};
use crate::{AppState, error::ApiError, input::Input, mail::Letter, relay::usage};

const DAY: i64 = 24 * 60 * 60;
/// Between two messages to one address.
const PAUSE: i64 = 5 * 60;
/// Messages to one address in a day.
const MOST_PER_DAY: i64 = 3;
/// Links that wait on the whole server, so that nobody can send mail without end
/// through it.
const MOST_WAITING: i64 = 100;
/// Of those, sent in the last hour.
const MOST_PER_HOUR: i64 = 30;

#[derive(FromRow)]
struct Row {
    open: bool,
    places: u32,
    storage_mb: u32,
    publish: bool,
    shared_ai: bool,
    tokens: u32,
    pictures: u32,
    sends_email: bool,
    visitors: u32,
}

impl Row {
    async fn load(db: &mut SqliteConnection) -> Result<Self, ApiError> {
        Ok(sqlx::query_as(
            "SELECT *, EXISTS (SELECT 1 FROM mail_settings) AS sends_email,
                    (SELECT count(*) FROM users WHERE visitor) AS visitors
             FROM joining",
        )
        .fetch_one(db)
        .await?)
    }

    const fn is_open(&self) -> bool {
        self.open && self.sends_email && self.visitors < self.places
    }
}

/// For the admin's page.
pub async fn load(db: &SqlitePool) -> Result<Joining, ApiError> {
    let row = Row::load(&mut *db.acquire().await?).await?;
    Ok(Joining {
        settings: JoinSettings {
            open: row.open,
            places: row.places,
            storage_mb: row.storage_mb,
            publish: row.publish,
            shared_ai: row.shared_ai,
            tokens: row.tokens,
            pictures: row.pictures,
        },
        sends_email: row.sends_email,
        visitors: row.visitors,
    })
}

/// Links that were sent already stop working once it is closed.
pub async fn save(db: &mut SqliteConnection, settings: &JoinSettings) -> Result<(), ApiError> {
    if settings.storage_mb == 0 {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    if settings.open && !Row::load(db).await?.sends_email {
        return Err(ApiError(ErrorCode::Conflict));
    }
    sqlx::query(
        "UPDATE joining SET open = ?, places = ?, storage_mb = ?, publish = ?, shared_ai = ?,
                tokens = ?, pictures = ?",
    )
    .bind(settings.open)
    .bind(settings.places)
    .bind(settings.storage_mb)
    .bind(settings.publish)
    .bind(settings.shared_ai)
    .bind(settings.tokens)
    .bind(settings.pictures)
    .execute(&mut *db)
    .await?;
    if !settings.open {
        sqlx::query("DELETE FROM invites WHERE email IS NOT NULL")
            .execute(db)
            .await?;
    }
    Ok(())
}

pub async fn set_visitor(
    db: &mut SqliteConnection,
    user: Uuid,
    visitor: bool,
) -> Result<(), ApiError> {
    let changed = sqlx::query("UPDATE users SET visitor = ? WHERE id = ?")
        .bind(visitor)
        .bind(user)
        .execute(&mut *db)
        .await?;
    if changed.rows_affected() == 0 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    usage::forget_unlimited(db).await
}

pub(super) async fn require_open(db: &mut SqliteConnection) -> Result<(), ApiError> {
    let open = Row::load(db).await?.is_open();
    open.then_some(()).ok_or(ApiError(ErrorCode::NotFound))
}

pub(super) async fn info(State(state): State<AppState>) -> Result<Json<JoinInfo>, ApiError> {
    let row = Row::load(&mut *state.db.acquire().await?).await?;
    let open = row.is_open();
    Ok(Json(JoinInfo {
        open,
        shared_ai: open && row.shared_ai,
    }))
}

pub(super) async fn ask(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<AskForAccount>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    require_open(&mut *state.db.acquire().await?).await?;
    let who = state.auth.who(Side::App, &caller, &email);
    if let Err(wait) = state.auth.0.join_limits.attempt(who).await {
        tracing::warn!("asking to sign up slowed down");
        return Ok(limits::too_soon(wait));
    }
    // As with a reset, neither the answer nor its time says who has an account.
    // Failures are logged where they happen.
    let wait = reset::some_time()?;
    tokio::spawn(async move {
        tokio::time::sleep(wait).await;
        send(&state, email).await
    });
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn send(state: &AppState, email: String) -> Result<(), ApiError> {
    // Two requests at the same moment must not both send one.
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    require_open(&mut db).await?;
    let (waiting, this_hour, today, lately): (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE expires_at > ?4),
                count(*) FILTER (WHERE email = ?1),
                count(*) FILTER (WHERE email = ?1 AND expires_at > ?2)
         FROM invites WHERE email IS NOT NULL AND expires_at > ?3",
    )
    .bind(&email)
    .bind(now() + DAY - PAUSE)
    .bind(now())
    .bind(now() + DAY - 60 * 60)
    .fetch_one(&mut *db)
    .await?;
    if waiting >= MOST_WAITING || this_hour >= MOST_PER_HOUR {
        tracing::warn!("too many people ask to sign up, so no more links are sent for now");
        return Ok(());
    }
    if today >= MOST_PER_DAY || lately > 0 {
        return Ok(());
    }
    // Written for a taken address too, where it is only counted: nobody gets it.
    let (token, hash) = token::create()?;
    sqlx::query("INSERT INTO invites (token_hash, expires_at, email) VALUES (?, ?, ?)")
        .bind(&hash[..])
        .bind(now() + DAY)
        .bind(&email)
        .execute(&mut *db)
        .await?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE email = ?)")
        .bind(&email)
        .fetch_one(&mut *db)
        .await?;
    db.commit().await?;
    let letter = if taken {
        Letter {
            subject: "You already have an account",
            text: "Somebody asked for an InnKeeper account with this email address, and there \
                   already is one. If that was you, sign in as usual. If not, do nothing.\n"
                .to_owned()
                .into(),
        }
    } else {
        let link = state.auth.invite_link(&token);
        Letter {
            subject: "Make your account",
            text: format!(
                "Open this link to make your InnKeeper account:\n\n{}\n\n\
                 It works once, for a day. If you did not ask for this, do nothing.\n",
                link.expose()
            )
            .into(),
        }
    };
    state.mail.send(&state.db, &email, letter).await?;
    Ok(())
}
