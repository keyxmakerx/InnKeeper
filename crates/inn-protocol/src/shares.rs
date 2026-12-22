//! Sharing with one person: an encrypted copy behind a link that works once.
//! Section 13 of `docs/architecture.md` says how.
//!
//! The copy itself travels as raw bytes, and the server never sees the secret
//! in the link, except in a report. Days are seconds since 1970, rounded down to
//! the day, and count to their end.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Private;

/// The first byte of every copy, which is the format.
pub const SHARE_FORMAT: u8 = 0x31;
/// How many bytes the format adds to the padded content.
pub const SHARE_OVERHEAD: usize = 61;
/// The largest copy. A receiver keeps the exact bytes for a report, and this way
/// they still fit in one encrypted picture.
pub const MAX_SHARE: usize = SHARE_OVERHEAD + (15 << 20);

/// A share as its sender sees it. It leaves the list after its last day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShareInfo {
    /// For stopping it. The link does not contain it.
    pub id: Uuid,
    /// The last day on which the link opens.
    #[ts(type = "number")]
    pub last_day: i64,
    /// Someone has fetched the copy, so it can no longer be stopped.
    pub opened: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StopShare {
    pub id: Uuid,
}

/// Fetches a copy, or says that it has arrived.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OpenShare {
    /// Base64 of 32 bytes, made from the secret in the link. Cannot open the
    /// copy.
    #[ts(as = "String")]
    pub find: Private<String>,
    /// Base64 of 32 random bytes from the receiver's browser. The first one to
    /// arrive is the only one that can fetch the copy again.
    #[ts(as = "String")]
    pub token: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShareDone {
    /// The last day on which the copy can be reported.
    #[ts(type = "number")]
    pub last_day: i64,
}

/// A share that its receiver reported, for the admin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportedShare {
    pub id: Uuid,
    /// Who made it. Null if they have deleted their account since.
    pub account: Option<Uuid>,
    /// The admin has stopped this account from sharing.
    pub stopped: bool,
    /// The day of the report.
    #[ts(type = "number")]
    pub day: i64,
    /// In bytes, encrypted.
    pub size: u32,
}
