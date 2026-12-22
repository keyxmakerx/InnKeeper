//! Confirming an email address, and changing it.
//!
//! The link works only in the session that asked for it. So a stranger who gets
//! the message because of a typing mistake cannot confirm the address, and could
//! not reset the password later. And what a stranger asked for in a session of
//! their own ends with that session.

use axum::{Json, extract::State, http::StatusCode};
use inn_protocol::{ConfirmEmail, EmailToConfirm, ErrorCode, NoticeKind, SetEmail};

use super::{
    conflict_if_taken, email,
    links::{self, Link, Purpose},
    notices, now,
    sessions::{ConfirmedSession, CurrentSession},
};
use crate::{
    AppState,
    error::ApiError,
    input::Input,
    mail::{self, Letter},
};

/// Messages a user may have sent in a day, since they choose where these go.
const MOST_PER_DAY: i64 = 10;
const DAY: i64 = 24 * 60 * 60;

pub(super) async fn start(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<SetEmail>,
) -> Result<StatusCode, ApiError> {
    let email = email::parse(input.email.expose())?;
    if !mail::is_set_up(&state.db).await? {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let mut db = session.write(&state.db).await?;
    let since = now() - DAY;
    let sent = links::count_since(&mut *db, Purpose::Confirm, session.user, since).await?;
    if sent >= MOST_PER_DAY {
        return Err(ApiError(ErrorCode::RateLimited));
    }
    let token = links::create(
        &mut *db,
        Purpose::Confirm,
        session.user,
        Some(session.id),
        &email,
    )
    .await?;
    let taken: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE email = ? AND id <> ?)")
            .bind(&email)
            .bind(session.user)
            .fetch_one(&mut *db)
            .await?;
    db.commit().await?;
    // The answer does not say so, or this would show who has an account.
    if !taken {
        let link = state.mail.link("confirm-email", &token);
        let letter = Letter {
            subject: "Confirm your email address",
            text: format!(
                "Open this link in the browser where you asked for it:\n\n{link}\n\n\
                 It works for a day. If you did not ask for this, do nothing.\n"
            )
            .into(),
        };
        state.mail.send_later(&state.db, email, letter);
    }
    Ok(StatusCode::NO_CONTENT)
}

/// A link that this session asked for.
async fn find(
    state: &AppState,
    session: CurrentSession,
    input: &ConfirmEmail,
) -> Result<Link, ApiError> {
    let link = links::find(&state.db, Purpose::Confirm, &input.token).await?;
    let ours = link.user == session.user && link.session == Some(session.id);
    ours.then_some(link).ok_or(ApiError(ErrorCode::NotFound))
}

/// The page shows the address and asks before it confirms it.
pub(super) async fn check(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<ConfirmEmail>,
) -> Result<Json<EmailToConfirm>, ApiError> {
    let link = find(&state, session, &input).await?;
    Ok(Json(EmailToConfirm {
        email: link.email.into(),
    }))
}

pub(super) async fn finish(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<ConfirmEmail>,
) -> Result<StatusCode, ApiError> {
    let link = find(&state, session, &input).await?;
    let mut db = session.write(&state.db).await?;
    links::spend(&mut db, &link).await?;
    let (old, was_confirmed): (String, bool) =
        sqlx::query_as("SELECT email, email_confirmed_at IS NOT NULL FROM users WHERE id = ?")
            .bind(link.user)
            .fetch_one(&mut *db)
            .await?;
    sqlx::query("UPDATE users SET email = ?, email_confirmed_at = ? WHERE id = ?")
        .bind(&link.email)
        .bind(now())
        .bind(link.user)
        .execute(&mut *db)
        .await
        .map_err(conflict_if_taken)?;
    let changed = old != link.email;
    if changed {
        links::cancel(&mut db, Purpose::Reset, link.user).await?;
        notices::add(&mut db, link.user, NoticeKind::EmailChanged).await?;
    }
    db.commit().await?;
    if changed && was_confirmed {
        let letter = Letter {
            subject: "Your email address was changed",
            text: "Your InnKeeper account now uses another email address. If that was \
                   not you, tell the person who runs your server.\n"
                .to_owned()
                .into(),
        };
        state.mail.send_later(&state.db, old, letter);
    }
    tracing::info!("email address confirmed");
    Ok(StatusCode::NO_CONTENT)
}
