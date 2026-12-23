//! Email: confirming an address, resetting a password, and the mail server.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{NewPassword, Private, WrappedKey};

/// Sends a link that confirms this address. An address other than the present
/// one takes its place once it is confirmed. Answers alike if the address
/// belongs to somebody else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetEmail {
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// The part of the link after `#`. It works only in the session that asked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConfirmEmail {
    #[ts(as = "String")]
    pub token: Private<String>,
}

/// What a link would confirm. The page shows it and asks first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EmailToConfirm {
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// Always answers alike, whether or not the address has an account. `not_found`
/// means that this server cannot send email at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RequestReset {
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// Turns resets with a link on or off for this account, whether it comes by email
/// or from an admin. While they are off, nobody can help someone who forgets the password and has no passkey.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AllowReset {
    pub allowed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckReset {
    #[ts(as = "String")]
    pub token: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResetInfo {
    /// Whether to ask for a code as well.
    pub code_needed: bool,
    /// Whose account it is, so that a password manager saves the right one.
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// Answered like a sign-in. A wrong code is `forbidden`, a dead link is
/// `not_found`.
///
/// The new password does not open the vault yet. A passkey, the old password or
/// the recovery code does. Then send a password change with a new copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FinishReset {
    #[ts(as = "String")]
    pub token: Private<String>,
    pub password: NewPassword,
    #[ts(as = "Option<String>")]
    pub code: Option<Private<String>>,
    pub trust_device: bool,
}

/// Begins a new vault when nothing opens the old one. Old records and their
/// keys stay, locked. Ends all other sessions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StartFresh {
    /// Required if the account has a password.
    pub password: Option<NewPassword>,
    /// One of the person's passkeys that opens the new vault.
    pub passkey: Option<Uuid>,
    /// As in a sign-up, for a vault that is new.
    pub keys: Vec<WrappedKey>,
    /// What later shows that a session holds the new vault's key: base64 of 32
    /// bytes. It can never be added or changed afterwards.
    #[ts(as = "String")]
    pub vault_proof: Private<String>,
}

/// Something that happened to the account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Notice {
    /// Rises with each notice.
    #[ts(type = "number")]
    pub id: i64,
    pub kind: NoticeKind,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub at: i64,
    /// After an emailed reset or a fresh start: until then nobody can delete the
    /// old stories without their key.
    #[ts(type = "number | null")]
    pub safe_until: Option<i64>,
    /// From which kind of browser, roughly, such as "Firefox on Windows". In words
    /// of the server, by what the browser said of itself.
    pub browser: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum NoticeKind {
    PasswordReset,
    /// With a link that an admin made.
    PasswordResetByAdmin,
    /// An admin made a link for a new password. Nobody may have used it yet.
    ResetLinkByAdmin,
    EmailChanged,
    StartedFresh,
    /// The vault key was changed.
    LockChanged,
    /// An admin turned off sign-in codes for this account.
    AuthenticatorRemovedByAdmin,
    /// Someone had the password or a reset link, and gave wrong codes at least
    /// five times.
    WrongCodes,
    /// An admin had switched the account off for a while.
    SwitchedOffByAdmin,
    PasskeyAdded,
    PasskeyRemoved,
    /// A new password was set by somebody who was signed in.
    PasswordChanged,
    /// Only passkeys sign in now.
    PasswordRemoved,
    /// Signing in with the password no longer takes a code.
    CodesOff,
    /// The codes come from another app now.
    CodesMoved,
    /// The password can be reset with a link sent by email.
    ResetsAllowed,
}

/// The user has read their notices up to and including this one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NoticesRead {
    #[ts(type = "number")]
    pub up_to: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MailSecurity {
    /// Encrypted from the start, usually port 465.
    Tls,
    /// Encrypted after the greeting, usually port 587. Never sends unencrypted.
    StartTls,
    /// For a mail server on the same machine. Not allowed with a password.
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MailSettings {
    pub host: String,
    pub port: u16,
    pub security: MailSecurity,
    #[ts(as = "Option<String>")]
    pub username: Option<Private<String>>,
    /// The address that messages come from.
    #[ts(as = "String")]
    pub sender: Private<String>,
}

/// The password is never shown again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MailSetup {
    /// None: this server sends no email.
    pub settings: Option<MailSettings>,
    pub has_password: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveMailSettings {
    pub settings: MailSettings,
    /// None keeps the saved one. That is refused if anything but the sender
    /// changes, so a saved password cannot be sent to another server.
    #[ts(as = "Option<String>")]
    pub password: Option<Private<String>>,
}

/// What came of a test message to the admin's own address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "result", rename_all = "snake_case")]
#[ts(export)]
pub enum MailTest {
    Sent,
    /// No connection, or not a safe one.
    Unreachable,
    SignInRefused,
    /// The mail server answered but would not take the message.
    Refused,
}
