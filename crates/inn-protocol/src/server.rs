use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Answer of `GET /api/health`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Health {
    pub version: String,
}
