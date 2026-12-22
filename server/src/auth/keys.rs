//! Wrapped vault keys. The server stores them and hands them back.

use axum::{extract::State, http::StatusCode};
use inn_protocol::{ChangeRecovery, ErrorCode, UnlockKind, WrappedKey};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{conflict_if_taken, now, sessions::ConfirmedSession, token};
use crate::{
    AppState,
    error::ApiError,
    input::{Input, some_bytes, to_base64},
};

/// A copy is 95 bytes today. The rest is room for later formats.
pub const MAX_BLOB: usize = 512;

const fn name(kind: UnlockKind) -> &'static str {
    match kind {
        UnlockKind::Password => "password",
        UnlockKind::Passkey => "passkey",
        UnlockKind::Recovery => "recovery",
    }
}

/// The ways to sign in that a new vault is made for.
#[derive(Clone, Copy)]
pub struct Ways {
    pub password: bool,
    pub passkey: bool,
}

/// The vault that the first wrapped keys belong to, if they fit the ways to sign
/// in: one for the recovery code, one for the password if there is one, and one
/// for the passkey. The passkey's may be missing if there is a password.
pub fn new_vault(keys: &[WrappedKey], ways: Ways) -> Result<Uuid, ApiError> {
    let count = |kind| keys.iter().filter(|key| key.kind == kind).count();
    let by_passkey = count(UnlockKind::Passkey);
    let complete = count(UnlockKind::Recovery) == 1
        && count(UnlockKind::Password) == usize::from(ways.password)
        && by_passkey <= usize::from(ways.passkey)
        && (ways.password || by_passkey == 1);
    let vault = keys.first().map(|key| key.vault);
    vault
        .filter(|vault| complete && keys.iter().all(|key| key.vault == *vault))
        .ok_or(ApiError(ErrorCode::BadRequest))
}

/// How someone has just proved who they are.
#[derive(Debug, Clone, Copy)]
pub enum Proof {
    /// Which one, as `password::fingerprint` says it.
    Password(token::Hash),
    /// The same with a code, or without need for one.
    PasswordAndCode(token::Hash),
    /// `key` is the wrapped key that the passkey opens, if there is one.
    Passkey { id: Uuid, key: Option<Uuid> },
}

/// How long a key from before an emailed reset stays after it was replaced.
pub(super) const KEPT_FOR: i64 = 30 * 24 * 60 * 60;

/// The wrapped keys that fit the proof, those in use first. After a passkey
/// those are the ones of all passkeys, its own before the others, and the
/// recovery code's. The browser tries each: someone who got in with an emailed
/// reset can say that a passkey opens a key which it does not. A password's copy lets its holder
/// guess the password without limits, so it goes only to someone who has just
/// given it.
pub async fn list(db: &SqlitePool, user: Uuid, proof: Proof) -> Result<Vec<WrappedKey>, ApiError> {
    let own = match proof {
        Proof::Passkey { key, .. } => key,
        _ => None,
    };
    let rows: Vec<(Uuid, Uuid, String, Vec<u8>)> = sqlx::query_as(
        "SELECT id, vault, kind, blob FROM wrapped_keys WHERE user_id = ?
         ORDER BY replaced_at IS NOT NULL, id IS NOT ?, created_at, id",
    )
    .bind(user)
    .bind(own)
    .fetch_all(db)
    .await?;
    rows.into_iter()
        .filter(|(_, _, kind, _)| match proof {
            Proof::Password(_) | Proof::PasswordAndCode(_) => true,
            Proof::Passkey { .. } => kind != name(UnlockKind::Password),
        })
        .map(|(id, vault, kind, blob)| {
            let kind = [
                UnlockKind::Password,
                UnlockKind::Passkey,
                UnlockKind::Recovery,
            ]
            .into_iter()
            .find(|k| name(*k) == kind)
            .ok_or(ApiError(ErrorCode::Internal))?;
            Ok(WrappedKey {
                id,
                vault,
                kind,
                blob: to_base64(&blob).into(),
            })
        })
        .collect()
}

