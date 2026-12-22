//! How much of an AI service was used: what it says itself, and what the server counts.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::RelayErrorCode;

/// Only what the service reports, so any part can be missing.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServiceUsage {
    /// What it calls the plan of this account. Comes from outside: show it as text.
    pub plan: Option<String>,
    /// Whether the plan runs. `false` also covers one that is used up.
    pub active: bool,
    /// The narrowest time first.
    pub limits: Vec<UsageLimit>,
    /// Dollars that are left for this key.
    pub dollars_left: Option<f64>,
    pub dollars_spent: Option<DollarsSpent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsageLimit {
    pub of: LimitOf,
    pub every: LimitEvery,
    /// From 0 to 1, and above 1 if more was used than the plan has. Nothing if the
    /// service does not know, which is not the same as 0.
    pub used: Option<f64>,
    pub starts_again: Option<Moment>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LimitOf {
    /// Everything counts together.
    All,
    /// What the models read.
    Reading,
    Pictures,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LimitEvery {
    Day,
    Week,
    Month,
}

/// As the service writes it. A browser's `Date` reads both.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum Moment {
    /// Since 1970.
    Milliseconds(f64),
    Written(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DollarsSpent {
    pub day: f64,
    pub week: f64,
    pub month: f64,
}

/// Answers `POST /admin/api/services/usage`: the meter of the account that the admin
/// pays for. It says nothing about any person here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ServiceMeter {
    Said {
        usage: ServiceUsage,
    },
    /// This kind of service does not say.
    Silent,
    Failed {
        code: RelayErrorCode,
    },
}

/// Answers `GET /api/relay/usage`: what the user themselves used today of the
/// global services, for each daily limit they have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OwnUse {
    /// Nothing is counted without a limit.
    pub tokens: Option<DailyUse>,
    pub pictures: Option<DailyUse>,
}

/// It starts again at midnight UTC.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DailyUse {
    pub used: u32,
    pub daily: u32,
}
