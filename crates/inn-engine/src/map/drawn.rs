//! The ways that somebody drew, for what an AI is told of the places around the scene.

use super::*;

/// From a place to one that a way joins it with.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct DrawnWay {
    /// The piece of the place where one is.
    pub from: Uuid,
    pub to: WayEnd,
}

/// Who may be told of it is looked up for each voice, by [`crate::scene_for`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub enum WayEnd {
    Piece(Uuid),
    /// A place without a piece that the user thought of and named.
    #[ts(type = "string")]
    Named(Private<String>),
    /// One that an AI named. The name can give away what is written elsewhere.
    #[ts(type = "string")]
    Suggested(Private<String>),
}

private_debug!(DrawnWay, WayEnd);

/// The ways on these maps, once from each end. A place without a piece that only the
/// story named is left out, because not everybody has heard of it. In a story with
/// other `players` so are those that the user thought of, which the players never see.
/// Call [`maps_here`] first.
pub fn drawn_ways(maps: &[StoryMap], players: bool) -> Vec<DrawnWay> {
    let off: HashSet<&MapPlace> = maps.iter().flat_map(|map| &map.left_off).collect();
    let suggested: HashSet<&MapPlace> = maps.iter().flat_map(|map| &map.suggested).collect();
    let own: HashMap<&MapPlace, &str> = match players {
        true => HashMap::new(),
        false => thought_of(maps).into_iter().collect(),
    };
    let called: HashSet<&MapPlace> = maps
        .iter()
        .flat_map(|map| &map.called)
        .map(|one| &one.place)
        .collect();
    let end = |place: &MapPlace| match place {
        MapPlace::Piece(id) => Some(WayEnd::Piece(*id)),
        MapPlace::Loose(_) => {
            let name = Private::from((*own.get(place)?).to_owned());
            if suggested.contains(place) {
                return Some(WayEnd::Suggested(name));
            }
            // Without a name it is only "New place" on the map.
            called.contains(place).then_some(WayEnd::Named(name))
        }
    };
    let ways = maps.iter().flat_map(|map| &map.ways);
    let ways =
        ways.filter(|way| !way.gone && ![&way.from, &way.to].iter().any(|at| off.contains(at)));
    let ways = ways.flat_map(|way| [(&way.from, &way.to), (&way.to, &way.from)]);
    let ways = ways.filter_map(|(from, to)| match from {
        MapPlace::Piece(from) => Some(DrawnWay {
            from: *from,
            to: end(to)?,
        }),
        MapPlace::Loose(_) => None,
    });
    ways.collect()
}
