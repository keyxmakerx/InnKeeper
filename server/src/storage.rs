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

/// Refuses a change that ends above the limit, unless it freed space. `before`
/// is what [`used`] said when the change began.
pub async fn check_room(
    db: &mut SqliteConnection,
    user: Uuid,
    before: i64,
    limit: u64,
) -> Result<(), ApiError> {
    let after = used(db, user).await?;
    if after > before && after as u64 > limit {
        return Err(ApiError(ErrorCode::StorageFull));
    }
    Ok(())
}
