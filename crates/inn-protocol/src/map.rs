//! Stand-in until the map's thread hands over the stored type.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::Private;

/// "piece:" and an id, or "loose:" and a name in small letters.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum MapPlace {
    Piece(Uuid),
    Loose(Private<String>),
}

impl From<MapPlace> for String {
    fn from(place: MapPlace) -> Self {
        match place {
            MapPlace::Piece(id) => format!("piece:{id}"),
            MapPlace::Loose(name) => format!("loose:{}", name.expose()),
        }
    }
}

impl TryFrom<String> for MapPlace {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        if let Some(id) = text.strip_prefix("piece:") {
            return id.parse().map(Self::Piece).map_err(|_| "place");
        }
        let name = text.strip_prefix("loose:").ok_or("place")?;
        Ok(Self::Loose(name.to_owned().into()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MapPoint(pub u16, pub u16);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MapHome {
    pub who: Uuid,
    pub place: MapPlace,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct StoryMap {
    pub seed: u32,
    pub everyone: bool,
    pub homes: Vec<MapHome>,
}
