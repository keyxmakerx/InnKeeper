//! Which vaults an account has had, and who has shown that they hold the key.
//!
//! Someone with only a session, such as after an emailed reset, cannot read what
//! the vault holds. They must not be able to destroy it either. So the browser
//! gives a value made from the vault's key when it makes the vault, and shows it
//! again after unlocking.

use axum::{
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
};
use hmac::Mac;
use inn_protocol::{ErrorCode, PrepareVault, Private, ShowVaultKey};
use sqlx::SqliteConnection;
use uuid::Uuid;

use super::{
    Auth, CurrentUser, conflict_if_taken,
    keys::KEPT_FOR,
    now,
    sessions::{ConfirmedSession, CurrentSession},
    terms::{self, By},
    token,
};
use crate::{
    AppState,
    error::ApiError,
    input::{Input, fixed_bytes},
};

/// More than anyone needs, so that nobody can fill the disk with them.
const MOST: i64 = 1000;
/// Those in use or out of use for less than 30 days. Without this, somebody who
/// got in for a moment could use up all the others, and the owner could never
/// change their lock again.
const MOST_LATELY: i64 = 20;
/// Above that, a fresh start is still possible this long after the last one. An
/// owner who takes the account back must not have to wait until the 30 days for
/// their old stories are over.
const FRESH_AFTER: i64 = 24 * 60 * 60;

/// Notes a new vault that takes the place of the one in use, in the transaction
/// that makes it. Fails as a conflict if the account has had this one.
pub(super) async fn begin(
    auth: &Auth,
    db: &mut SqliteConnection,
    user: Uuid,
    session: Uuid,
    vault: Uuid,
    proof: &Private<String>,
) -> Result<(), ApiError> {
    let proof = fixed_bytes(proof.expose())?;
    let hash = auth.vault_proof(user, vault, &proof).finalize();
    let fresh_again: bool =
        sqlx::query_scalar("SELECT COALESCE(fresh_at <= ?, 1) FROM users WHERE id = ?")
            .bind(now() - FRESH_AFTER)
            .bind(user)
            .fetch_one(&mut *db)
            .await?;
    leave(db, user).await?;
    add(db, user, vault, hash.into_bytes().into(), fresh_again).await?;
    note(db, session, vault).await
}

/// Takes the vault in use out of use. Only once, so nothing moves the date later.
async fn leave(db: &mut SqliteConnection, user: Uuid) -> Result<(), ApiError> {
    sqlx::query("UPDATE vaults SET left_at = ? WHERE user_id = ? AND left_at IS NULL")
        .bind(now())
        .bind(user)
        .execute(db)
        .await?;
    Ok(())
}

/// The only place that writes down a value, and only for a vault that is new.
/// Whoever holds a session could otherwise give the owner's one of their own.
async fn add(
    db: &mut SqliteConnection,
    user: Uuid,
    vault: Uuid,
    hash: token::Hash,
    above_lately: bool,
) -> Result<(), ApiError> {
    let (all, lately): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COUNT(*) FILTER (WHERE left_at IS NULL OR left_at > ?)
         FROM vaults WHERE user_id = ?",
    )
    .bind(now() - KEPT_FOR)
    .bind(user)
    .fetch_one(&mut *db)
    .await?;
    if all >= MOST || (lately >= MOST_LATELY && !above_lately) {
        return Err(ApiError(ErrorCode::TooLarge));
    }
    sqlx::query("INSERT INTO vaults (user_id, vault, proof) VALUES (?, ?, ?)")
        .bind(user)
        .bind(vault)
        .bind(&hash[..])
        .execute(db)
        .await
        .map_err(conflict_if_taken)?;
    Ok(())
}

/// Makes a vault ready for a change of the lock, so that the browser can write
/// what opens the old records before the change. If that never comes, this one
/// counts as out of use from now on.
pub(super) async fn prepare(
    State(state): State<AppState>,
    session: ConfirmedSession,
    Input(input): Input<PrepareVault>,
) -> Result<StatusCode, ApiError> {
    let proof = fixed_bytes(input.proof.expose())?;
    let (user, vault) = (session.user, input.vault);
    let mac = state.auth.vault_proof(user, vault, &proof);
    let mut db = session.write(&state.db).await?;
    require_shown_in_use(&mut db, user, session.id).await?;
    add(
        &mut db,
        user,
        vault,
        mac.finalize().into_bytes().into(),
        false,
    )
    .await?;
    sqlx::query("UPDATE vaults SET left_at = ?, prepared_by = ? WHERE user_id = ? AND vault = ?")
        .bind(now())
        .bind(session.id)
        .bind(user)
        .bind(vault)
        .execute(&mut *db)
        .await?;
    note(&mut db, session.id, vault).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Puts a vault to use that this session made ready with [`prepare`]. Fails as a
/// conflict for any other, above all for one that was in use before. Nothing else
/// takes away the date of a vault.
pub(super) async fn change_to(
    db: &mut SqliteConnection,
    user: Uuid,
    session: Uuid,
    vault: Uuid,
) -> Result<(), ApiError> {
    leave(db, user).await?;
    let changed = sqlx::query(
        "UPDATE vaults SET left_at = NULL, prepared_by = NULL
         WHERE user_id = ? AND vault = ? AND prepared_by = ?",
    )
    .bind(user)
    .bind(vault)
    .bind(session)
    .execute(db)
    .await?
    .rows_affected();
    if changed == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::Conflict))
    }
}

