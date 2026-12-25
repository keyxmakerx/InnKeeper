//! Sign-up, and signing in with a password.
//!
//! The browser stretches the password and sends one half of the result. That
//! half is stored only as a hash keyed with the server secret.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{AppendHeaders, IntoResponse, Response},
};
use hmac::Mac;
use inn_protocol::{
    ChangePassword, ConfirmPassword, ErrorCode, NewPassword, NoticeKind, PasswordHint,
    PasswordHintRequest, PasswordSignIn, SignInAnswer, SignUp, SignedIn, UnlockKeys, UnlockKind,
};
use sha2::{Digest, Sha256};
use sqlx::{Connection, SqliteConnection, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use super::{
    Auth, Side, account,
    caller::Caller,
    email, invites,
    keys::{self, Proof},
    limits, links, notices, now, passkeys,
    second::{self, PasswordWasRight},
    sessions::{self, ConfirmedSession, CurrentSession, NewSession, cookie},
    terms::{self, By},
    ticket::Purpose,
    token, vaults,
};
use crate::{
    AppState,
    error::ApiError,
    input::{Input, fixed_bytes, to_base64},
};

/// The Argon2id settings in use: 64 MiB, 3 passes, 1 lane. The browser holds
/// the numbers. Accounts keep the version they were made with.
const KDF: u32 = 1;

pub async fn hint(
    State(state): State<AppState>,
    Input(input): Input<PasswordHintRequest>,
) -> Result<Json<PasswordHint>, ApiError> {
    let email = email::parse(input.email.expose())?;
    let made_up = token::keyed(&state.auth.0.made_up_salt_key, [b"", email.as_bytes()])
        .finalize()
        .into_bytes();
    let row: Option<(u32, Vec<u8>)> = sqlx::query_as(
        "SELECT kdf, salt FROM passwords JOIN users ON users.id = user_id WHERE email = ?",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?;
    let (kdf, salt) = row.unwrap_or_else(|| (KDF, made_up[..16].to_vec()));
    Ok(Json(PasswordHint {
        kdf,
        salt: to_base64(&salt),
    }))
}

pub async fn sign_up(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<SignUp>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    terms::check(input.agreement)?;
    let ways = keys::Ways {
        password: input.password.is_some(),
        passkey: input.passkey.is_some(),
    };
    let vault = keys::new_vault(&input.keys, ways)?;
    let passkey = input
        .passkey
        .map(|passkey| passkeys::Joined::check(&state, passkey))
        .transpose()?;
    let user = match &passkey {
        Some(passkey) => passkey.user(),
        None => Uuid::from_bytes(token::random()?),
    };
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // Undone on its own if the email is taken, so that the invite comes back and
    // the conflict is counted before anyone else can use it.
    let mut attempt = db.begin().await?;
    let visitor = invites::redeem(&mut attempt, input.invite.expose(), &email).await?;
    // Only its owner can have the link that was sent there.
    let confirmed_at = visitor.then(now);
    let added = sqlx::query(
        "INSERT INTO users (id, created_at, email, vault, visitor, email_confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(user)
    .bind(now())
    .bind(&email)
    .bind(vault)
    .bind(visitor)
    .bind(confirmed_at)
    .execute(&mut *attempt)
    .await;
    if let Err(error) = added {
        let taken = error
            .as_database_error()
            .is_some_and(|e| e.is_unique_violation());
        if !taken {
            return Err(error.into());
        }
        attempt.rollback().await?;
        invites::count_conflict(&mut db, input.invite.expose()).await?;
        db.commit().await?;
        return Err(ApiError(ErrorCode::Conflict));
    }
    attempt.commit().await?;
    terms::note(&mut db, By::User(user)).await?;
    for key in &input.keys {
        keys::add(&mut db, user, key).await?;
    }
    let mut proof = None;
    if let Some(passkey) = passkey {
        let key = input.keys.iter().find(|k| k.kind == UnlockKind::Passkey);
        let key = key.map(|k| k.id);
        proof = Some(passkey.store(&state, &mut db, key).await?);
    }
    if let Some(password) = &input.password {
        let password = store(&state.auth, &mut db, user, password).await?;
        proof = Some(Proof::Password(password));
    }
    let proof = proof.ok_or(ApiError(ErrorCode::BadRequest))?;
    let session = sessions::start(&mut db, user, input.trust_device).await?;
    let vault_proof = &input.vault_proof;
    vaults::begin(&state.auth, &mut db, user, session.id, vault, vault_proof).await?;
    db.commit().await?;
    tracing::info!("account created");
    signed_in(
        &state,
        &caller,
        &email,
        user,
        session,
        input.trust_device,
        proof,
    )
    .await
}

pub async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<PasswordSignIn>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    let proof = fixed_bytes(input.proof.expose())?;
    let (user, password) = match check(&state, &caller, &email, &proof).await? {
        Checked::Right(user, password) => (user, password),
        Checked::Wrong => return Err(ApiError(ErrorCode::Unauthorized)),
        Checked::TooSoon(answer) => return Ok(answer),
    };
    if second::is_on(&state.db, user).await? {
        // No account details and no keys until the code is right.
        let trust_device = input.trust_device;
        let ticket = state.auth.ticket(
            Purpose::SecondFactor,
            PasswordWasRight {
                user,
                trust_device,
                password,
            },
        )?;
        return Ok(Json(SignInAnswer::CodeNeeded { ticket }).into_response());
    }
    let proof = Proof::Password(password);
    finish(&state, &caller, user, input.trust_device, proof).await
}

/// Signs in someone who has proved who they are in every way they need to.
pub(super) async fn finish(
    state: &AppState,
    caller: &Caller,
    user: Uuid,
    trust_device: bool,
    proof: Proof,
) -> Result<Response, ApiError> {
    // All of this may have changed since it was checked, which ended every
    // session there was. So it is looked at again where nothing can change it.
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    let (email, disabled): (String, bool) =
        sqlx::query_as("SELECT email, disabled FROM users WHERE id = ?")
            .bind(user)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(ApiError(ErrorCode::Unauthorized))?;
    // Said only to someone who could otherwise sign in.
    if disabled {
        return Err(ApiError(ErrorCode::Forbidden));
    }
    if !holds(&mut db, user, proof).await? {
        return Err(ApiError(ErrorCode::Unauthorized));
    }
    let session = sessions::start(&mut db, user, trust_device).await?;
    db.commit().await?;
    signed_in(state, caller, &email, user, session, trust_device, proof).await
}

/// Whether what proved who someone is still would.
async fn holds(db: &mut SqliteConnection, user: Uuid, proof: Proof) -> Result<bool, ApiError> {
    let passkey = match proof {
        Proof::Password(which) => {
            let same = fingerprint(&mut *db, user).await? == Some(which);
            return Ok(same && !second::is_on(db, user).await?);
        }
        Proof::PasswordAndCode(which) => return Ok(fingerprint(db, user).await? == Some(which)),
        Proof::Passkey { id, .. } => id,
    };
    let sql = "SELECT EXISTS (SELECT 1 FROM passkeys WHERE id = ? AND user_id = ?)";
    let holds = sqlx::query_scalar(sql).bind(passkey).bind(user);
    Ok(holds.fetch_one(db).await?)
}

pub async fn confirm(
    State(state): State<AppState>,
    session: CurrentSession,
    caller: Caller,
    Input(input): Input<ConfirmPassword>,
) -> Result<Response, ApiError> {
    let proof = fixed_bytes(input.proof.expose())?;
    let email = email_of(&state.db, session.user).await?;
    match check(&state, &caller, &email, &proof).await? {
        Checked::Right(user, password) if user == session.user => {
            // This hands out keys and allows changes, so it takes as much proof
            // as signing in.
            if second::is_on(&state.db, user).await? {
                let code = input.code.unwrap_or_default();
                match second::check(&state, &caller, user, &code).await? {
                    second::Checked::Right => {}
                    second::Checked::Wrong => return Err(ApiError(ErrorCode::Forbidden)),
                    second::Checked::TooSoon(answer) => return Ok(answer),
                }
            }
            sessions::confirm(&state.db, session.id).await?;
            let keys = keys::list(&state.db, user, Proof::Password(password)).await?;
            Ok(Json(UnlockKeys { keys }).into_response())
        }
        // Not 401, which would tell the browser that the session has ended.
        Checked::Right(..) | Checked::Wrong => Err(ApiError(ErrorCode::Forbidden)),
        Checked::TooSoon(answer) => Ok(answer),
    }
}

pub async fn change(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
    Input(input): Input<ChangePassword>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    store(&state.auth, &mut db, session.user, &input.password).await?;
    keys::replace(&mut db, session.user, UnlockKind::Password, &input.key).await?;
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    links::cancel_all(&mut db, session.user).await?;
    let news =
        notices::changed(&mut db, session.user, NoticeKind::PasswordChanged, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("password changed");
    Ok(StatusCode::NO_CONTENT)
}

/// For someone who wants only passkeys. Codes go too, because they guard only
/// signing in with a password.
pub async fn remove(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let gone = sqlx::query("DELETE FROM passwords WHERE user_id = ?")
        .bind(session.user)
        .execute(&mut *db)
        .await?
        .rows_affected();
    keys::retire_kind(&mut db, session.user, UnlockKind::Password).await?;
    second::turn_off(&mut db, session.user).await?;
    // Undone if this fails, because the transaction is not committed.
    keys::require_way_in(&mut db, session.user).await?;
    links::cancel_all(&mut db, session.user).await?;
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    let (user, kind) = (session.user, NoticeKind::PasswordRemoved);
    let news = notices::changed_if(gone == 1, &mut db, user, kind, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("password removed");
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn has_one(db: impl SqliteExecutor<'_>, user: Uuid) -> Result<bool, ApiError> {
    let sql = "SELECT EXISTS (SELECT 1 FROM passwords WHERE user_id = ?)";
    Ok(sqlx::query_scalar(sql).bind(user).fetch_one(db).await?)
}

pub(super) async fn email_of(db: &SqlitePool, user: Uuid) -> Result<String, ApiError> {
    Ok(sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(db)
        .await?)
}

/// Stands for the password now in use, and changes with it.
pub(super) async fn fingerprint(
    db: impl SqliteExecutor<'_>,
    user: Uuid,
) -> Result<Option<token::Hash>, ApiError> {
    let verifier: Option<Vec<u8>> =
        sqlx::query_scalar("SELECT verifier FROM passwords WHERE user_id = ?")
            .bind(user)
            .fetch_optional(db)
            .await?;
    Ok(verifier.map(|verifier| Sha256::digest(verifier).into()))
}

/// Sets or replaces a user's password. Returns its `fingerprint`.
pub(super) async fn store(
    auth: &Auth,
    db: &mut SqliteConnection,
    user: Uuid,
    password: &NewPassword,
) -> Result<token::Hash, ApiError> {
    if password.kdf != KDF {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    let salt = fixed_bytes::<16>(&password.salt)?;
    let proof = fixed_bytes::<32>(password.proof.expose())?;
    let verifier = token::keyed(&auth.0.verifier_key, [user.as_bytes(), &proof])
        .finalize()
        .into_bytes();
    sqlx::query(
        "INSERT INTO passwords (user_id, kdf, salt, verifier) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE
         SET kdf = excluded.kdf, salt = excluded.salt, verifier = excluded.verifier",
    )
    .bind(user)
    .bind(password.kdf)
    .bind(&salt[..])
    .bind(&verifier[..])
    .execute(db)
    .await?;
    Ok(Sha256::digest(verifier).into())
}

enum Checked {
    /// Whose password it is, and which one, as `fingerprint` says it.
    Right(Uuid, token::Hash),
    Wrong,
    TooSoon(Response),
}

/// Checks a sign-in half. Does the same work whether or not the email has an
/// account.
async fn check(
    state: &AppState,
    caller: &Caller,
    email: &str,
    proof: &[u8; 32],
) -> Result<Checked, ApiError> {
    let who = state.auth.who(Side::App, caller, email);
    if let Err(wait) = state.auth.0.limits.attempt(who).await {
        tracing::warn!("sign-in slowed down");
        return Ok(Checked::TooSoon(limits::too_soon(wait)));
    }
    let row: Option<(Uuid, Vec<u8>)> = sqlx::query_as(
        "SELECT user_id, verifier FROM passwords JOIN users ON users.id = user_id
         WHERE email = ?",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?;
    let known = row.is_some();
    let (user, verifier) = row.unwrap_or_else(|| (Uuid::nil(), vec![0; 32]));
    let right = token::keyed(&state.auth.0.verifier_key, [user.as_bytes(), proof])
        .verify_slice(&verifier)
        .is_ok();
    if right && known {
        state.auth.0.limits.succeeded(who);
        Ok(Checked::Right(user, Sha256::digest(verifier).into()))
    } else {
        tracing::warn!("sign-in failed");
        Ok(Checked::Wrong)
    }
}

/// The answer to a successful sign-in: the account and its cookies.
async fn signed_in(
    state: &AppState,
    caller: &Caller,
    email: &str,
    user: Uuid,
    session: NewSession,
    trusted: bool,
    proof: Proof,
) -> Result<Response, ApiError> {
    // A browser that signs in again leaves no old session behind.
    if let Some(old) = cookie(&caller.headers, state.auth.session_cookie()).and_then(token::hash) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
            .bind(&old[..])
            .execute(&state.db)
            .await?;
    }
    let account = account(&state.db, user, session.id).await?;
    let cookies = AppendHeaders([
        (
            header::SET_COOKIE,
            state
                .auth
                .new_session_cookie(session.token.expose(), trusted),
        ),
        (
            header::SET_COOKIE,
            state.auth.familiar_cookie(Side::App, email)?,
        ),
    ]);
    let keys = keys::list(&state.db, user, proof).await?;
    Ok((
        cookies,
        Json(SignInAnswer::SignedIn(SignedIn { account, keys })),
    )
        .into_response())
}
