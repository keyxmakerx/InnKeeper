//! Sign-up, and signing in with a password.
//!
//! The browser stretches the password and sends one half of the result. That
//! half is stored only as a hash keyed with the server secret.

use axum::{
    Json,
    extract::State,
    http::{StatusCode, header},
    response::{AppendHeaders, IntoResponse, Response},
};
use hmac::Mac;
use inn_protocol::{
    ChangePassword, ConfirmPassword, ErrorCode, NewPassword, PasswordHint, PasswordHintRequest,
    PasswordSignIn, SignUp, SignedIn, UnlockKeys, UnlockKind,
};
use sqlx::{Connection, SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{
    Auth, Side, account,
    caller::Caller,
    email, invites, keys, limits, now,
    sessions::{self, ConfirmedSession, CurrentSession, NewSession, cookie},
    token,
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
    let [first, second] = input.keys.as_slice() else {
        return Err(ApiError(ErrorCode::BadRequest));
    };
    let kinds = [first.kind, second.kind];
    let complete = kinds.contains(&UnlockKind::Password) && kinds.contains(&UnlockKind::Recovery);
    if !input.adult || !complete || first.vault != second.vault {
        return Err(ApiError(ErrorCode::BadRequest));
    }

    let user = Uuid::from_bytes(token::random()?);
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // Undone on its own if the email is taken, so that the invite comes back and
    // the conflict is counted before anyone else can use it.
    let mut attempt = db.begin().await?;
    invites::redeem(&mut attempt, input.invite.expose()).await?;
    let added = sqlx::query("INSERT INTO users (id, created_at, email, vault) VALUES (?, ?, ?, ?)")
        .bind(user)
        .bind(now())
        .bind(&email)
        .bind(first.vault)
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
    store(&state.auth, &mut db, user, &input.password).await?;
    for key in &input.keys {
        keys::add(&mut db, user, key).await?;
    }
    let session = sessions::start(&mut db, user, input.trust_device).await?;
    db.commit().await?;
    tracing::info!("account created");
    signed_in(&state, &caller, &email, user, session, input.trust_device).await
}

pub async fn sign_in(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<PasswordSignIn>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    let proof = fixed_bytes(input.proof.expose())?;
    let (user, verifier) = match check(&state, &caller, &email, &proof).await? {
        Checked::Right(user, verifier) => (user, verifier),
        Checked::Wrong => return Err(ApiError(ErrorCode::Unauthorized)),
        Checked::TooSoon(answer) => return Ok(answer),
    };
    let disabled: bool = sqlx::query_scalar("SELECT disabled FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&state.db)
        .await?;
    // Said only to someone who knows the password.
    if disabled {
        return Err(ApiError(ErrorCode::Forbidden));
    }
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // The password may have changed since it was checked, which ended all
    // sessions there were.
    let still: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM passwords WHERE user_id = ? AND verifier = ?)",
    )
    .bind(user)
    .bind(verifier)
    .fetch_one(&mut *db)
    .await?;
    if !still {
        return Err(ApiError(ErrorCode::Unauthorized));
    }
    let session = sessions::start(&mut db, user, input.trust_device).await?;
    db.commit().await?;
    signed_in(&state, &caller, &email, user, session, input.trust_device).await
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
        Checked::Right(user, _) if user == session.user => {
            sessions::confirm(&state.db, session.id).await?;
            let keys = keys::list(&state.db, user).await?;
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
    Input(input): Input<ChangePassword>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    store(&state.auth, &mut db, session.user, &input.password).await?;
    keys::replace(&mut db, session.user, UnlockKind::Password, &input.key).await?;
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    db.commit().await?;
    tracing::info!("password changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn email_of(db: &SqlitePool, user: Uuid) -> Result<String, ApiError> {
    Ok(sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(db)
        .await?)
}

/// Sets or replaces a user's password.
async fn store(
    auth: &Auth,
    db: &mut SqliteConnection,
    user: Uuid,
    password: &NewPassword,
) -> Result<(), ApiError> {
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
    Ok(())
}

enum Checked {
    /// Whose password it is, and the verifier it was compared with.
    Right(Uuid, Vec<u8>),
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
        Ok(Checked::Right(user, verifier))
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
    let keys = keys::list(&state.db, user).await?;
    Ok((cookies, Json(SignedIn { account, keys })).into_response())
}