async fn note(db: &mut SqliteConnection, session: Uuid, vault: Uuid) -> Result<(), ApiError> {
    sqlx::query("INSERT OR IGNORE INTO shown_vaults (session_id, vault) VALUES (?, ?)")
        .bind(session)
        .bind(vault)
        .execute(db)
        .await?;
    Ok(())
}

/// The same answer for a wrong value, for a vault without one and for a vault
/// that the account never had.
pub(super) async fn show(
    State(state): State<AppState>,
    session: CurrentSession,
    Input(input): Input<ShowVaultKey>,
) -> Result<StatusCode, ApiError> {
    let proof = fixed_bytes(input.proof.expose())?;
    let mut db = session.write(&state.db).await?;
    let sql = "SELECT proof FROM vaults WHERE user_id = ? AND vault = ? AND proof IS NOT NULL";
    let hash: Option<Vec<u8>> = sqlx::query_scalar(sql)
        .bind(session.user)
        .bind(input.vault)
        .fetch_optional(&mut *db)
        .await?;
    let mac = state.auth.vault_proof(session.user, input.vault, &proof);
    // Compares in constant time.
    if !hash.is_some_and(|hash| mac.verify_slice(&hash).is_ok()) {
        return Err(ApiError(ErrorCode::VaultUnproven));
    }
    note(&mut db, session.id, input.vault).await?;
    db.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// One vault of an account, as one session may treat it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Vault {
    pub id: Uuid,
    /// The session has shown that it holds the key.
    pub shown: bool,
    /// Out of use for so long that any session may delete what it locks, so that
    /// nobody is stuck with a full account. Never a reason to replace anything.
    pub released: bool,
}

/// Every vault the account has had. Read it in the transaction that makes the
/// change.
pub async fn of(
    db: &mut SqliteConnection,
    user: Uuid,
    session: Uuid,
) -> Result<Vec<Vault>, ApiError> {
    let rows: Vec<(Uuid, bool, bool)> = sqlx::query_as(
        "SELECT vault,
                EXISTS (SELECT 1 FROM shown_vaults AS s
                        WHERE s.session_id = ? AND s.vault = vaults.vault),
                COALESCE(left_at <= ?, 0)
         FROM vaults WHERE user_id = ?",
    )
    .bind(session)
    .bind(now() - KEPT_FOR)
    .bind(user)
    .fetch_all(db)
    .await?;
    let vault = |(id, shown, released)| Vault {
        id,
        shown,
        released,
    };
    Ok(rows.into_iter().map(vault).collect())
}

/// The vault in use, if this session has shown it.
pub async fn shown_in_use(
    db: &mut SqliteConnection,
    user: Uuid,
    session: Uuid,
) -> Result<Uuid, ApiError> {
    sqlx::query_scalar(
        "SELECT vaults.vault FROM vaults
         JOIN shown_vaults AS s ON s.session_id = ? AND s.vault = vaults.vault
         WHERE user_id = ? AND left_at IS NULL",
    )
    .bind(session)
    .bind(user)
    .fetch_optional(db)
    .await?
    .ok_or(ApiError(ErrorCode::VaultUnproven))
}

/// Somebody who is signed in and has shown that they can open the vault in use. A
/// password alone does not say that: after a reset it opens nothing, and whoever set
/// it may be somebody else. So every route takes this that tells something about a
/// person, or changes it, and stands neither below `/auth` nor among what everybody
/// may see. They must also have agreed to the terms.
///
/// A vault from before there were values can never be shown, so it stays shut. No
/// released version has made one.
#[derive(Debug, Clone, Copy)]
pub struct Unlocked(pub CurrentSession);

impl FromRequestParts<AppState> for Unlocked {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let session = CurrentSession::from_request_parts(parts, state).await?;
        let mut db = state.db.acquire().await?;
        shown_in_use(&mut db, session.user, session.id).await?;
        terms::require(&mut db, By::User(session.user)).await?;
        Ok(Self(session))
    }
}

impl Unlocked {
    pub fn user(&self) -> CurrentUser {
        CurrentUser { id: self.0.user }
    }
}

/// Fails if the vault in use has a value and this session has not shown it. Unlike
/// [`Unlocked`] this lets somebody with a vault from before there were values
/// change their lock.
pub(super) async fn require_shown_in_use(
    db: &mut SqliteConnection,
    user: Uuid,
    session: Uuid,
) -> Result<(), ApiError> {
    let unproven: bool = sqlx::query_scalar(
        "SELECT EXISTS (
           SELECT 1 FROM vaults
           WHERE user_id = ? AND left_at IS NULL AND proof IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM shown_vaults AS s
                             WHERE s.session_id = ? AND s.vault = vaults.vault))",
    )
    .bind(user)
    .bind(session)
    .fetch_one(db)
    .await?;
    if unproven {
        Err(ApiError(ErrorCode::VaultUnproven))
    } else {
        Ok(())
    }
}

impl Auth {
    /// Bound to the account and the vault, so that a row counts for nothing else.
    fn vault_proof(&self, user: Uuid, vault: Uuid, proof: &[u8; 32]) -> hmac::Hmac<sha2::Sha256> {
        let place = [*user.as_bytes(), *vault.as_bytes()].concat();
        token::keyed(&self.0.vault_proof_key, [&place, proof])
    }
}
