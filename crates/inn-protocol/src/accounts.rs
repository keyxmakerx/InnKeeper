//! Accounts, sign-in, sessions and wrapped keys.
//!
//! Binary values travel as standard base64 with padding.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Agreement, ConfirmPasskey, Notice, Private};

/// What opens a wrapped copy of the vault key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum UnlockKind {
    Password,
    Passkey,
    Recovery,
}

/// One wrapped copy of a vault key. The server cannot open it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WrappedKey {
    /// Made in the browser. Names this way of unlocking. The copy is bound to
    /// it, so it must come back exactly as it was sent.
    pub id: Uuid,
    /// Which vault key is inside. A user who starts fresh after a reset has
    /// more than one.
    pub vault: Uuid,
    pub kind: UnlockKind,
    /// Base64, in the format of the `inn-vault` crate.
    #[ts(as = "String")]
    pub blob: Private<String>,
}

/// Asks how to turn a password into the half that signs in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasswordHintRequest {
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// Unknown emails get a made-up answer that stays the same each time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasswordHint {
    /// A fixed set of Argon2id settings. The browser refuses versions it does
    /// not know, so the server cannot ask for weak ones.
    pub kdf: u32,
    /// 16 bytes, base64.
    pub salt: String,
}

/// A new password, as far as the server learns about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewPassword {
    pub kdf: u32,
    /// 16 random bytes, base64.
    pub salt: String,
    /// The sign-in half: 32 bytes, base64. Never the unlocking half.
    #[ts(as = "String")]
    pub proof: Private<String>,
}

/// Asks whether an invite can still be used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InviteCheck {
    #[ts(as = "String")]
    pub invite: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SignUp {
    #[ts(as = "String")]
    pub invite: Private<String>,
    #[ts(as = "String")]
    pub email: Private<String>,
    pub agreement: Agreement,
    /// A password, a passkey or both.
    pub password: Option<NewPassword>,
    /// The answer to the question from `passkey/join/made`.
    pub passkey: Option<ConfirmPasskey>,
    /// One for the recovery code, one for the password if there is one, and one
    /// for the passkey if it can unlock. All hold the same vault key. Without a
    /// password the passkey must be able to unlock: send this only after the
    /// passkey has opened its copy.
    pub keys: Vec<WrappedKey>,
    /// What later shows that a session holds the new vault's key: base64 of 32
    /// bytes. It can never be added or changed afterwards.
    #[ts(as = "String")]
    pub vault_proof: Private<String>,
    /// Keep this device signed in for longer.
    pub trust_device: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasswordSignIn {
    #[ts(as = "String")]
    pub email: Private<String>,
    #[ts(as = "String")]
    pub proof: Private<String>,
    pub trust_device: bool,
}

/// The signed-in account, from `GET /api/auth/session`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Account {
    pub user: Uuid,
    #[ts(as = "String")]
    pub email: Private<String>,
    /// Without this the password cannot be reset by email.
    pub email_confirmed: bool,
    /// The user allows emailed resets.
    pub email_reset: bool,
    /// This server can send email. Without that no reset arrives.
    pub sends_email: bool,
    /// They have said yes to the terms as they are now. Until then the server gives
    /// them nothing of what they keep here.
    pub agreed: bool,
    /// The vault key that new records use.
    pub vault: Uuid,
    /// There is a password. Without one, a passkey confirms changes.
    pub password: bool,
    /// Signing in with the password also takes a code.
    pub authenticator: bool,
    /// Those of the last 30 days that this session has not read, oldest first.
    pub notices: Vec<Notice>,
    /// This session's own copy, if the browser has saved one.
    pub session_key: Option<SessionKey>,
}

