//! Signing up without an invite, and what an admin settles about it.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::Private;

/// For the sign-in page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinInfo {
    /// Anyone can ask for a link now. False too if the server cannot send email or
    /// has no place left.
    pub open: bool,
    /// Whoever joins that way may use the shared AI services.
    pub shared_ai: bool,
}

/// Sends a link to this address, which opens the sign-up. Always answers alike,
/// whether or not the address has an account. `not_found` means that nobody can
/// sign up now without an invite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AskForAccount {
    #[ts(as = "String")]
    pub email: Private<String>,
}

/// An invite that still works.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InviteFor {
    /// The only address it works for, if it was sent by email.
    #[ts(as = "Option<String>")]
    pub email: Option<Private<String>>,
}

/// What an admin settles about people without an invite, who are called visitors.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct JoinSettings {
    /// Refused as a conflict while the server cannot send email.
    pub open: bool,
    /// How many visitors there may be.
    pub places: u32,
    /// What each may store, in MB. Never more than the server allows everyone.
    pub storage_mb: u32,
    /// They may publish in the library.
    pub publish: bool,
    /// They may use the shared AI services, up to the two numbers a day.
    pub shared_ai: bool,
    pub tokens: u32,
    pub pictures: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Joining {
    pub settings: JoinSettings,
    /// Without that nobody can sign up without an invite.
    pub sends_email: bool,
    /// How many there are.
    pub visitors: u32,
}

/// Makes somebody a visitor or a full member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetVisitor {
    pub id: Uuid,
    pub visitor: bool,
}
