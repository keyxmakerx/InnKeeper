//! Resets with a link, by email or from an admin, and starting fresh.
//!
//! A reset gives back the account and not its content. The wrapped keys stay as
//! they are, so the vault opens only with a passkey, the old password or the
//! recovery code. If none is left, "start fresh" begins a new vault beside it.

use std::time::Duration;

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use inn_protocol::{
    AllowReset, CheckReset, ErrorCode, FinishReset, NoticeKind, Private, RequestReset, ResetInfo,
    StartFresh, UnlockKind,
};
use sqlx::{SqliteConnection, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use super::{
    Side,
    caller::Caller,
    email,
    keys::{self, Proof},
    limits,
    links::{self, Link, Purpose},
    notices::{self, News},
    now, passkeys, password, second,
    sessions::{self, ConfirmedSession},
    token, vaults,
};
use crate::{
    AppState,
    error::ApiError,
    input::Input,
    mail::{self, Letter},
};

/// At most one message in this time, so nobody's mailbox can be flooded.
const PAUSE: i64 = 5 * 60;
/// A message leaves after a random part of this.
const LONGEST_WAIT: Duration = Duration::from_secs(3);

pub(super) async fn request(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<RequestReset>,
) -> Result<Response, ApiError> {
    let email = email::parse(input.email.expose())?;
    if !mail::is_set_up(&state.db).await? {
        return Err(ApiError(ErrorCode::NotFound));
    }
    let who = state.auth.who(Side::App, &caller, &email);
    if let Err(wait) = state.auth.0.reset_limits.attempt(who).await {
        tracing::warn!("resets slowed down");
        return Ok(limits::too_soon(wait));
    }
    // In the background, so that the time this takes does not show whether the
    // address has an account. Failures are logged where they happen.
    // The wait hides it from the next one who writes to the database, too.
    let wait = some_time()?;
    tokio::spawn(async move {
        tokio::time::sleep(wait).await;
        send(&state, &email).await
    });
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// How long a message waits before it leaves.
pub(super) fn some_time() -> Result<Duration, ApiError> {
    let part = f64::from(u16::from_le_bytes(token::random()?)) / 65535.0;
    Ok(LONGEST_WAIT.mul_f64(part))
}

async fn send(state: &AppState, email: &str) -> Result<(), ApiError> {
    let user: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM users
         WHERE email = ? AND email_confirmed_at IS NOT NULL AND email_reset = 1 AND disabled = 0",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?;
    let Some(user) = user else {
        return Ok(());
    };
    // Two requests at the same moment must not both send one.
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    if links::count_since(&mut *db, Purpose::Reset, user, now() - PAUSE).await? > 0 {
        return Ok(());
    }
    let token = links::create(&mut *db, Purpose::Reset, user, None, email).await?;
    db.commit().await?;
    let link = state.mail.link("reset", &token);
    let letter = Letter {
        subject: "Reset your password",
        text: format!(
            "Open this link to choose a new InnKeeper password:\n\n{link}\n\n\
             It works once, for 30 minutes. If you did not ask for this, do nothing.\n\n\
             A new password does not open your old chats. For that you need a passkey, \
             your old password or your recovery code.\n"
        )
        .into(),
    };
    state.mail.send(&state.db, email, letter).await?;
    Ok(())
}

/// A link for somebody who cannot get one by email, given to them by an admin. It
/// ends the ones before it. The account keeps a notice of it, and the message goes
/// only to an address that was confirmed.
///
/// `Conflict` if the person has switched resets off, or an admin the account.
pub async fn link_by_admin(
    state: &AppState,
    db: &mut SqliteConnection,
    user: Uuid,
) -> Result<(Private<String>, News), ApiError> {
    let (email, confirmed, allowed): (String, bool, bool) = sqlx::query_as(
        "SELECT email, email_confirmed_at IS NOT NULL, email_reset = 1 AND disabled = 0
         FROM users WHERE id = ?",
    )
    .bind(user)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(ApiError(ErrorCode::NotFound))?;
    if !allowed {
        return Err(ApiError(ErrorCode::Conflict));
    }
    links::cancel(db, Purpose::Reset, user).await?;
    let token = links::create(&mut *db, Purpose::ResetByAdmin, user, None, &email).await?;
    notices::add(db, user, NoticeKind::ResetLinkByAdmin).await?;
    let letter = Letter {
        subject: "A link for a new password was made",
        text: "The person who runs your InnKeeper server made a link that lets you choose \
               a new password. They give it to you themselves. It works once, for a day.\n\n\
               If you did not ask for it, ask them why. Choosing a new password yourself, under \
               Security in the settings, makes the link useless.\n"
            .to_owned()
            .into(),
    };
    let link = state.mail.link("reset", &token).into();
    Ok((link, News::to(confirmed.then_some(email), letter)))
}

/// A link counts only while the account still has the address it was made for.
async fn find(db: &SqlitePool, token: &Private<String>) -> Result<Link, ApiError> {
    let link = links::find(db, Purpose::Reset, token).await?;
    require_good(db, &link).await?;
    Ok(link)
}

async fn require_good(db: impl SqliteExecutor<'_>, link: &Link) -> Result<(), ApiError> {
    let good: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users
                        WHERE id = ? AND email = ? AND email_reset = 1 AND disabled = 0)",
    )
    .bind(link.user)
    .bind(&link.email)
    .fetch_one(db)
    .await?;
    good.then_some(()).ok_or(ApiError(ErrorCode::NotFound))
}

pub(super) async fn check(
    State(state): State<AppState>,
    Input(input): Input<CheckReset>,
) -> Result<Json<ResetInfo>, ApiError> {
    let link = find(&state.db, &input.token).await?;
    let code_needed = second::is_on(&state.db, link.user).await?;
    Ok(Json(ResetInfo {
        code_needed,
        email: link.email.into(),
    }))
}

