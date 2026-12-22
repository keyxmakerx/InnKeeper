//! Sign-up, and signing in with a password.
//!
//! The browser stretches the password and sends one half of the result. That
//! half is stored only as a hash keyed with the server secret.

use std::time::Instant;

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{AppendHeaders, IntoResponse, Response},
};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use hmac::Mac;
use inn_protocol::{
    ChangePassword, ConfirmPassword, ErrorCode, NewPassword, PasswordHint, PasswordHintRequest,
    PasswordSignIn, SignUp, UnlockKind,
};
use sha2::{Digest, Sha256};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{
    Auth, account, invites, keys,
    limits::Who,
    now,
    sessions::{self, ConfirmedSession, CurrentSession, NewSession, build_cookie, cookie},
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

const FAMILIAR_FOR: i64 = 365 * 24 * 60 * 60;

/// The one spelling under which an email is stored and looked up. Plain ASCII
/// only, so that two addresses cannot look alike.
fn normalize(email: &str) -> Option<String> {
    let email = email.trim().to_ascii_lowercase();
    let (name, domain) = email.rsplit_once('@')?;
    let fits = email.len() <= 254 && !name.is_empty() && !domain.is_empty();
    let plain = email.chars().all(|c| c.is_ascii_graphic());
    let safe = !name.contains(['@', '<', '>', ',', ';', '"', '\\', '(', ')']);
    let host = domain
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    (fits && plain && safe && host).then_some(email)
}

fn email(text: &str) -> Result<String, ApiError> {
    normalize(text).ok_or(ApiError(ErrorCode::BadRequest))
}

pub async fn hint(
    State(state): State<AppState>,
    Input(input): Input<PasswordHintRequest>,
) -> Result<Json<PasswordHint>, ApiError> {
    let email = email(input.email.expose())?;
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
    headers: HeaderMap,
    Input(input): Input<SignUp>,
) -> Result<Response, ApiError> {
    let email = email(input.email.expose())?;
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
    invites::redeem(&mut db, input.invite.expose()).await?;
    sqlx::query("INSERT INTO users (id, created_at, email, vault) VALUES (?, ?, ?, ?)")
        .bind(user)
        .bind(now())
        .bind(&email)
        .bind(first.vault)
        .execute(&mut *db)
        .await
        .map_err(|error| match error.as_database_error() {
            Some(e) if e.is_unique_violation() => ApiError(ErrorCode::Conflict),
            _ => error.into(),
        })?;
    store(&state.auth, &mut db, user, &input.password).await?;
    for key in &input.keys {
        keys::add(&mut db, user, key).await?;
    }
    let session = sessions::start(&mut db, user, input.trust_device).await?;
    db.commit().await?;
    tracing::info!("account created");
    signed_in(&state, &headers, &email, user, session, input.trust_device).await
}

pub async fn sign_in(
    State(state): State<AppState>,
    headers: HeaderMap,
    Input(input): Input<PasswordSignIn>,
) -> Result<Response, ApiError> {
    let email = email(input.email.expose())?;
    let proof = fixed_bytes(input.proof.expose())?;
    let user = match check(&state, &headers, &email, &proof).await? {
        Checked::Right(user) => user,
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
    let session = sessions::start(&mut db, user, input.trust_device).await?;
    db.commit().await?;
    signed_in(&state, &headers, &email, user, session, input.trust_device).await
}

pub async fn confirm(
    State(state): State<AppState>,
    session: CurrentSession,
    headers: HeaderMap,
    Input(input): Input<ConfirmPassword>,
) -> Result<Response, ApiError> {
    let proof = fixed_bytes(input.proof.expose())?;
    let email = email_of(&state.db, session.user).await?;
    match check(&state, &headers, &email, &proof).await? {
        Checked::Right(user) if user == session.user => {
            sessions::confirm(&state.db, session.id).await?;
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        // Not 401, which would tell the browser that the session has ended.
        Checked::Right(_) | Checked::Wrong => Err(ApiError(ErrorCode::Forbidden)),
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
    Right(Uuid),
    Wrong,
    TooSoon(Response),
}

/// Checks a sign-in half. Does the same work whether or not the email has an
/// account.
async fn check(
    state: &AppState,
    headers: &HeaderMap,
    email: &str,
    proof: &[u8; 32],
) -> Result<Checked, ApiError> {
    let who = state.auth.who(headers, email);
    if let Err(wait) = state.auth.0.limits.begin(who, Instant::now()) {
        tracing::warn!("sign-in slowed down");
        let seconds = wait.as_secs() + 1;
        let answer = (
            [(header::RETRY_AFTER, seconds.to_string())],
            ApiError(ErrorCode::RateLimited),
        );
        return Ok(Checked::TooSoon(answer.into_response()));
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
        Ok(Checked::Right(user))
    } else {
        tracing::warn!("sign-in failed");
        Ok(Checked::Wrong)
    }
}

/// The answer to a successful sign-in: the account and its cookies.
async fn signed_in(
    state: &AppState,
    headers: &HeaderMap,
    email: &str,
    user: Uuid,
    session: NewSession,
    trusted: bool,
) -> Result<Response, ApiError> {
    // A browser that signs in again leaves no old session behind.
    if let Some(old) = cookie(headers, state.auth.session_cookie()).and_then(token::hash) {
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
        (header::SET_COOKIE, state.auth.familiar_cookie(email)?),
    ]);
    Ok((cookies, Json(account)).into_response())
}

/// Browsers that have signed in before carry a mark: random bytes, and a keyed
/// hash that ties them to the email. It grants nothing except its own count of
/// failed attempts, and it does not reveal the email.
impl Auth {
    fn familiar_name(&self) -> &'static str {
        if self.0.secure {
            "__Secure-innkeeper-familiar"
        } else {
            "innkeeper-familiar"
        }
    }

    fn familiar_cookie(&self, email: &str) -> Result<axum::http::HeaderValue, ApiError> {
        let mut mark = token::random::<16>()?.to_vec();
        let mac = token::keyed(&self.0.familiar_key, [&mark, email.as_bytes()])
            .finalize()
            .into_bytes();
        mark.extend_from_slice(&mac);
        Ok(build_cookie(
            self.familiar_name(),
            &BASE64_URL_SAFE_NO_PAD.encode(mark),
            "/api/auth",
            Some(FAMILIAR_FOR),
            self.0.secure,
        ))
    }

    fn who(&self, headers: &HeaderMap, email: &str) -> Who {
        let mark = cookie(headers, self.familiar_name())
            .and_then(|value| BASE64_URL_SAFE_NO_PAD.decode(value).ok())
            .filter(|mark| {
                mark.len() == 48
                    && token::keyed(&self.0.familiar_key, [&mark[..16], email.as_bytes()])
                        .verify_slice(&mark[16..])
                        .is_ok()
            });
        match mark {
            Some(mark) => Who {
                key: Sha256::digest(&mark).into(),
                familiar: true,
            },
            None => Who {
                key: Sha256::digest(email.as_bytes()).into(),
                familiar: false,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn one_address_has_one_spelling() {
        assert_eq!(
            normalize("  Wren@Inn.Example ").as_deref(),
            Some("wren@inn.example")
        );
        for bad in [
            "",
            "wren",
            "@inn.example",
            "wren@",
            "wren@inn@inn.example",
            "wren@inn.example\r\nBcc: x@inn.example",
            "wren <wren@inn.example>",
            "wrén@inn.example",
        ] {
            assert_eq!(normalize(bad), None, "{bad}");
        }
    }
}
