//! Who may join, who has joined, and what an admin can do about an account.
//! Nothing here opens what a user writes or adds a way to unlock it.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{
    AdminNoticeKind, CancelInvite, ErrorCode, InviteInfo, MakeInvite, NewInvite, NewResetLink,
    NoticeKind, SetVisitor, SwitchUser, UserId, UserInfo,
};
use sqlx::Row;

use crate::{
    AppState,
    auth::{
        self,
        admin::{ConfirmedAdmin, CurrentAdmin, tell_others},
        invites, joining, links, notices, reset, second, sessions,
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
        .route("/users/visitor", post(set_visitor))
        .route("/users/remove", post(remove_user))
        .route("/users/remove-codes", post(remove_codes))
        .route("/users/reset-link", post(make_reset_link))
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

/// Up to full 10 MB. An exact size grows with every message, so it would show when
/// somebody plays.
fn rounded(bytes: i64) -> i64 {
    const STEP: i64 = 10_000_000;
    (bytes + STEP - 1) / STEP * STEP
}

/// Nothing about what they do here or when, or with whom.
async fn list_users(
    State(state): State<AppState>,
    _: CurrentAdmin,
) -> Result<Json<Vec<UserInfo>>, ApiError> {
    let rows = sqlx::query(
        "SELECT id, email, created_at, disabled, visitor,
                EXISTS (SELECT 1 FROM authenticators WHERE user_id = users.id) AS authenticator,
                EXISTS (SELECT 1 FROM share_stopped WHERE user_id = users.id) AS stopped_sharing,
                EXISTS (SELECT 1 FROM library_stopped WHERE user_id = users.id)
                    AS stopped_publishing,
                (SELECT count(*) FROM together_stories WHERE user_id = users.id)
                    AS shared_stories,
                (SELECT coalesce(sum(bytes), 0) FROM together_stories WHERE user_id = users.id)
                    AS shared_bytes
         FROM users ORDER BY created_at DESC, id",
    )
    .fetch_all(&state.db)
    .await?;
    let users = rows.iter().map(|row| {
        Ok(UserInfo {
            id: row.try_get("id")?,
            email: row.try_get::<String, _>("email")?.into(),
            created_at: row.try_get("created_at")?,
            off: row.try_get("disabled")?,
            visitor: row.try_get("visitor")?,
            authenticator: row.try_get("authenticator")?,
            stopped_sharing: row.try_get("stopped_sharing")?,
            stopped_publishing: row.try_get("stopped_publishing")?,
            shared_stories: row.try_get("shared_stories")?,
            shared_bytes: rounded(row.try_get("shared_bytes")?),
        })
    });
    Ok(Json(users.collect::<Result<_, sqlx::Error>>()?))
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

/// What they may use changes at once. What they have stays.
async fn set_visitor(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<SetVisitor>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    joining::set_visitor(&mut db, input.id, input.visitor).await?;
    db.commit().await?;
    tracing::info!("what a user may use was changed");
    Ok(StatusCode::NO_CONTENT)
}

/// Takes everything the user has stored with it. Only a backup of
/// the server from before still holds it, locked.
async fn remove_user(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<UserId>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    auth::remove_user(&mut db, input.id).await?;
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

/// For someone who forgot their password and cannot get a link by email. It gives
/// back the account, and what they wrote stays locked.
async fn make_reset_link(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<UserId>,
) -> Result<Json<NewResetLink>, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let (link, news) = reset::link_by_admin(&state, &mut db, input.id).await?;
    tell_others(&mut db, AdminNoticeKind::ResetLinkMade, admin.id).await?;
    db.commit().await?;
    news.send(&state);
    tracing::warn!("an admin made a link for a new password");
    Ok(Json(NewResetLink { link }))
}
