//! "Change my vault key": the account moves to a new vault that the browser made.
//!
//! What was written before stays as it is. The browser has put what opens it into
//! records of the new vault, and seals it again piece by piece.

use std::collections::HashSet;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
};
use inn_protocol::{ChangeVault, ErrorCode, NoticeKind, UnlockKind, WrappedKey};
use uuid::Uuid;

use super::{
    keys, links, notices, passkeys, password,
    sessions::{self, ConfirmedSession},
    vaults,
};
use crate::{AppState, error::ApiError, input::Input, records};

pub(super) async fn change(
    State(state): State<AppState>,
    session: ConfirmedSession,
    headers: HeaderMap,
    Input(input): Input<ChangeVault>,
) -> Result<StatusCode, ApiError> {
    let vault = new_vault(&input)?;
    let user = session.user;
    let mut db = session.write(&state.db).await?;
    let current: Uuid = sqlx::query_scalar("SELECT vault FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&mut *db)
        .await?;
    // Something was written that the browser's list of old records does not know.
    let behind = records::latest(&mut *db, user).await? != input.seq;
    // An old password would go on signing in without opening anything.
    let old_password = input.password.is_none() && password::has_one(&mut *db, user).await?;
    if current != input.from || behind || old_password {
        return Err(ApiError(ErrorCode::Conflict));
    }
    // Whoever changes their lock can open it. A stranger after an emailed reset
    // cannot, and must not put an end to the owner's copies.
    vaults::require_shown_in_use(&mut db, user, session.id).await?;
    vaults::change_to(&mut db, user, session.id, vault).await?;

    keys::retire_all(&mut db, user, current).await?;
    sqlx::query("UPDATE users SET vault = ? WHERE id = ?")
        .bind(vault)
        .bind(user)
        .execute(&mut *db)
        .await?;
    for key in &input.keys {
        keys::add(&mut db, user, key).await?;
    }
    if let Some(password) = &input.password {
        password::store(&state.auth, &mut db, user, password).await?;
    }
    let mut moved = Vec::new();
    for passkey in &input.passkeys {
        let id = passkeys::with_credential(&mut db, user, &passkey.credential).await?;
        keys::add(&mut db, user, &passkey.key).await?;
        passkeys::use_key(&mut db, user, id, passkey.key.id).await?;
        moved.push(id);
    }
    // One that nobody used just now could belong to whoever got in before.
    passkeys::remove_others(&mut db, user, &moved).await?;
    links::cancel_all(&mut db, user).await?;
    sessions::end_all_but(&mut db, user, session.id).await?;
    sessions::forget_key(&mut db, session.id).await?;
    let news = notices::changed(&mut db, user, NoticeKind::LockChanged, &headers).await?;
    db.commit().await?;
    news.send(&state);
    tracing::info!("vault key changed");
    Ok(StatusCode::NO_CONTENT)
}

/// The vault that all the new copies are for, if each has its place.
fn new_vault(input: &ChangeVault) -> Result<Uuid, ApiError> {
    let kinds: Vec<UnlockKind> = input.keys.iter().map(|key| key.kind).collect();
    let count = |kind| kinds.iter().filter(|one| **one == kind).count();
    let credentials = input.passkeys.iter().map(|one| one.credential.expose());
    let different: HashSet<&String> = credentials.collect();
    let all: Vec<&WrappedKey> = input
        .keys
        .iter()
        .chain(input.passkeys.iter().map(|one| &one.key))
        .collect();
    let complete = count(UnlockKind::Recovery) == 1
        && count(UnlockKind::Password) == usize::from(input.password.is_some())
        && count(UnlockKind::Passkey) == 0
        && input
            .passkeys
            .iter()
            .all(|one| one.key.kind == UnlockKind::Passkey)
        && different.len() == input.passkeys.len()
        && different.len() <= passkeys::MAX_PASSKEYS as usize
        && (input.password.is_some() || !input.passkeys.is_empty());
    all.first()
        .map(|key| key.vault)
        .filter(|vault| complete && all.iter().all(|key| key.vault == *vault))
        .ok_or(ApiError(ErrorCode::BadRequest))
}
