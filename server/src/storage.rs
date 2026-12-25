//! How much one user stores. Triggers in the migrations keep the count.

use inn_protocol::ErrorCode;
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::error::ApiError;

/// In bytes.
pub async fn used(db: &mut SqliteConnection, user: Uuid) -> Result<i64, ApiError> {
    Ok(
        sqlx::query_scalar("SELECT bytes FROM storage WHERE user_id = ?")
            .bind(user)
            .fetch_optional(db)
            .await?
            .unwrap_or(0),
    )
}

/// What a user may store, where `limit` holds for everyone.
pub async fn limit_of(db: &mut SqliteConnection, user: Uuid, limit: u64) -> Result<u64, ApiError> {
    let sql = "SELECT storage_mb FROM joining, users WHERE id = ? AND visitor";
    let theirs: Option<u32> = sqlx::query_scalar(sql)
        .bind(user)
        .fetch_optional(db)
        .await?;
    Ok(theirs.map_or(limit, |mb| limit.min(u64::from(mb) << 20)))
}

/// Refuses a change that ends above the limit, unless it freed space. `before`
/// is what [`used`] said when the change began.
pub async fn check_room(
    db: &mut SqliteConnection,
    user: Uuid,
    before: i64,
    limit: u64,
) -> Result<(), ApiError> {
    let after = used(db, user).await?;
    if after > before && after as u64 > limit_of(db, user, limit).await? {
        return Err(ApiError(ErrorCode::StorageFull));
    }
    Ok(())
}
