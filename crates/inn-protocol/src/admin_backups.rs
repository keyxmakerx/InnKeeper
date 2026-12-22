//! Copies of the database that the server keeps, for the admin pages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Private;

/// `GET /backups`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Backups {
    pub settings: BackupSettings,
    /// Without a restore code none can be made.
    pub has_code: bool,
    /// The newest first.
    pub copies: Vec<BackupCopy>,
    /// One is being made right now. Ask again in a moment.
    pub working: bool,
    /// Why the last try failed. None once a later one has worked.
    pub failed: Option<BackupFailure>,
}

/// `POST /backups/code` answers with a new code, to be shown once. It counts for
/// the copies made after `POST /backups/code/confirm` has sent it back. Earlier
/// copies keep the code they were made with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RestoreCode {
    #[ts(as = "String")]
    pub code: Private<String>,
}

/// `POST /backups/settings`. Refused as a conflict without a restore code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupSettings {
    /// Make one every night. Off until an admin turns it on. The first one is
    /// then made within minutes.
    pub nightly: bool,
    /// When, from 0 to 23, in UTC.
    pub hour: u8,
    /// After how many days a copy is deleted, from 1 to 365. Only a new nightly
    /// copy deletes old ones, so the last ones stay if no new one can be made.
    pub keep_days: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupCopy {
    /// The file's name. `GET /backups/{name}` downloads it.
    pub name: String,
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub made_at: i64,
    #[ts(type = "number")]
    pub bytes: u64,
}

/// `POST /backups/remove`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RemoveBackup {
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BackupFailure {
    /// Seconds since 1970.
    #[ts(type = "number")]
    pub at: i64,
    pub why: BackupTrouble,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum BackupTrouble {
    /// The disk is full.
    NoRoom,
    /// The folder for backups is missing, or the server may not write there.
    Folder,
    /// The database itself is damaged. Earlier copies may still be good.
    Damaged,
    Other,
}

/// `GET /setup/restore`: how far bringing back a backup has come.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(export)]
pub enum RestoreState {
    Nothing,
    /// The file is on its way. The next piece belongs at `received`.
    Receiving {
        #[ts(type = "number")]
        received: u64,
        #[ts(type = "number")]
        bytes: u64,
    },
    Checking,
    Failed {
        why: RestoreTrouble,
    },
    /// Everything in it is fine. `POST /setup/restore/use` brings it back.
    Ready {
        /// Seconds since 1970.
        #[ts(type = "number")]
        made_at: i64,
        /// Their email addresses.
        #[ts(as = "Vec<String>")]
        admins: Vec<Private<String>>,
        people: u32,
        /// How many of them have no password. A passkey works only at the address
        /// it was made for.
        passkey_only: u32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum RestoreTrouble {
    /// Not a backup, or not all of it.
    Damaged,
    /// Made by a later version of InnKeeper.
    Newer,
    NoRoom,
}

/// `POST /setup/restore/start`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StartRestore {
    /// The size of the whole file.
    #[ts(type = "number")]
    pub bytes: u64,
}
