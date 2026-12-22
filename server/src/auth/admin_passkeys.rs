//! Passkeys for admins. One takes the place of the password and the code. Both
//! of those keep working, so an admin can always get in without the passkey.

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use inn_protocol::{
    AddPasskey, AdminNoticeKind, AdminPasskeyInfo, ConfirmPasskey, ErrorCode, PasskeyAdded,
    PasskeyStart, RemovePasskey,
};
use uuid::Uuid;

use super::{
    Side,
    admin::{self, ConfirmedAdmin, CurrentAdmin},
    admin_care,
    caller::Caller,
    conflict_if_taken, now, passkeys,
    ticket::{Purpose, Ticket},
    token,
};
use crate::{AppState, error::ApiError, input::Input};

pub(super) fn api() -> Router<AppState> {
    Router::new()
        .route("/passkey/sign-in/start", post(sign_in_start))
        .route("/passkey/sign-in", post(sign_in))
        .route("/confirm/passkey/start", post(confirm_start))
        .route("/confirm/passkey", post(confirm))
        .route("/passkeys", get(list))
        .route("/passkeys/add/start", post(add_start))
        .route("/passkeys/add/finish", post(add_finish))
        .route("/passkeys/remove", post(remove))
}

async fn add_start(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
) -> Result<Json<PasskeyStart>, ApiError> {
    let email = admin::email_of(&state.db, admin.id).await?;
    let known = sqlx::query_scalar("SELECT credential_id FROM admin_passkeys WHERE admin_id = ?")
        .bind(admin.id)
        .fetch_all(&state.db)
        .await?;
    // Both kinds can show up in one list when the app and `/admin` share a host.
    let name = format!("{email} (admin)");
    passkeys::ask_for_new(&state, Side::Admin, admin.id, admin.session, &name, known)
}

async fn add_finish(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<AddPasskey>,
) -> Result<Json<PasskeyAdded>, ApiError> {
    let (credential_id, data) = passkeys::new_one(&state, Side::Admin, admin.session, input)?;
    let id = Uuid::from_bytes(token::random()?);
    let mut db = admin.write(&state.db).await?;
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM admin_passkeys WHERE admin_id = ?")
        .bind(admin.id)
        .fetch_one(&mut *db)
        .await?;
    passkeys::require_room(count)?;
    sqlx::query(
        "INSERT INTO admin_passkeys (id, admin_id, credential_id, data, created_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(admin.id)
    .bind(credential_id)
    .bind(data)
    .bind(now())
    .execute(&mut *db)
    .await
    .map_err(conflict_if_taken)?;
    // For the case that it was somebody else at their desk.
    admin::tell(&mut db, admin.id, AdminNoticeKind::PasskeyAdded).await?;
    db.commit().await?;
    tracing::warn!("admin passkey added");
    Ok(Json(PasskeyAdded { id }))
}

async fn list(
    State(state): State<AppState>,
    admin: CurrentAdmin,
) -> Result<Json<Vec<AdminPasskeyInfo>>, ApiError> {
    let rows: Vec<(Uuid, i64, Option<i64>)> = sqlx::query_as(
        "SELECT id, created_at, last_used_at FROM admin_passkeys
         WHERE admin_id = ? ORDER BY created_at, id",
    )
    .bind(admin.id)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .into_iter()
        .map(|(id, created_at, last_used_at)| AdminPasskeyInfo {
            id,
            created_at,
            last_used_at,
        })
        .collect();
    Ok(Json(list))
}

async fn remove(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<RemovePasskey>,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    let removed = sqlx::query("DELETE FROM admin_passkeys WHERE id = ? AND admin_id = ?")
        .bind(input.id)
        .bind(admin.id)
        .execute(&mut *db)
        .await?
        .rows_affected();
    if removed == 0 {
        return Err(ApiError(ErrorCode::NotFound));
    }
    // It may be gone because the device was stolen.
    admin_care::end_all_but(&mut db, admin).await?;
    db.commit().await?;
    tracing::warn!("admin passkey removed");
    Ok(StatusCode::NO_CONTENT)
}

async fn sign_in_start(State(state): State<AppState>) -> Result<Json<PasskeyStart>, ApiError> {
    passkeys::challenge(&state, Side::Admin, Purpose::AdminPasskeySignIn, None)
}

async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<ConfirmPasskey>,
) -> Result<Response, ApiError> {
    let ticket = state
        .auth
        .read_ticket(Purpose::AdminPasskeySignIn, &input.ticket)?;
    let used = passkeys::check(&state, Side::Admin, ticket, input.credential).await?;
    let email = admin::email_of(&state.db, used.owner).await?;
    let proof = admin::Proof::Passkey(used.id);
    admin::open_session(&state, &caller, &email, used.owner, proof).await
}

async fn confirm_start(
    State(state): State<AppState>,
    admin: CurrentAdmin,
) -> Result<Json<PasskeyStart>, ApiError> {
    let session = Some(admin.session);
    passkeys::challenge(&state, Side::Admin, Purpose::ConfirmAdminPasskey, session)
}

async fn confirm(
    State(state): State<AppState>,
    admin: CurrentAdmin,
    Input(input): Input<ConfirmPasskey>,
) -> Result<StatusCode, ApiError> {
    let ticket: Ticket<passkeys::Challenge> = state
        .auth
        .read_ticket(Purpose::ConfirmAdminPasskey, &input.ticket)?;
    passkeys::confirm_with(
        &state,
        Side::Admin,
        ticket,
        input.credential,
        admin.session,
        admin.id,
    )
    .await?;
    admin::confirm_session(&state.db, admin.session).await?;
    Ok(StatusCode::NO_CONTENT)
}
