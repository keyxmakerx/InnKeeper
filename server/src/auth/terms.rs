//! Being of age and agreeing to the terms, which comes before everything else.
//!
//! The text is in the browser. Here is only who said yes, to which version and when.

use axum::{
    extract::{Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};
use inn_protocol::{Agreement, ErrorCode, TERMS};
use sqlx::SqliteConnection;
use uuid::Uuid;

use super::{admin::CurrentAdmin, now, sessions::CurrentSession, vaults};
use crate::{AppState, error::ApiError, input::Input};

const NEEDED: ApiError = ApiError(ErrorCode::TermsNeeded);

/// Whose agreement it is.
#[derive(Debug, Clone, Copy)]
pub(super) enum By {
    User(Uuid),
    Admin(Uuid),
}

impl By {
    /// For the columns `user_id` and `admin_id`.
    const fn columns(self) -> (Option<Uuid>, Option<Uuid>) {
        match self {
            Self::User(id) => (Some(id), None),
            Self::Admin(id) => (None, Some(id)),
        }
    }
}

/// Fails unless both boxes were ticked, for the terms as they are now.
pub(super) fn check(agreement: Agreement) -> Result<(), ApiError> {
    if agreement.adult && agreement.terms == TERMS {
        Ok(())
    } else {
        Err(NEEDED)
    }
}

/// Call [`check`] first.
pub(super) async fn note(db: &mut SqliteConnection, by: By) -> Result<(), ApiError> {
    let (user, admin) = by.columns();
    // One of the two is null, and nulls are never in conflict.
    sqlx::query(
        "INSERT INTO agreements (user_id, admin_id, version, agreed_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE
           SET version = excluded.version, agreed_at = excluded.agreed_at
         ON CONFLICT (admin_id) DO UPDATE
           SET version = excluded.version, agreed_at = excluded.agreed_at",
    )
    .bind(user)
    .bind(admin)
    .bind(TERMS)
    .bind(now())
    .execute(db)
    .await?;
    Ok(())
}

pub(super) async fn agreed(db: &mut SqliteConnection, by: By) -> Result<bool, ApiError> {
    let (user, admin) = by.columns();
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM agreements
                        WHERE (user_id = ? OR admin_id = ?) AND version = ?)",
    )
    .bind(user)
    .bind(admin)
    .bind(TERMS)
    .fetch_one(db)
    .await?)
}

pub(super) async fn require(db: &mut SqliteConnection, by: By) -> Result<(), ApiError> {
    if agreed(db, by).await? {
        Ok(())
    } else {
        Err(NEEDED)
    }
}

/// Only from somebody who has opened the stories: a password from an emailed reset
/// may be somebody else's, who must not say yes for the owner.
pub(super) async fn agree(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<Agreement>,
) -> Result<StatusCode, ApiError> {
    check(input)?;
    let mut db = session.write(&state.db).await?;
    vaults::shown_in_use(&mut db, session.user, session.id).await?;
    note(&mut db, By::User(session.user)).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn admin_agree(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<Agreement>,
) -> Result<StatusCode, ApiError> {
    check(input)?;
    let mut db = admin.write(&state.db).await?;
    note(&mut db, By::Admin(admin.id)).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Before everything in `/admin/api` that is not below `/auth`. Who is not signed in
/// goes on as nobody.
pub(crate) async fn admin_gate(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    if let Some(admin) = request.extensions().get::<CurrentAdmin>() {
        let allowed = async {
            let mut db = state.db.acquire().await?;
            require(&mut db, By::Admin(admin.id)).await
        };
        if let Err(error) = allowed.await {
            return error.into_response();
        }
    }
    next.run(request).await
}
