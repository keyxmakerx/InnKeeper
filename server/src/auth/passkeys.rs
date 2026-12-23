//! Passkeys. The server checks that a passkey was used, and the person's
//! finger, face or PIN with it. What the passkey unlocks stays in the browser.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::Response,
};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use inn_protocol::{
    AddPasskey, ConfirmPasskey, ErrorCode, JoinWithPasskey, NoticeKind, PasskeyAdded, PasskeyInfo,
    PasskeySignIn, PasskeyStart, Private, RemovePasskey, SetPasskeyKey, UnlockKeys, UnlockKind,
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
    Side,
    caller::Caller,
    conflict_if_taken, email, invites,
    keys::{self, Proof},
    notices, now, password,
    sessions::{self, ConfirmedSession, CurrentSession},
    ticket::{Purpose, Ticket},
    token,
};
use crate::{AppState, error::ApiError, input::Input};

pub(super) const MAX_PASSKEYS: i64 = 20;

#[derive(Serialize, Deserialize)]
struct NewPasskey {
    session: Uuid,
    expected: PasskeyRegistration,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Challenge {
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

fn webauthn(state: &AppState, side: Side) -> Result<&Webauthn, ApiError> {
    let auth = &state.auth.0;
    let webauthn = match side {
        Side::App => &auth.webauthn,
        Side::Admin => &auth.admin_webauthn,
    };
    webauthn.as_ref().ok_or(ApiError(ErrorCode::NotFound))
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
    let known = sqlx::query_scalar("SELECT credential_id FROM passkeys WHERE user_id = ?")
        .bind(session.user)
        .fetch_all(&state.db)
        .await?;
    ask_for_new(&state, Side::App, session.user, session.id, &email, known)
}

/// Checked at the start, and again when storing: several could be under way.
pub(super) const fn require_room(passkeys: i64) -> Result<(), ApiError> {
    if passkeys < MAX_PASSKEYS {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::TooLarge))
    }
}

/// Asks for a passkey that is not among the ones already `known`.
pub(super) fn ask_for_new(
    state: &AppState,
    side: Side,
    owner: Uuid,
    session: Uuid,
    name: &str,
    known: Vec<Vec<u8>>,
) -> Result<Json<PasskeyStart>, ApiError> {
    require_room(known.len() as i64)?;
    let (options, expected) = question_for_new(webauthn(state, side)?, owner, name, known)?;
    let note = NewPasskey { session, expected };
    Ok(Json(PasskeyStart {
        ticket: state.auth.ticket(new_purpose(side), note)?,
        options,
    }))
}

fn question_for_new(
    webauthn: &Webauthn,
    owner: Uuid,
    name: &str,
    known: Vec<Vec<u8>>,
) -> Result<(Private<Value>, PasskeyRegistration), ApiError> {
    let (options, expected) = webauthn
        .start_passkey_registration(owner, name, name, Some(known))
        .map_err(internal)?;
    let mut options = serde_json::to_value(options).map_err(internal)?;
    // The passkey must be findable without an email, which is how sign-in asks.
    let choice = &mut options["publicKey"]["authenticatorSelection"];
    choice["residentKey"] = json!("required");
    choice["requireResidentKey"] = json!(true);
    Ok((options.into(), expected))
}

const fn new_purpose(side: Side) -> Purpose {
    match side {
        Side::App => Purpose::NewPasskey,
        Side::Admin => Purpose::NewAdminPasskey,
    }
}

