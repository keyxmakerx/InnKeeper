//! Passkeys. The server checks that a passkey was used, and the person's
//! finger, face or PIN with it. What the passkey unlocks stays in the browser.

use axum::{Json, extract::State, http::StatusCode, response::Response};
use inn_protocol::{
    AddPasskey, ConfirmPasskey, ErrorCode, PasskeyAdded, PasskeyInfo, PasskeySignIn, PasskeyStart,
    Private, RemovePasskey, SetPasskeyKey, UnlockKeys, UnlockKind,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use url::Url;
use uuid::Uuid;
use webauthn_rs::prelude::{
    DiscoverableAuthentication, DiscoverableKey, Passkey, PasskeyRegistration, PublicKeyCredential,
    RegisterPublicKeyCredential, Webauthn, WebauthnBuilder,
};

use super::{
    caller::Caller,
    keys::{self, Proof},
    now, password,
    sessions::{self, ConfirmedSession, CurrentSession},
    ticket::{Purpose, Ticket},
    token,
};
use crate::{AppState, error::ApiError, input::Input};

const MAX_PASSKEYS: usize = 20;

#[derive(Serialize, Deserialize)]
struct NewPasskey {
    session: Uuid,
    expected: PasskeyRegistration,
}

#[derive(Serialize, Deserialize)]
struct Challenge {
    /// The session that is confirming. None when signing in.
    session: Option<Uuid>,
    expected: DiscoverableAuthentication,
}

/// None if passkeys cannot work at this address, such as a bare IP address.
pub(super) fn build(origin: &str) -> Option<Webauthn> {
    let origin = Url::parse(origin).ok()?;
    WebauthnBuilder::new(origin.domain()?, &origin)
        .ok()?
        .rp_name("InnKeeper")
        .build()
        .ok()
}

fn webauthn(state: &AppState) -> Result<&Webauthn, ApiError> {
    let webauthn = state.auth.0.webauthn.as_ref();
    webauthn.ok_or(ApiError(ErrorCode::NotFound))
}

fn internal<E>(_: E) -> ApiError {
    ApiError(ErrorCode::Internal)
}

/// Reads what the browser says a passkey answered.
///
/// `clientExtensionResults` can hold the secret that unlocks the vault. The
/// page must take it out, so an answer that still has it is refused: better a
/// broken sign-in than a server that is quietly sent the secret.
fn answer<T: DeserializeOwned>(credential: Private<Value>) -> Result<T, ApiError> {
    let credential = credential.into_inner();
    let leaks = ["clientExtensionResults", "extensions"]
        .iter()
        .any(|name| credential.get(name).is_some());
    if leaks {
        tracing::error!("the page sent a passkey answer with its private part");
        return Err(ApiError(ErrorCode::BadRequest));
    }
    // The error could quote the answer.
    serde_json::from_value(credential).map_err(|_| ApiError(ErrorCode::BadRequest))
}

pub(super) async fn add_start(
    State(state): State<AppState>,
    session: ConfirmedSession,
) -> Result<Json<PasskeyStart>, ApiError> {
    let email: String = sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
        .bind(session.user)
        .fetch_one(&state.db)
        .await?;
    let rows: Vec<Vec<u8>> =
        sqlx::query_scalar("SELECT credential_id FROM passkeys WHERE user_id = ?")
            .bind(session.user)
            .fetch_all(&state.db)
            .await?;
    if rows.len() >= MAX_PASSKEYS {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    let (options, expected) = webauthn(&state)?
        .start_passkey_registration(session.user, &email, &email, Some(rows))
        .map_err(internal)?;
    let mut options = serde_json::to_value(options).map_err(internal)?;
    // The passkey must be findable without an email, which is how sign-in asks.
    let choice = &mut options["publicKey"]["authenticatorSelection"];
    choice["residentKey"] = json!("required");
    choice["requireResidentKey"] = json!(true);
    let note = NewPasskey {
        session: session.id,
        expected,
    };
    Ok(Json(PasskeyStart {
        ticket: state.auth.ticket(Purpose::NewPasskey, note)?,
        options: options.into(),
    }))
}

pub(super) async fn add_finish(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<AddPasskey>,
) -> Result<Json<PasskeyAdded>, ApiError> {
    let ticket: Ticket<NewPasskey> = state.auth.read_ticket(Purpose::NewPasskey, &input.ticket)?;
    if ticket.note.session != session.id {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let credential: RegisterPublicKeyCredential = answer(input.credential)?;
    let passkey = webauthn(&state)?
        .finish_passkey_registration(&credential, &ticket.note.expected)
        .map_err(|_| ApiError(ErrorCode::BadRequest))?;
    state.auth.spend(&ticket)?;

    let id = Uuid::from_bytes(token::random()?);
    let data = serde_json::to_vec(&passkey).map_err(internal)?;
    sqlx::query(
        "INSERT INTO passkeys (id, user_id, credential_id, data, created_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(session.user)
    .bind(passkey.cred_id().as_slice())
    .bind(data)
    .bind(now())
    .execute(&state.db)
    .await
    .map_err(|error| match error.as_database_error() {
        Some(e) if e.is_unique_violation() => ApiError(ErrorCode::Conflict),
        _ => error.into(),
    })?;
    tracing::info!("passkey added");
    Ok(Json(PasskeyAdded { id }))
}

/// Stores the copy of the vault key that a passkey opens. The page does this
/// once a test sign-in has shown that it really opens.
pub(super) async fn set_key(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<SetPasskeyKey>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let vault: Uuid = sqlx::query_scalar("SELECT vault FROM users WHERE id = ?")
        .bind(session.user)
        .fetch_one(&mut *db)
        .await?;
    if input.key.kind != UnlockKind::Passkey || input.key.vault != vault {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let old = key_of(&mut db, session.user, input.passkey).await?;
    keys::add(&mut db, session.user, &input.key).await?;
    sqlx::query("UPDATE passkeys SET key_id = ? WHERE id = ? AND user_id = ?")
        .bind(input.key.id)
        .bind(input.passkey)
        .bind(session.user)
        .execute(&mut *db)
        .await?;
    drop_key(&mut db, session.user, old).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The wrapped key of one of the user's own passkeys.
async fn key_of(
    db: &mut SqliteConnection,
    user: Uuid,
    passkey: Uuid,
) -> Result<Option<Uuid>, ApiError> {
    sqlx::query_scalar("SELECT key_id FROM passkeys WHERE id = ? AND user_id = ?")
        .bind(passkey)
        .bind(user)
        .fetch_optional(db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))
}

async fn drop_key(
    db: &mut SqliteConnection,
    user: Uuid,
    key: Option<Uuid>,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM wrapped_keys WHERE user_id = ? AND id = ?")
        .bind(user)
        .bind(key)
        .execute(db)
        .await?;
    Ok(())
}

pub(super) async fn list(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<Json<Vec<PasskeyInfo>>, ApiError> {
    let rows: Vec<(Uuid, Option<Uuid>, i64, Option<i64>)> = sqlx::query_as(
        "SELECT id, key_id, created_at, last_used_at FROM passkeys
         WHERE user_id = ? ORDER BY created_at, id",
    )
    .bind(session.user)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .into_iter()
        .map(|(id, key, created_at, last_used_at)| PasskeyInfo {
            id,
            unlocks: key.is_some(),
            created_at,
            last_used_at,
        })
        .collect();
    Ok(Json(list))
}

pub(super) async fn remove(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<RemovePasskey>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let key = key_of(&mut db, session.user, input.id).await?;
    sqlx::query("DELETE FROM passkeys WHERE id = ? AND user_id = ?")
        .bind(input.id)
        .bind(session.user)
        .execute(&mut *db)
        .await?;
    drop_key(&mut db, session.user, key).await?;
    let way_in: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM passwords WHERE user_id = ?)
             OR EXISTS (SELECT 1 FROM passkeys WHERE user_id = ? AND key_id IS NOT NULL)",
    )
    .bind(session.user)
    .bind(session.user)
    .fetch_one(&mut *db)
    .await?;
    // The recovery code must never be the only thing left that unlocks.
    if !way_in {
        // Undone, because the transaction is not committed.
        return Err(ApiError(ErrorCode::Conflict));
    }
    // It may be gone because the device was stolen.
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    db.commit().await?;
    tracing::info!("passkey removed");
    Ok(StatusCode::NO_CONTENT)
}

/// Asks for any passkey of this site. It names no account and no passkey, so
/// it says nothing about who has one.
fn challenge(
    state: &AppState,
    purpose: Purpose,
    session: Option<Uuid>,
) -> Result<Json<PasskeyStart>, ApiError> {
    let (options, expected) = webauthn(state)?
        .start_discoverable_authentication()
        .map_err(internal)?;
    let mut options = serde_json::to_value(options).map_err(internal)?;
    // Whether to ask in a window or in the email field is up to the page.
    if let Some(options) = options.as_object_mut() {
        options.remove("mediation");
    }
    Ok(Json(PasskeyStart {
        ticket: state
            .auth
            .ticket(purpose, Challenge { session, expected })?,
        options: options.into(),
    }))
}

struct Used {
    user: Uuid,
    proof: Proof,
}

/// Checks a passkey's answer and uses the ticket up. Every failure looks alike.
async fn check(
    state: &AppState,
    ticket: Ticket<Challenge>,
    credential: Private<Value>,
) -> Result<Used, ApiError> {
    let credential: PublicKeyCredential = answer(credential)?;
    let refused = || {
        tracing::warn!("passkey refused");
        ApiError(ErrorCode::Unauthorized)
    };
    let webauthn = webauthn(state)?;
    let (user, credential_id) = webauthn
        .identify_discoverable_authentication(&credential)
        .map_err(|_| refused())?;
    let row: Option<(Uuid, Vec<u8>, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, data, key_id FROM passkeys WHERE credential_id = ? AND user_id = ?",
    )
    .bind(credential_id)
    .bind(user)
    .fetch_optional(&state.db)
    .await?;
    let (id, data, key) = row.ok_or_else(refused)?;
    let mut passkey: Passkey = serde_json::from_slice(&data).map_err(internal)?;
    // The newer call needs access to the library's internals.
    #[allow(deprecated)]
    let result = webauthn
        .finish_discoverable_authentication(
            &credential,
            ticket.note.expected.clone(),
            &[DiscoverableKey::from(&passkey)],
        )
        .map_err(|_| refused())?;
    if !result.user_verified() {
        return Err(refused());
    }
    state.auth.spend(&ticket)?;
    passkey.update_credential(&result);
    let data = serde_json::to_vec(&passkey).map_err(internal)?;
    sqlx::query("UPDATE passkeys SET data = ?, last_used_at = ? WHERE id = ?")
        .bind(data)
        .bind(now())
        .bind(id)
        .execute(&state.db)
        .await?;
    let proof = Proof::Passkey { id, key };
    Ok(Used { user, proof })
}

pub(super) async fn sign_in_start(
    State(state): State<AppState>,
) -> Result<Json<PasskeyStart>, ApiError> {
    challenge(&state, Purpose::PasskeySignIn, None)
}

/// A passkey with a finger, face or PIN is two factors already, so no code is
/// asked for.
pub(super) async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<PasskeySignIn>,
) -> Result<Response, ApiError> {
    let ticket = state
        .auth
        .read_ticket(Purpose::PasskeySignIn, &input.ticket)?;
    let used = check(&state, ticket, input.credential).await?;
    password::finish(&state, &caller, used.user, input.trust_device, used.proof).await
}

pub(super) async fn confirm_start(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<Json<PasskeyStart>, ApiError> {
    challenge(&state, Purpose::ConfirmPasskey, Some(session.id))
}

pub(super) async fn confirm(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<ConfirmPasskey>,
) -> Result<Json<UnlockKeys>, ApiError> {
    let ticket: Ticket<Challenge> = state
        .auth
        .read_ticket(Purpose::ConfirmPasskey, &input.ticket)?;
    if ticket.note.session != Some(session.id) {
        return Err(ApiError(ErrorCode::NotFound));
    }
    // Not 401, which would tell the browser that the session has ended.
    let used = match check(&state, ticket, input.credential).await {
        Err(ApiError(ErrorCode::Unauthorized)) => return Err(ApiError(ErrorCode::Forbidden)),
        other => other?,
    };
    if used.user != session.user {
        return Err(ApiError(ErrorCode::Forbidden));
    }
    sessions::confirm(&state.db, session.id).await?;
    let keys = keys::list(&state.db, session.user, used.proof).await?;
    Ok(Json(UnlockKeys { keys }))
}
