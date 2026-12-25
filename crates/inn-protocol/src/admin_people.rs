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

/// A link for a new password, for somebody who forgot theirs. Shown once, works
/// once, for a day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewResetLink {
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
    /// Cannot sign in until an admin switches the account on again.
    pub off: bool,
    /// Came without an invite. See `JoinSettings` for what that means.
    pub visitor: bool,
    /// Signing in with the password also takes a code.
    pub authenticator: bool,
    /// An admin keeps them from sending private links and inviting to stories.
    pub stopped_sharing: bool,
    /// An admin keeps them from publishing in the library.
    pub stopped_publishing: bool,
    /// How many stories they have opened to others. With whom is not told.
    pub shared_stories: u32,
    /// What those take up, in bytes, rounded up to full 10 MB.
    #[ts(type = "number")]
    pub shared_bytes: i64,
}

/// Switching an account off ends its sessions and keeps all it holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SwitchUser {
    pub id: Uuid,
    pub off: bool,
}

/// One user, for removing the account with all it holds, or for taking away the
/// codes of someone who lost their authenticator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UserId {
    pub id: Uuid,
}

/// How much of the shared AI services people may use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Allowances {
    pub tokens: Allowance,
    pub pictures: Allowance,
}

/// How much of one thing people may use in a day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Allowance {
    /// For everyone without a number of their own, but not for visitors. None: no
    /// limit.
    pub everyone: Option<u32>,
    pub own: Vec<OwnAllowance>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OwnAllowance {
    pub user: Uuid,
    /// None: no limit.
    pub daily: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetAllowance {
    /// None: for everyone who has no number of their own.
    pub user: Option<Uuid>,
    /// None: no limit.
    pub daily: Option<u32>,
}
