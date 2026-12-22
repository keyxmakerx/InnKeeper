//! Passkeys: adding them, signing in and confirming with them.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;
use uuid::Uuid;

use crate::{Private, WrappedKey};

/// What to ask the browser for. Send the ticket back with its answer, within
/// five minutes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasskeyStart {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    /// For `navigator.credentials`, with binary values as base64url.
    #[ts(type = "{ publicKey: unknown }")]
    pub options: Private<Value>,
}

/// Makes a passkey for someone who has no account yet. Answered with
/// [`PasskeyStart`]. Send what the browser made to `passkey/join/made` as
/// [`AddPasskey`]. That asks for the same passkey once more, and the answer goes
/// into the sign-up. Each ticket on this way lasts half an hour, because the
/// recovery code has to be written down in between.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinWithPasskey {
    #[ts(as = "String")]
    pub invite: Private<String>,
    /// Named in the browser's list of passkeys.
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// In all three below, `credential` is the browser's answer as JSON **without**
/// `clientExtensionResults`. That part can hold the secret that unlocks the
/// vault, so an answer that has it is refused.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddPasskey {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    #[ts(type = "unknown")]
    pub credential: Private<Value>,
}

/// Answered like a sign-in with a password.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasskeySignIn {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    #[ts(type = "unknown")]
    pub credential: Private<Value>,
    pub trust_device: bool,
}

/// Counts as proof for the next 10 minutes, like confirming the password.
/// Admins also sign in with this.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConfirmPasskey {
    #[ts(as = "String")]
    pub ticket: Private<String>,
    #[ts(type = "unknown")]
    pub credential: Private<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasskeyAdded {
    pub id: Uuid,
}

/// Gives a passkey its copy of the vault key. Send this only after a sign-in
/// with the passkey has opened the copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetPasskeyKey {
    pub passkey: Uuid,
    pub key: WrappedKey,
}

/// The server knows no names for passkeys. Times are seconds since 1970.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasskeyInfo {
    pub id: Uuid,
    /// False: it signs in, but the password or recovery code must unlock.
    pub unlocks: bool,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number | null")]
    pub last_used_at: Option<i64>,
}

/// Refused as a conflict if it is the only way left to sign in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RemovePasskey {
    pub id: Uuid,
}