pub(super) async fn finish(
    State(state): State<AppState>,
    caller: Caller,
    Input(input): Input<FinishReset>,
) -> Result<Response, ApiError> {
    let link = find(&state.db, &input.token).await?;
    let code_needed = second::is_on(&state.db, link.user).await?;
    if code_needed {
        let code = input.code.unwrap_or_default();
        match second::check(&state, &caller, link.user, &code).await? {
            second::Checked::Right => {}
            second::Checked::Wrong => return Err(ApiError(ErrorCode::Forbidden)),
            second::Checked::TooSoon(answer) => return Ok(answer),
        }
    }
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // The account may have been switched off or given codes in the meantime.
    require_good(&mut *db, &link).await?;
    if !code_needed && second::is_on(&mut *db, link.user).await? {
        return Err(ApiError(ErrorCode::Forbidden));
    }
    links::spend(&mut db, &link).await?;
    links::cancel_all(&mut db, link.user).await?;
    let password = password::store(&state.auth, &mut db, link.user, &input.password).await?;
    sqlx::query("UPDATE users SET reset_at = ? WHERE id = ?")
        .bind(now())
        .bind(link.user)
        .execute(&mut *db)
        .await?;
    sessions::end_all(&mut db, link.user).await?;
    let kind = if link.by_admin {
        NoticeKind::PasswordResetByAdmin
    } else {
        NoticeKind::PasswordReset
    };
    notices::add(&mut db, link.user, kind).await?;
    // An admin's link also works for somebody whose address nobody has confirmed.
    let confirmed: Option<String> = sqlx::query_scalar(
        "SELECT email FROM users WHERE id = ? AND email_confirmed_at IS NOT NULL",
    )
    .bind(link.user)
    .fetch_optional(&mut *db)
    .await?;
    db.commit().await?;
    let from = if link.by_admin {
        tracing::warn!("password reset with a link from an admin");
        "a link that the person who runs your server made"
    } else {
        tracing::warn!("password reset by email");
        "a link from this mailbox"
    };
    let letter = Letter {
        subject: "Your password was reset",
        text: format!(
            "Your InnKeeper password was just changed with {from}. \
             Nobody can delete the stories in your account for at least 30 days \
             without a passkey, your old password or your recovery code.\n\n\
             If that was not you, tell the person who runs your server before then.\n"
        )
        .into(),
    };
    News::to(confirmed, letter).send(&state);
    password::finish(
        &state,
        &caller,
        link.user,
        input.trust_device,
        Proof::PasswordAndCode(password),
    )
    .await
}

pub(super) async fn allow(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
    Input(input): Input<AllowReset>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    let switched =
        sqlx::query("UPDATE users SET email_reset = ?1 WHERE id = ?2 AND email_reset <> ?1")
            .bind(input.allowed)
            .bind(session.user)
            .execute(&mut *db)
            .await?
            .rows_affected();
    links::cancel(&mut db, Purpose::Reset, session.user).await?;
    let (user, kind) = (session.user, NoticeKind::ResetsAllowed);
    let did = input.allowed && switched == 1;
    let news = notices::changed_if(did, &mut db, user, kind, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!(allowed = input.allowed, "emailed resets switched");
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn start_fresh(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<StartFresh>,
) -> Result<StatusCode, ApiError> {
    let ways = keys::Ways {
        password: input.password.is_some(),
        passkey: input.passkey.is_some(),
    };
    let vault = keys::new_vault(&input.keys, ways)?;
    let mut db = session.write(&state.db).await?;
    // Without a new one, an old password would sign in and open nothing.
    let old_password =
        input.password.is_none() && password::has_one(&mut *db, session.user).await?;
    if old_password {
        return Err(ApiError(ErrorCode::Conflict));
    }
    let proof = &input.vault_proof;
    vaults::begin(&state.auth, &mut db, session.user, session.id, vault, proof).await?;
    sqlx::query("UPDATE users SET vault = ?, fresh_at = ? WHERE id = ?")
        .bind(vault)
        .bind(now())
        .bind(session.user)
        .execute(&mut *db)
        .await?;
    for key in &input.keys {
        keys::add(&mut db, session.user, key).await?;
    }
    if let Some(password) = &input.password {
        password::store(&state.auth, &mut db, session.user, password).await?;
    }
    if let Some(passkey) = input.passkey {
        let key = input.keys.iter().find(|k| k.kind == UnlockKind::Passkey);
        let key = key.ok_or(ApiError(ErrorCode::BadRequest))?;
        passkeys::use_key(&mut db, session.user, passkey, key.id).await?;
    }
    links::cancel_all(&mut db, session.user).await?;
    sessions::end_all_but(&mut db, session.user, session.id).await?;
    notices::add(&mut db, session.user, NoticeKind::StartedFresh).await?;
    let email: Option<String> = sqlx::query_scalar(
        "SELECT email FROM users WHERE id = ? AND email_confirmed_at IS NOT NULL",
    )
    .bind(session.user)
    .fetch_optional(&mut *db)
    .await?;
    db.commit().await?;
    tracing::warn!("a user started a new vault");
    if let Some(email) = email {
        let letter = Letter {
            subject: "Your account started fresh",
            text: "Your InnKeeper account now locks new stories with a new key. The old \
                   stories are still there, locked, and nobody can delete them for 30 days \
                   without the old key.\n\n\
                   If that was not you, tell the person who runs your server before then. A \
                   passkey, your old password or your recovery code opens the old stories \
                   again.\n"
                .to_owned()
                .into(),
        };
        state.mail.send_later(&state.db, email, letter);
    }
    Ok(StatusCode::NO_CONTENT)
}
