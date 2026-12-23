//! What a user should know about their account. An admin who controls the mail
//! server could hold back an email, so these are shown in the app as well.
//!
//! Someone who got in with an emailed reset sees them first. So reading one
//! clears it only for that session, and the list of all stays for 90 days.

use std::time::{Duration, UNIX_EPOCH};

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use inn_protocol::{ErrorCode, Notice, NoticeKind, NoticesRead};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{CurrentUser, browser, keys::KEPT_FOR as KEYS_KEPT_FOR, now, sessions::CurrentSession};
use crate::{AppState, error::ApiError, input::Input, mail::Letter};

const DAY: i64 = 24 * 60 * 60;
/// How long each new session shows a notice.
const SHOWN_FOR: i64 = 30 * DAY;
const KEPT_FOR: i64 = 90 * DAY;
/// How many notices of one kind [`changed`] leaves and mails in a day. Then a new
/// one takes the place of the last, so that nobody can bury the first ones or
/// flood a mailbox.
const MOST_A_DAY: usize = 5;

const KINDS: [NoticeKind; 16] = [
    NoticeKind::PasswordReset,
    NoticeKind::PasswordResetByAdmin,
    NoticeKind::ResetLinkByAdmin,
    NoticeKind::EmailChanged,
    NoticeKind::StartedFresh,
    NoticeKind::LockChanged,
    NoticeKind::AuthenticatorRemovedByAdmin,
    NoticeKind::WrongCodes,
    NoticeKind::SwitchedOffByAdmin,
    NoticeKind::PasskeyAdded,
    NoticeKind::PasskeyRemoved,
    NoticeKind::PasswordChanged,
    NoticeKind::PasswordRemoved,
    NoticeKind::CodesOff,
    NoticeKind::CodesMoved,
    NoticeKind::ResetsAllowed,
];

const fn name(kind: NoticeKind) -> &'static str {
    match kind {
        NoticeKind::PasswordReset => "password_reset",
        NoticeKind::PasswordResetByAdmin => "password_reset_by_admin",
        NoticeKind::ResetLinkByAdmin => "reset_link_by_admin",
        NoticeKind::EmailChanged => "email_changed",
        NoticeKind::StartedFresh => "started_fresh",
        NoticeKind::LockChanged => "lock_changed",
        NoticeKind::AuthenticatorRemovedByAdmin => "authenticator_removed_by_admin",
        NoticeKind::WrongCodes => "wrong_codes",
        NoticeKind::SwitchedOffByAdmin => "switched_off_by_admin",
        NoticeKind::PasskeyAdded => "passkey_added",
        NoticeKind::PasskeyRemoved => "passkey_removed",
        NoticeKind::PasswordChanged => "password_changed",
        NoticeKind::PasswordRemoved => "password_removed",
        NoticeKind::CodesOff => "codes_off",
        NoticeKind::CodesMoved => "codes_moved",
        NoticeKind::ResetsAllowed => "resets_allowed",
    }
}

/// Leaves a notice. Anything an admin does to an account leaves one.
pub async fn add(db: &mut SqliteConnection, user: Uuid, kind: NoticeKind) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO notices (user_id, kind, created_at) VALUES (?, ?, ?)")
        .bind(user)
        .bind(name(kind))
        .bind(now())
        .execute(db)
        .await?;
    Ok(())
}

/// Leaves a notice in place of the last one of its kind.
pub(super) async fn add_latest(
    db: &SqlitePool,
    user: Uuid,
    kind: NoticeKind,
) -> Result<(), ApiError> {
    let mut db = db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("DELETE FROM notices WHERE user_id = ? AND kind = ?")
        .bind(user)
        .bind(name(kind))
        .execute(&mut *db)
        .await?;
    add(&mut db, user, kind).await?;
    db.commit().await?;
    Ok(())
}

/// A message about a change, to be sent once the change is stored.
#[must_use]
pub struct News(Option<(String, Letter)>);

impl News {
    /// `to`: the address, if it is confirmed.
    pub(super) fn to(to: Option<String>, letter: Letter) -> Self {
        Self(to.map(|to| (to, letter)))
    }

    pub fn send(self, state: &AppState) {
        if let Some((to, letter)) = self.0 {
            state.mail.send_later(&state.db, to, letter);
        }
    }
}

/// Leaves a notice of a change that somebody made while signed in, and writes the
/// message about it if the address is confirmed.
pub(super) async fn changed(
    db: &mut SqliteConnection,
    user: Uuid,
    kind: NoticeKind,
    headers: &HeaderMap,
) -> Result<News, ApiError> {
    let browser = browser::kind(headers);
    let today: Vec<i64> = sqlx::query_scalar(
        "SELECT id FROM notices WHERE user_id = ? AND kind = ? AND created_at > ?
         ORDER BY id DESC",
    )
    .bind(user)
    .bind(name(kind))
    .bind(now() - DAY)
    .fetch_all(&mut *db)
    .await?;
    let last = today.first().filter(|_| today.len() >= MOST_A_DAY);
    if let Some(last) = last {
        sqlx::query("DELETE FROM notices WHERE id = ?")
            .bind(last)
            .execute(&mut *db)
            .await?;
    }
    sqlx::query("INSERT INTO notices (user_id, kind, created_at, browser) VALUES (?, ?, ?, ?)")
        .bind(user)
        .bind(name(kind))
        .bind(now())
        .bind(&browser)
        .execute(&mut *db)
        .await?;
    if last.is_some() {
        return Ok(News(None));
    }
    let email: Option<String> = sqlx::query_scalar(
        "SELECT email FROM users WHERE id = ? AND email_confirmed_at IS NOT NULL",
    )
    .bind(user)
    .fetch_optional(db)
    .await?;
    Ok(News(email.zip(letter(kind, browser.as_deref()))))
}

