//! Setting up a new server in the browser, before it has an admin.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Agreement, Private};

/// Carries the token from [`SetupBegun`] with every later step.
pub const SETUP_HEADER: &str = "x-innkeeper-setup";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetupState {
    /// A server that is set up stays so.
    pub done: bool,
    /// Where the setup has to happen, if the settings say so.
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetupBegin {
    /// From the settings, or from the log if the settings name none.
    #[ts(as = "String")]
    pub code: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetupBegun {
    /// Works for an hour, only from the address that asked for it. A newer one
    /// replaces it.
    #[ts(as = "String")]
    pub token: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FirstAdmin {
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
