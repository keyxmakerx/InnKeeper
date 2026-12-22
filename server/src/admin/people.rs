//! Who may join, who has joined, and what an admin can do about an account.
//! Nothing here opens what a user writes or adds a way to unlock it.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{
    CancelInvite, ErrorCode, InviteInfo, MakeInvite, NewInvite, NoticeKind, SwitchUser, UserId,
    UserInfo,
};
use uuid::Uuid;

use crate::{
    AppState,
    auth::{
        admin::{ConfirmedAdmin, CurrentAdmin},
        invites, links, notices, second, sessions,
    },
    error::ApiError,
    input::Input,
};

const LONGEST_NOTE: usize = 60;

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/invites", get(list_invites).post(make_invite))
        .route("/invites/cancel", post(cancel_invite))
        .route("/users", get(list_users))
        .route("/users/switch", post(switch_user))
        .route("/users/remove", post(remove_user))
        .route("/users/remove-codes", post(remove_codes))
}

async fn list_invites(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<InviteInfo>>, ApiError> {
    invites::list(&state.db).await.map(Json)
}

async fn make_invite(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<MakeInvite>,
) -> Result<Json<NewInvite>, ApiError> {
    let note = input.note.expose().trim();
    if note.chars().count() > LONGEST_NOTE || note.chars().any(char::is_control) {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let mut db = admin.write(&state.db).await?;
    let token = invites::create(&mut *db, note).await?;
    db.commit().await?;
    tracing::info!("invite made");
    let link = state.auth.invite_link(&token);
    Ok(Json(NewInvite { link }))
}

async fn cancel_invite(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<CancelInvite>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    invites::cancel(&mut db, input.id).await?;
    db.commit().await?;
    tracing::info!("invite cancelled");
    Ok(StatusCode::NO_CONTENT)
}

/// Nothing about what they do here or when, only that they have an account.
async fn list_users(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<UserInfo>>, ApiError> {
    let rows: Vec<(Uuid, String, i64, bool, bool, bool, bool)> = sqlx::query_as(
        "SELECT id, email, created_at, disabled,
                EXISTS (SELECT 1 FROM authenticators WHERE user_id = users.id),
                EXISTS (SELECT 1 FROM share_stopped WHERE user_id = users.id),
                EXISTS (SELECT 1 FROM library_stopped WHERE user_id = users.id)
         FROM users ORDER BY created_at DESC, id",
    )
    .fetch_all(&state.db)
    .await?;
    let users = rows.into_iter().map(|row| {
        let (id, email, created_at, off, authenticator, stopped_sharing, stopped_publishing) = row;
        UserInfo {
            id,
            email: email.into(),
            created_at,
            off,
            authenticator,
            stopped_sharing,
            stopped_publishing,
        }
    });
    Ok(Json(users.collect()))
}

async fn switch_user(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<SwitchUser>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let was_off: bool = sqlx::query_scalar("SELECT disabled FROM users WHERE id = ?")
        .bind(input.id)
        .fetch_optional(&mut *db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))?;
    if was_off == input.off {
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE users SET disabled = ? WHERE id = ?")
        .bind(input.off)
        .bind(input.id)
        .execute(&mut *db)
        .await?;
    if input.off {
        sessions::end_all(&mut db, input.id).await?;
        links::cancel_all(&mut db, input.id).await?;
        // Read once the account is on again.
        notices::add(&mut db, input.id, NoticeKind::SwitchedOffByAdmin).await?;
    }
    db.commit().await?;
    tracing::warn!(off = input.off, "a user was switched");
    Ok(StatusCode::NO_CONTENT)
}

/// Takes everything the user has stored with it. Nobody can bring it back.
async fn remove_user(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<UserId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let removed = sqlx::query("DELETE FROM users WHERE id = ?")
        .bind(input.id)
        .execute(&mut *db)
        .await?
        .rows_affected();
    if removed != 1 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    db.commit().await?;
    tracing::warn!("a user was removed");
    Ok(StatusCode::NO_CONTENT)
}

/// For someone who lost their authenticator and the backup codes. The password
/// is still needed to sign in.
async fn remove_codes(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<UserId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    if !second::turn_off(&mut db, input.id).await? {
        return Err(ApiError(ErrorCode::NotFound));
    }
    notices::add(&mut db, input.id, NoticeKind::AuthenticatorRemovedByAdmin).await?;
    db.commit().await?;
    tracing::warn!("a user's authenticator was removed");
    Ok(StatusCode::NO_CONTENT)
}
