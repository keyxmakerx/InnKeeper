use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Every failed API call answers with this body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ErrorBody {
    pub code: ErrorCode,
}

/// Fixed codes only. The browser turns them into words, so no message text
/// built from user input can travel through an error or into a log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ErrorCode {
    BadRequest,
    /// Not signed in, or the session has ended.
    Unauthorized,
    Forbidden,
    /// Signed in, but this change needs the person to confirm who they are.
    ConfirmNeeded,
    /// This session has not shown that it holds the vault's key. Show it and try
    /// again.
    VaultUnproven,
    /// They have not said yes to the terms as they are now, or not that they are of
    /// age.
    TermsNeeded,
    /// Also returned for things that exist but belong to somebody else.
    NotFound,
    /// The record changed since the browser last read it.
    Conflict,
    /// A shared story takes nothing under this key now. Fetch the story.
    StoryClosed,
    TooLarge,
    /// The user has used up their storage. Deleting still works.
    StorageFull,
    RateLimited,
    /// Today's tokens for global AI services are used up. A new day starts at
    /// midnight UTC.
    AllowanceSpent,
    Internal,
}
