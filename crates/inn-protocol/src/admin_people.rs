//! Invites and the list of users, for the admin pages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Private;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MakeInvite {
    /// Tells open invites apart, such as "Sam". At most 60 characters, or
    /// empty. Only admins see it, and it goes when the invite does.
    #[ts(as = "String")]
    pub note: Private<String>,
}

/// The link is shown once. The server keeps only a hash of what is in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewInvite {
    #[ts(as = "String")]
    pub link: Private<String>,
}

/// An invite that nobody has used yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InviteInfo {
    pub id: Uuid,
    #[ts(as = "String")]
    pub note: Private<String>,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub expires_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CancelInvite {
    pub id: Uuid,
}

/// All that an admin sees of a user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UserInfo {
    pub id: Uuid,
    #[ts(as = "String")]
    pub email: Private<String>,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub created_at: i64,
}