/// Answers sign-up and every way of signing in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(export)]
pub enum SignInAnswer {
    SignedIn(SignedIn),
    /// The password was right. Send the ticket back with a code, within five
    /// minutes.
    CodeNeeded {
        #[ts(as = "String")]
        ticket: Private<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SecondFactor {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    /// Six digits from the authenticator app, or a backup code.
    #[ts(as = "String")]
    pub code: Private<String>,
}

/// What to put into the authenticator app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AuthenticatorStart {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    /// For typing in by hand.
    #[ts(as = "String")]
    pub secret: Private<String>,
    /// An `otpauth://` address, to show as a QR code.
    #[ts(as = "String")]
    pub address: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FinishAuthenticator {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    /// Proves that the app was set up.
    #[ts(as = "String")]
    pub code: Private<String>,
}

/// Shown once. Each code works once, for a lost authenticator. They do not
/// unlock content: that takes the recovery code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AuthenticatorTurnedOn {
    #[ts(as = "Vec<String>")]
    pub backup_codes: Vec<Private<String>>,
}

/// The account and its wrapped keys, those in use first. After an emailed reset
/// there can be several of one kind, because replaced ones stay for a while. Try
/// each. Compare `account.vault` with the vault this browser knew.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SignedIn {
    pub account: Account,
    pub keys: Vec<WrappedKey>,
}

/// Answers a confirmed password. Use these to unlock when the session is still
/// good but this browser's own copy is gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnlockKeys {
    pub keys: Vec<WrappedKey>,
}

/// The vault key wrapped by a key that only one browser holds, so that a reload
/// does not lock the vault. It ends with the session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionKey {
    pub vault: Uuid,
    /// Base64, in the format of the `inn-vault` crate.
    #[ts(as = "String")]
    pub blob: Private<String>,
}

/// None removes this session's copy, which locks the vault here on the next
/// page load.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveSessionKey {
    pub key: Option<SessionKey>,
}

/// Proves again who is asking. Needed within the 10 minutes before a change to
/// how the account is protected. Without it the answer is `confirm_needed`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConfirmPassword {
    #[ts(as = "String")]
    pub proof: Private<String>,
    /// Needed when the account uses an authenticator.
    #[ts(as = "Option<String>")]
    pub code: Option<Private<String>>,
}

/// Replaces the password and its wrapped key, and ends all other sessions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangePassword {
    pub password: NewPassword,
    pub key: WrappedKey,
}

/// Replaces the recovery code's wrapped key. The old code stops working.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangeRecovery {
    pub key: WrappedKey,
}

/// Moves the account to a new vault. What was written before stays, and the
/// browser seals it again. Ends all other sessions, and this one forgets its key.
///
/// `conflict`: the account uses another vault than `from` by now, or something
/// was written after `seq`, or `vault/prepare` did not make the new one ready in
/// this session. `vault_unproven`: show the key of `from` first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChangeVault {
    /// The vault that is in use now.
    pub from: Uuid,
    /// The highest `seq` of the records that the browser has seen.
    #[ts(type = "number")]
    pub seq: i64,
    /// Required if the account has a password.
    pub password: Option<NewPassword>,
    /// The recovery code's, and the password's if there is one.
    pub keys: Vec<WrappedKey>,
    /// Every other passkey is removed, because it could be a stranger's.
    pub passkeys: Vec<MovedPasskey>,
}

/// Shows that this session holds the key of one of the account's vaults. Send it
/// after unlocking, once for each vault that this browser can open. Only then may
/// the session replace or delete what that vault locks. Lasts until the session
/// ends. `vault_unproven`: the value is wrong, or this vault has none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ShowVaultKey {
    pub vault: Uuid,
    /// The same value as when the vault was made.
    #[ts(as = "String")]
    pub proof: Private<String>,
}

/// Makes a new vault ready for [`ChangeVault`], so that records for it can be
/// written before. After a lost answer, or to try again later, make another one.
///
/// `conflict`: the account has this vault already, also if it was only made ready.
/// `vault_unproven`: show the key of the vault in use first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PrepareVault {
    pub vault: Uuid,
    /// As `vault_proof` in a sign-up.
    #[ts(as = "String")]
    pub proof: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MovedPasskey {
    /// The passkey's own id, as browsers name it: base64url. Not the server's,
    /// which the page knows only from records that a stranger may have made.
    #[ts(as = "String")]
    pub credential: Private<String>,
    pub key: WrappedKey,
}

/// A place where the user is signed in. Times are seconds since 1970.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionInfo {
    pub id: Uuid,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number")]
    pub last_seen_at: i64,
    pub trusted: bool,
    /// The session that is asking.
    pub current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EndSession {
    pub id: Uuid,
}