/// The same for something that may have been so before.
pub(super) async fn changed_if(
    did: bool,
    db: &mut SqliteConnection,
    user: Uuid,
    kind: NoticeKind,
    headers: &HeaderMap,
) -> Result<News, ApiError> {
    if did {
        changed(db, user, kind, headers).await
    } else {
        Ok(News(None))
    }
}

/// None for what is not told here.
fn letter(kind: NoticeKind, browser: Option<&str>) -> Option<Letter> {
    let (subject, what) = match kind {
        NoticeKind::PasskeyAdded => (
            "A passkey was added to your account",
            "A passkey was added to your InnKeeper account. It can sign in to it.",
        ),
        NoticeKind::PasskeyRemoved => (
            "A passkey was removed from your account",
            "A passkey was removed from your InnKeeper account. It no longer signs in.",
        ),
        NoticeKind::PasswordChanged => (
            "Your password was changed",
            "Your InnKeeper account has a new password.",
        ),
        NoticeKind::PasswordRemoved => (
            "Your password was removed",
            "The password of your InnKeeper account was removed. Only passkeys sign in now.",
        ),
        NoticeKind::CodesOff => (
            "Codes at sign-in were switched off",
            "Your InnKeeper account no longer asks for a code after the password.",
        ),
        NoticeKind::CodesMoved => (
            "Codes at sign-in come from another app",
            "The codes for signing in to your InnKeeper account come from another app now. The \
             old app and the old backup codes no longer work.",
        ),
        NoticeKind::ResetsAllowed => (
            "Resets were switched on",
            "The password of your InnKeeper account can now be reset with a link, sent to this \
             address or made by the person who runs your server.",
        ),
        NoticeKind::LockChanged => (
            "The lock on your stories was changed",
            "The lock on the stories in your InnKeeper account was changed, and other browsers \
             were signed out.",
        ),
        _ => return None,
    };
    let when = httpdate::fmt_http_date(UNIX_EPOCH + Duration::from_secs(now().unsigned_abs()));
    let browser = browser.unwrap_or("a browser that does not say what it is");
    let text = format!(
        "{what}\n\nWhen: {when}\nFrom: {browser}\n\n\
         If that was you, there is nothing to do.\n\n\
         If it was not, somebody else is in your account. Sign in and open Security in the \
         settings. End the other sessions, remove passkeys that are not yours, and choose a new \
         password. If you cannot get in, tell the person who runs your server.\n"
    );
    Some(Letter {
        subject,
        text: text.into(),
    })
}

/// The recent ones that this session has not read yet, oldest first.
pub(super) async fn unread(db: &SqlitePool, session: Uuid) -> Result<Vec<Notice>, ApiError> {
    let rows = sqlx::query_as(
        "SELECT notices.id, kind, notices.created_at, browser
         FROM notices JOIN sessions ON sessions.user_id = notices.user_id
         WHERE sessions.id = ? AND notices.id > notices_seen AND notices.created_at > ?
         ORDER BY notices.id",
    )
    .bind(session)
    .bind(now() - SHOWN_FOR)
    .fetch_all(db)
    .await?;
    from_rows(rows)
}

/// Everything that is still kept, newest first. Nobody can clear this list.
pub(super) async fn list(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<Vec<Notice>>, ApiError> {
    let rows = sqlx::query_as(
        "SELECT id, kind, created_at, browser FROM notices WHERE user_id = ? ORDER BY id DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    from_rows(rows).map(Json)
}

type Row = (i64, String, i64, Option<String>);

fn from_rows(rows: Vec<Row>) -> Result<Vec<Notice>, ApiError> {
    rows.into_iter()
        .map(|(id, kind, at, browser)| {
            let kind = KINDS
                .into_iter()
                .find(|k| name(*k) == kind)
                .ok_or(ApiError(ErrorCode::Internal))?;
            let safe = matches!(
                kind,
                NoticeKind::PasswordReset
                    | NoticeKind::PasswordResetByAdmin
                    | NoticeKind::StartedFresh
            );
            let safe_until = safe.then_some(at + KEYS_KEPT_FOR);
            Ok(Notice {
                id,
                kind,
                at,
                safe_until,
                browser,
            })
        })
        .collect()
}

/// Counts for this session only, and not for notices that are still to come.
pub(super) async fn read(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<NoticesRead>,
) -> Result<StatusCode, ApiError> {
    sqlx::query(
        "UPDATE sessions SET notices_seen = max(notices_seen, min(?,
           (SELECT COALESCE(max(id), 0) FROM notices WHERE notices.user_id = sessions.user_id)))
         WHERE id = ?",
    )
    .bind(input.up_to)
    .bind(session.id)
    .execute(&state.db)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM notices WHERE created_at <= ?")
        .bind(now() - KEPT_FOR)
        .execute(db)
        .await?;
    Ok(())
}
