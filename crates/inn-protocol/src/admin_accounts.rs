//! Signing in to `/admin`. Admin accounts are separate from user accounts and
//! have nothing to unlock, so the password is stretched on the server.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Agreement, Private};

/// The one-time code from the server's first start, or from
/// `innkeeper admin-code`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminSetupCode {
    #[ts(as = "String")]
    pub code: Private<String>,
}

/// What to put into the authenticator app before finishing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminSetupStart {
    /// For typing in by hand.
    #[ts(as = "String")]
    pub secret: Private<String>,
    /// An `otpauth://` address, to show as a QR code.
    #[ts(as = "String")]
    pub address: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminSetup {
    #[ts(as = "String")]
    pub code: Private<String>,
    #[ts(as = "String")]
    pub email: Private<String>,
    /// 14 characters or more.
    #[ts(as = "String")]
    pub password: Private<String>,
    /// Six digits from the authenticator app, which prove it was set up.
    #[ts(as = "String")]
    pub totp: Private<String>,
    pub agreement: Agreement,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminSignIn {
    #[ts(as = "String")]
    pub email: Private<String>,
    #[ts(as = "String")]
    pub password: Private<String>,
    #[ts(as = "String")]
    pub totp: Private<String>,
}

/// Needed within the 10 minutes before a risky change. Without it the answer
/// is `confirm_needed`. Each authenticator code works once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminConfirm {
    #[ts(as = "String")]
    pub password: Private<String>,
    #[ts(as = "String")]
    pub totp: Private<String>,
}

/// Something an admin should know about that they may not have done themselves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminNotice {
    /// Rises with each notice.
    #[ts(type = "number")]
    pub id: i64,
    pub kind: AdminNoticeKind,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AdminNoticeKind {
    /// Somebody with access to the machine made a link for adding an admin.
    SetupLinkMade,
    /// Another admin account was created.
    AdminAdded,
    /// Someone gave this admin's password and wrong codes, at least five times.
    WrongCodes,
    /// Another admin account was removed.
    AdminRemoved,
    /// This admin's account has a new passkey.
    PasskeyAdded,
    /// Another admin opened a private share that somebody reported.
    ReportedShareOpened,
    /// Another admin opened messages of a shared story that somebody reported.
    ReportedMessagesOpened,
    /// Another admin closed a report, whatever it was about.
    ReportClosed,
    /// Another admin changed the level or themes of an item in the library.
    ItemCorrected,
    /// Another admin changed what the library accepts.
    HighestLevelChanged,
    /// Another admin took something out of the library.
    ItemTakenDown,
    /// Another admin keeps someone from sharing or publishing.
    UserStopped,
    UserAllowedAgain,
    /// Another admin made someone a link for a new password.
    ResetLinkMade,
    /// Another admin downloaded a backup.
    BackupDownloaded,
    /// Another admin made a new restore code. Later backups open only with it.
    RestoreCodeChanged,
    /// Another admin deleted a backup.
    BackupDeleted,
    /// Another admin switched the nightly backups off.
    NightlyBackupsOff,
}

/// An admin, as other admins see them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminInfo {
    pub id: Uuid,
    #[ts(as = "String")]
    pub email: Private<String>,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub created_at: i64,
    /// The admin who is asking.
    pub you: bool,
}

/// Removes another admin. Refused as a conflict for one's own account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RemoveAdmin {
    pub id: Uuid,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangeAdminPassword {
    /// 14 characters or more.
    #[ts(as = "String")]
    pub password: Private<String>,
}

/// The admin has read their notices up to and including this one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminNoticesRead {
    #[ts(type = "number")]
    pub up_to: i64,
}

/// The signed-in admin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminAccount {
    #[ts(as = "String")]
    pub email: Private<String>,
    /// They have said yes to the terms as they are now. Until then nothing but
    /// signing in works.
    pub agreed: bool,
    /// Unread ones, oldest first.
    pub notices: Vec<AdminNotice>,
}

/// Times are seconds since 1970.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AdminPasskeyInfo {
    pub id: Uuid,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number | null")]
    pub last_used_at: Option<i64>,
}
