//! Pictures made by other systems. InnKeeper has no picture model of its own.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Private, RelayErrorCode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PictureShape {
    Square,
    /// For a person.
    Tall,
    /// For a place.
    Wide,
}

/// What to make. Everything that goes out is text, never a picture of the user's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Picture {
    /// What it shows, as the user has seen and approved it. At most 24,000
    /// bytes. The code that builds the request adds its own words last, which
    /// `pictureWords` gives to show beside it.
    #[ts(as = "String")]
    pub description: Private<String>,
    /// What to leave out. At most 4,000 bytes.
    #[serde(default)]
    #[ts(as = "Option<String>", optional)]
    pub unwanted: Private<String>,
    pub shape: PictureShape,
    /// The same number gives a similar picture again, where the service has this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub seed: Option<u32>,
    /// Off unless the user switched it on. Only for a picture where everyone has a
    /// stated age of 18 or over. For a moment of a chat that is everyone on stage
    /// and the persona.
    #[serde(default)]
    #[ts(as = "Option<bool>", optional)]
    pub intimate: bool,
}

/// `POST /api/relay/picture`, for a model with
/// [`ModelPurpose::Pictures`](crate::ModelPurpose::Pictures).
///
/// The answer is a stream of frames. Each begins with one byte: 0 says only that
/// it is still being made. 1 is the last one and holds the file, after its length
/// as four bytes, the highest first. 2 is the last one and holds a
/// [`PictureFailed`] as JSON until the end.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureRequest {
    /// See [`ChatRequest::model`](crate::ChatRequest::model).
    pub model: Uuid,
    /// See [`ChatRequest::reader`](crate::ChatRequest::reader).
    pub reader: Uuid,
    pub picture: Picture,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureFailed {
    pub code: RelayErrorCode,
}

/// How a program at home makes its pictures. Online services decide this
/// themselves.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PictureSetup {
    /// The side of a square picture: 512, 768 or 1024. The others have about as
    /// many pixels. A model makes odd things at a size it was not trained for.
    pub side: u32,
    /// More take longer. 1 to 150. The program decides if this is empty.
    pub steps: Option<u32>,
    /// How closely it follows the description. 0 to 30.
    pub guidance: Option<f32>,
}

impl Default for PictureSetup {
    fn default() -> Self {
        Self {
            side: 1024,
            steps: None,
            guidance: None,
        }
    }
}
