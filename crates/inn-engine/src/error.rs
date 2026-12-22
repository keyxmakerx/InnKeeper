use std::fmt;

use serde::Serialize;
use ts_rs::TS;

/// Why a file could not be imported. Never quotes the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum ImportError {
    /// The picture is not a PNG, or is cut short.
    BadPng,
    /// A valid picture with no character inside.
    NoCardInPng,
    /// Not readable as JSON, or the text inside the picture is damaged.
    BadJson,
    /// Valid JSON that is not a character card.
    NotACard,
    /// Valid JSON that is not a lorebook.
    NotALorebook,
    /// No line of the file is a chat message.
    NotAChat,
}

impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::BadPng => "not a complete PNG file",
            Self::NoCardInPng => "no character in this picture",
            Self::BadJson => "the file is damaged or not JSON",
            Self::NotACard => "not a character card",
            Self::NotALorebook => "not a lorebook",
            Self::NotAChat => "not a chat",
        })
    }
}

impl std::error::Error for ImportError {}
