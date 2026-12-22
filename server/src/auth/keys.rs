//! Wrapped vault keys. The server stores them and hands them back.

use axum::{extract::State, http::StatusCode};
use inn_protocol::{ChangeRecovery, ErrorCode, UnlockKind, WrappedKey};
use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use super::{now, sessions::ConfirmedSession, token};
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

/// How someone has just proved who they are.
#[derive(Debug, Clone, Copy)]
pub enum Proof {
    /// Which one, as `password::fingerprint` says it.
    Password(token::Hash),
    /// `key` is the wrapped key that the passkey opens, if there is one.
    Passkey { id: Uuid, key: Option<Uuid> },
}

/// The wrapped keys that fit the proof. After a passkey those are its own and
/// the recovery code's. A password's copy lets its holder guess the password
/// without limits, so it goes only to someone who has just given it.
pub async fn list(db: &SqlitePool, user: Uuid, proof: Proof) -> Result<Vec<WrappedKey>, ApiError> {
    let rows: Vec<(Uuid, Uuid, String, Vec<u8>)> = sqlx::query_as(
        "SELECT id, vault, kind, blob FROM wrapped_keys WHERE user_id = ? ORDER BY created_at, id",
    )
    .bind(user)
    .fetch_all(db)
    .await?;
    rows.into_iter()
        .filter(|(id, _, kind, _)| match proof {
            Proof::Password(_) => true,
            Proof::Passkey { key, .. } => Some(*id) == key || kind == name(UnlockKind::Recovery),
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
    .map_err(|error| match error.as_database_error() {
        Some(e) if e.is_unique_violation() => ApiError(ErrorCode::Conflict),
        _ => error.into(),
    })?;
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
    sqlx::query("DELETE FROM wrapped_keys WHERE user_id = ? AND vault = ? AND kind = ?")
        .bind(user)
        .bind(vault)
        .bind(name(kind))
        .execute(&mut *db)
        .await?;
    add(db, user, key).await
}

pub async fn change_recovery(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<ChangeRecovery>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    replace(&mut db, session.user, UnlockKind::Recovery, &input.key).await?;
    db.commit().await?;
    tracing::info!("recovery code changed");
    Ok(StatusCode::NO_CONTENT)
}