/// Checks a new passkey. Returns its own id and what to store.
pub(super) fn new_one(
    state: &AppState,
    side: Side,
    session: Uuid,
    input: AddPasskey,
) -> Result<(Vec<u8>, Vec<u8>), ApiError> {
    let ticket: Ticket<NewPasskey> = state.auth.read_ticket(new_purpose(side), &input.ticket)?;
    if ticket.note.session != session {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let webauthn = webauthn(state, side)?;
    let passkey = read_new(webauthn, input.credential, &ticket.note.expected)?;
    state.auth.spend(&ticket)?;
    let data = serde_json::to_vec(&passkey).map_err(internal)?;
    Ok((passkey.cred_id().to_vec(), data))
}

fn read_new(
    webauthn: &Webauthn,
    credential: Private<Value>,
    expected: &PasskeyRegistration,
) -> Result<Passkey, ApiError> {
    let credential: RegisterPublicKeyCredential = answer(credential)?;
    webauthn
        .finish_passkey_registration(&credential, expected)
        .map_err(|_| ApiError(ErrorCode::BadRequest))
}

pub(super) async fn add_finish(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
    Input(input): Input<AddPasskey>,
) -> Result<Json<PasskeyAdded>, ApiError> {
    let (credential_id, data) = new_one(&state, Side::App, session.id, input)?;
    let mut db = session.write(&state.db).await?;
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM passkeys WHERE user_id = ?")
        .bind(session.user)
        .fetch_one(&mut *db)
        .await?;
    require_room(count)?;
    let id = store(&mut db, session.user, credential_id, data, None).await?;
    let news = notices::changed(&mut db, session.user, NoticeKind::PasskeyAdded, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("passkey added");
    Ok(Json(PasskeyAdded { id }))
}

/// `key` is the wrapped key that it opens. Returns the passkey's id.
async fn store(
    db: &mut SqliteConnection,
    user: Uuid,
    credential_id: Vec<u8>,
    data: Vec<u8>,
    key: Option<Uuid>,
) -> Result<Uuid, ApiError> {
    let id = Uuid::from_bytes(token::random()?);
    sqlx::query(
        "INSERT INTO passkeys (id, user_id, credential_id, data, key_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(user)
    .bind(credential_id)
    .bind(data)
    .bind(key)
    .bind(now())
    .execute(db)
    .await
    .map_err(conflict_if_taken)?;
    Ok(id)
}

/// Stores the copy of the vault key that a passkey opens. The page does this
/// once a test sign-in has shown that it really opens. A copy for an older vault
/// stays, because it may be the only way back to old records.
pub(super) async fn set_key(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<SetPasskeyKey>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let vault: Uuid = sqlx::query_scalar("SELECT vault FROM users WHERE id = ?")
        .bind(session.user)
        .fetch_one(&mut *db)
        .await?;
    if input.key.kind != UnlockKind::Passkey || input.key.vault != vault {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let old = key_of(&mut db, session.user, input.passkey).await?;
    keys::add(&mut db, session.user, &input.key).await?;
    use_key(&mut db, session.user, input.passkey, input.key.id).await?;
    if let Some(old) = old
        && keys::vault_of(&mut db, session.user, old).await? == vault
    {
        keys::retire(&mut db, session.user, old).await?;
    }
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Notes which wrapped key one of the user's own passkeys opens.
pub(super) async fn use_key(
    db: &mut SqliteConnection,
    user: Uuid,
    passkey: Uuid,
    key: Uuid,
) -> Result<(), ApiError> {
    let known = sqlx::query("UPDATE passkeys SET key_id = ? WHERE id = ? AND user_id = ?")
        .bind(key)
        .bind(passkey)
        .bind(user)
        .execute(db)
        .await?
        .rows_affected();
    if known == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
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

/// The user's passkey that browsers know by this id.
pub(super) async fn with_credential(
    db: &mut SqliteConnection,
    user: Uuid,
    credential: &Private<String>,
) -> Result<Uuid, ApiError> {
    let id = BASE64_URL_SAFE_NO_PAD
        .decode(credential.expose())
        .map_err(|_| ApiError(ErrorCode::BadRequest))?;
    sqlx::query_scalar("SELECT id FROM passkeys WHERE user_id = ? AND credential_id = ?")
        .bind(user)
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or(ApiError(ErrorCode::NotFound))
}

/// Removes every passkey but these.
pub(super) async fn remove_others(
    db: &mut SqliteConnection,
    user: Uuid,
    keep: &[Uuid],
) -> Result<(), ApiError> {
    let all: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM passkeys WHERE user_id = ?")
        .bind(user)
        .fetch_all(&mut *db)
        .await?;
    for id in all.iter().filter(|id| !keep.contains(id)) {
        sqlx::query("DELETE FROM passkeys WHERE id = ?")
            .bind(id)
            .execute(&mut *db)
            .await?;
    }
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
    headers: HeaderMap,
    Input(input): Input<RemovePasskey>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let key = key_of(&mut db, session.user, input.id).await?;
    sqlx::query("DELETE FROM passkeys WHERE id = ? AND user_id = ?")
        .bind(input.id)
        .bind(session.user)
        .execute(&mut *db)
        .await?;
    if let Some(key) = key {
        keys::retire(&mut db, session.user, key).await?;
    }
    // Undone if this fails, because the transaction is not committed.
    keys::require_way_in(&mut db, session.user).await?;
    // It may be gone because the device was stolen.
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    let news =
        notices::changed(&mut db, session.user, NoticeKind::PasskeyRemoved, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("passkey removed");
    Ok(StatusCode::NO_CONTENT)
}

/// Asks for any passkey of this site. It names no account and no passkey, so
/// it says nothing about who has one.
pub(super) fn challenge(
    state: &AppState,
    side: Side,
    purpose: Purpose,
    session: Option<Uuid>,
) -> Result<Json<PasskeyStart>, ApiError> {
    let (options, expected) = question_for_any(webauthn(state, side)?)?;
    Ok(Json(PasskeyStart {
        ticket: state
            .auth
            .ticket(purpose, Challenge { session, expected })?,
        options,
    }))
}

fn question_for_any(
    webauthn: &Webauthn,
) -> Result<(Private<Value>, DiscoverableAuthentication), ApiError> {
    let (options, expected) = webauthn
        .start_discoverable_authentication()
        .map_err(internal)?;
    let mut options = serde_json::to_value(options).map_err(internal)?;
    // Whether to ask in a window or in the email field is up to the page.
    if let Some(options) = options.as_object_mut() {
        options.remove("mediation");
    }
    Ok((options.into(), expected))
}

pub(super) struct Used {
    /// The user, or the admin.
    pub owner: Uuid,
    /// The passkey's id.
    pub id: Uuid,
    /// The wrapped key that this passkey opens. Never set for an admin.
    key: Option<Uuid>,
}

impl Used {
    const fn proof(&self) -> Proof {
        let Self { id, key, .. } = *self;
        Proof::Passkey { id, key }
    }
}

fn refused() -> ApiError {
    tracing::warn!("a passkey did not fit");
    ApiError(ErrorCode::Unauthorized)
}

/// Checks an answer against one passkey and notes that it was used.
fn verify(
    webauthn: &Webauthn,
    credential: &PublicKeyCredential,
    expected: &DiscoverableAuthentication,
    passkey: &mut Passkey,
) -> Result<(), ApiError> {
    // The newer call needs access to the library's internals.
    #[allow(deprecated)]
    let result = webauthn
        .finish_discoverable_authentication(
            credential,
            expected.clone(),
            &[DiscoverableKey::from(&*passkey)],
        )
        .map_err(|_| refused())?;
    if !result.user_verified() {
        return Err(refused());
    }
    passkey.update_credential(&result);
    Ok(())
}

/// Checks a passkey's answer and uses the ticket up. Every failure looks alike.
pub(super) async fn check(
    state: &AppState,
    side: Side,
    ticket: Ticket<Challenge>,
    credential: Private<Value>,
) -> Result<Used, ApiError> {
    let credential: PublicKeyCredential = answer(credential)?;
    let webauthn = webauthn(state, side)?;
    let (owner, credential_id) = webauthn
        .identify_discoverable_authentication(&credential)
        .map_err(|_| refused())?;
    let row: Option<(Uuid, Vec<u8>, Option<Uuid>)> = sqlx::query_as(match side {
        Side::App => {
            "SELECT id, data, key_id FROM passkeys WHERE credential_id = ? AND user_id = ?"
        }
        Side::Admin => {
            "SELECT id, data, NULL FROM admin_passkeys WHERE credential_id = ? AND admin_id = ?"
        }
    })
    .bind(credential_id)
    .bind(owner)
    .fetch_optional(&state.db)
    .await?;
    let (id, data, key) = row.ok_or_else(refused)?;
    let mut passkey: Passkey = serde_json::from_slice(&data).map_err(internal)?;
    verify(webauthn, &credential, &ticket.note.expected, &mut passkey)?;
    state.auth.spend(&ticket)?;
    let data = serde_json::to_vec(&passkey).map_err(internal)?;
    sqlx::query(match side {
        Side::App => "UPDATE passkeys SET data = ?, last_used_at = ? WHERE id = ?",
        Side::Admin => "UPDATE admin_passkeys SET data = ?, last_used_at = ? WHERE id = ?",
    })
    .bind(data)
    .bind(now())
    .bind(id)
    .execute(&state.db)
    .await?;
    Ok(Used { owner, id, key })
}

/// Like [`check`], for somebody who is signed in. The question must have been
/// put to this session, and the passkey must be their own.
pub(super) async fn confirm_with(
    state: &AppState,
    side: Side,
    ticket: Ticket<Challenge>,
    credential: Private<Value>,
    session: Uuid,
    owner: Uuid,
) -> Result<Used, ApiError> {
    if ticket.note.session != Some(session) {
        return Err(ApiError(ErrorCode::NotFound));
    }
    match check(state, side, ticket, credential).await {
        Ok(used) if used.owner == owner => Ok(used),
        // Not 401, which would tell the browser that the session has ended.
        Ok(_) | Err(ApiError(ErrorCode::Unauthorized)) => Err(ApiError(ErrorCode::Forbidden)),
        Err(error) => Err(error),
    }
}

pub(super) async fn sign_in_start(
    State(state): State<AppState>,
) -> Result<Json<PasskeyStart>, ApiError> {
    challenge(&state, Side::App, Purpose::PasskeySignIn, None)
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
    let used = check(&state, Side::App, ticket, input.credential).await?;
    let proof = used.proof();
    password::finish(&state, &caller, used.owner, input.trust_device, proof).await
}

pub(super) async fn confirm_start(
    State(state): State<AppState>,
    session: CurrentSession,
) -> Result<Json<PasskeyStart>, ApiError> {
    challenge(&state, Side::App, Purpose::ConfirmPasskey, Some(session.id))
}

pub(super) async fn confirm(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<ConfirmPasskey>,
) -> Result<Json<UnlockKeys>, ApiError> {
    let ticket: Ticket<Challenge> = state
        .auth
        .read_ticket(Purpose::ConfirmPasskey, &input.ticket)?;
    let used = confirm_with(
        &state,
        Side::App,
        ticket,
        input.credential,
        session.id,
        session.user,
    )
    .await?;
    sessions::confirm(&state.db, session.id).await?;
    let keys = keys::list(&state.db, session.user, used.proof()).await?;
    Ok(Json(UnlockKeys { keys }))
}

/// What the ticket says about a passkey that someone without an account is
/// making. The passkey remembers the id of the user it was made for, so that id
/// is chosen here.
#[derive(Serialize, Deserialize)]
struct Joining {
    user: Uuid,
    expected: PasskeyRegistration,
}

/// The same once the passkey is there and is asked to sign in for the first time.
#[derive(Serialize, Deserialize)]
struct Made {
    user: Uuid,
    passkey: Passkey,
    expected: DiscoverableAuthentication,
}

/// Nothing is stored before the sign-up, and whether the email is taken is not
/// said here.
pub(super) async fn join_start(
    State(state): State<AppState>,
    Input(input): Input<JoinWithPasskey>,
) -> Result<Json<PasskeyStart>, ApiError> {
    let email = email::parse(input.email.expose())?;
    invites::require(&state.db, input.invite.expose()).await?;
    let user = Uuid::from_bytes(token::random()?);
    let webauthn = webauthn(&state, Side::App)?;
    let (options, expected) = question_for_new(webauthn, user, &email, Vec::new())?;
    let ticket = state
        .auth
        .ticket(Purpose::JoinPasskey, Joining { user, expected })?;
    Ok(Json(PasskeyStart { ticket, options }))
}

/// Checks the new passkey and asks for it again, to see that it signs in and
/// that it opens the vault.
pub(super) async fn join_made(
    State(state): State<AppState>,
    Input(input): Input<AddPasskey>,
) -> Result<Json<PasskeyStart>, ApiError> {
    let ticket: Ticket<Joining> = state
        .auth
        .read_ticket(Purpose::JoinPasskey, &input.ticket)?;
    let webauthn = webauthn(&state, Side::App)?;
    let passkey = read_new(webauthn, input.credential, &ticket.note.expected)?;
    state.auth.spend(&ticket)?;
    let (options, expected) = question_for_any(webauthn)?;
    let note = Made {
        user: ticket.note.user,
        passkey,
        expected,
    };
    let ticket = state.auth.ticket(Purpose::JoinPasskeyMade, note)?;
    Ok(Json(PasskeyStart { ticket, options }))
}

/// A passkey that has signed in once and waits for its account.
pub(super) struct Joined {
    ticket: Ticket<Made>,
}

impl Joined {
    pub fn check(state: &AppState, input: ConfirmPasskey) -> Result<Self, ApiError> {
        let mut ticket: Ticket<Made> = state
            .auth
            .read_ticket(Purpose::JoinPasskeyMade, &input.ticket)?;
        let credential: PublicKeyCredential = answer(input.credential)?;
        let webauthn = webauthn(state, Side::App)?;
        let (user, _) = webauthn
            .identify_discoverable_authentication(&credential)
            .map_err(|_| refused())?;
        let Made {
            user: made_for,
            passkey,
            expected,
        } = &mut ticket.note;
        if user != *made_for {
            return Err(refused());
        }
        verify(webauthn, &credential, expected, passkey)?;
        Ok(Self { ticket })
    }

    pub const fn user(&self) -> Uuid {
        self.ticket.note.user
    }

    /// Uses the ticket up. Not done before, so that someone whose email is taken
    /// can try another with the same passkey.
    pub async fn store(
        self,
        state: &AppState,
        db: &mut SqliteConnection,
        key: Option<Uuid>,
    ) -> Result<Proof, ApiError> {
        state.auth.spend(&self.ticket)?;
        let Made { user, passkey, .. } = self.ticket.note;
        let data = serde_json::to_vec(&passkey).map_err(internal)?;
        let id = store(db, user, passkey.cred_id().to_vec(), data, key).await?;
        Ok(Proof::Passkey { id, key })
    }
}