pub async fn add(db: &mut SqliteConnection, user: Uuid, key: &WrappedKey) -> Result<(), ApiError> {
    let blob = some_bytes(key.blob.expose(), MAX_BLOB)?;
    sqlx::query(
        "INSERT INTO wrapped_keys (user_id, id, vault, kind, blob, created_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(user)
    .bind(key.id)
    .bind(key.vault)
    .bind(name(key.kind))
    .bind(blob)
    .bind(now())
    .execute(db)
    .await
    .map_err(conflict_if_taken)?;
    Ok(())
}

pub async fn vault_of(db: &mut SqliteConnection, user: Uuid, id: Uuid) -> Result<Uuid, ApiError> {
    let sql = "SELECT vault FROM wrapped_keys WHERE user_id = ? AND id = ?";
    Ok(sqlx::query_scalar(sql)
        .bind(user)
        .bind(id)
        .fetch_one(db)
        .await?)
}

/// Takes a key out of use. It is deleted, unless it is from before an emailed
/// reset. Then it stays for a while: a stranger who got in with the reset could
/// otherwise destroy the owner's only way back to their records.
pub async fn retire(db: &mut SqliteConnection, user: Uuid, id: Uuid) -> Result<(), ApiError> {
    let kept = sqlx::query(
        "UPDATE wrapped_keys SET replaced_at = COALESCE(replaced_at, ?)
         WHERE user_id = ? AND id = ?
           AND created_at <= (SELECT reset_at FROM users WHERE users.id = user_id)",
    )
    .bind(now())
    .bind(user)
    .bind(id)
    .execute(&mut *db)
    .await?
    .rows_affected();
    if kept == 0 {
        sqlx::query("DELETE FROM wrapped_keys WHERE user_id = ? AND id = ?")
            .bind(user)
            .bind(id)
            .execute(db)
            .await?;
    }
    Ok(())
}

/// Takes every key of a vault out of use. All of them stay for a while: whoever
/// got in with an emailed reset could otherwise destroy the owner's ways back.
pub async fn retire_all(
    db: &mut SqliteConnection,
    user: Uuid,
    vault: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE wrapped_keys SET replaced_at = COALESCE(replaced_at, ?)
         WHERE user_id = ? AND vault = ?",
    )
    .bind(now())
    .bind(user)
    .bind(vault)
    .execute(db)
    .await?;
    Ok(())
}

/// Whether this vault already has keys. A new one must be new.
pub async fn is_used(db: &mut SqliteConnection, user: Uuid, vault: Uuid) -> Result<bool, ApiError> {
    let sql = "SELECT EXISTS (SELECT 1 FROM wrapped_keys WHERE user_id = ? AND vault = ?)";
    Ok(sqlx::query_scalar(sql)
        .bind(user)
        .bind(vault)
        .fetch_one(db)
        .await?)
}

pub(super) async fn purge(db: &SqlitePool) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM wrapped_keys WHERE replaced_at <= ?")
        .bind(now() - KEPT_FOR)
        .execute(db)
        .await?;
    Ok(())
}

/// Swaps the wrapped key of one kind for the vault in use. Copies for older
/// vaults stay, because they may be the only way back to old records.
pub async fn replace(
    db: &mut SqliteConnection,
    user: Uuid,
    kind: UnlockKind,
    key: &WrappedKey,
) -> Result<(), ApiError> {
    let vault: Uuid = sqlx::query_scalar("SELECT vault FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&mut *db)
        .await?;
    if key.kind != kind || key.vault != vault {
        return Err(ApiError(ErrorCode::BadRequest));
    }
    retire_kind(db, user, kind).await?;
    add(db, user, key).await
}

/// Takes the keys of one kind out of use for the vault in use.
pub async fn retire_kind(
    db: &mut SqliteConnection,
    user: Uuid,
    kind: UnlockKind,
) -> Result<(), ApiError> {
    let old: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM wrapped_keys WHERE user_id = ? AND kind = ? AND replaced_at IS NULL
           AND vault = (SELECT vault FROM users WHERE id = user_id)",
    )
    .bind(user)
    .bind(name(kind))
    .fetch_all(&mut *db)
    .await?;
    for id in old {
        retire(db, user, id).await?;
    }
    Ok(())
}

/// Fails as a conflict unless a password or a passkey is left that opens the
/// vault in use. The recovery code must never be the only way. A password from an
/// emailed reset opens nothing until it has a key of its own.
pub async fn require_way_in(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    let way_in: bool = sqlx::query_scalar(
        "SELECT EXISTS (
           SELECT 1 FROM users JOIN wrapped_keys AS k ON k.user_id = users.id
           WHERE users.id = ? AND k.vault = users.vault AND k.replaced_at IS NULL AND (
             (k.kind = 'password' AND k.created_at > COALESCE(users.reset_at, 0)
               AND EXISTS (SELECT 1 FROM passwords WHERE user_id = users.id))
             OR EXISTS (SELECT 1 FROM passkeys WHERE user_id = users.id AND key_id = k.id)))",
    )
    .bind(user)
    .fetch_one(db)
    .await?;
    way_in.then_some(()).ok_or(ApiError(ErrorCode::Conflict))
}

pub async fn change_recovery(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<ChangeRecovery>,
) -> Result<StatusCode, ApiError> {
    let mut db = session.write(&state.db).await?;
    replace(&mut db, session.user, UnlockKind::Recovery, &input.key).await?;
    db.commit().await?;
    tracing::info!("recovery code changed");
    Ok(StatusCode::NO_CONTENT)
}
