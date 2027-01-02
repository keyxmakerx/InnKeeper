//! The maps of a story. Values cross as JSON text, and `web/src/engine/map.ts`
//! gives them types.

use std::collections::{HashMap, HashSet};

use inn_engine::library::Prepared;
use inn_engine::map::{
    self, KnownPlace, MapBeside, MapPick, MapQuestion, MapSent, MapStep, MapTarget, NamedPlace,
    PLAN_LINES, STEP_LINES, WholeMaps, change, describe, draw, draw_to_change, map_name,
    map_secrets, maps_here, met, offer, plan_for, publish_maps, publish_with_scene, read_steps,
    show_maps, take_maps,
};
use inn_engine::story::Numbers;
use inn_protocol::{
    Kind, MapHome, MapPlace, MapSettings, Piece, PublicMaps, PublicStory, StoryMap, TogetherMaps,
    TogetherPlace, first_map,
};
use serde::Deserialize;
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};
use crate::story::with_ids;

#[wasm_bindgen(js_name = firstMap)]
pub fn first(story: &str) -> Answer {
    write(&first_map(read(story)?))
}

#[wasm_bindgen(js_name = storyMap)]
pub fn story_map(question: &str) -> Answer {
    write(&read::<MapQuestion>(question)?.view())
}

#[wasm_bindgen]
pub fn whereabouts(question: &str, sent: &str) -> Answer {
    let sent: MapSent = read(sent)?;
    write(&read::<MapQuestion>(question)?.whereabouts(&sent))
}

/// The ids in these maps that need a new one in a shared story.
#[wasm_bindgen(js_name = mapIds)]
pub fn map_ids(story: &str, maps: &str) -> Answer {
    write(&map::map_ids(read(story)?, &read::<Vec<StoryMap>>(maps)?))
}

/// `shared` is the id of the shared story.
#[wasm_bindgen(js_name = sharedMaps)]
pub fn shared_maps(question: &str, sent: &str, shared: &str) -> Answer {
    let sent: MapSent = read(sent)?;
    write(&read::<MapQuestion>(question)?.shared(&sent, read(shared)?))
}

#[wasm_bindgen(js_name = viewMap)]
pub fn view_map(map: &str) -> Answer {
    write(&map::view_map(read(map)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = viewMapSettings)]
pub fn view_map_settings(given: &str) -> Answer {
    write(&map::view_map_settings(read::<TogetherMaps>(given)?))
}

#[wasm_bindgen(js_name = viewWhereabouts)]
pub fn view_whereabouts(given: &str) -> Answer {
    write(&map::view_whereabouts(read(given)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = viewPlace)]
pub fn view_place(given: &str) -> Answer {
    write(&map::view_place(&read::<TogetherPlace>(given)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = mapsForPlayer)]
pub fn maps_for_player(question: &str) -> Answer {
    write(&read::<MapQuestion>(question)?.for_player())
}

#[wasm_bindgen(js_name = isSamePlace)]
pub fn is_same_place(question: &str, other: &str) -> Result<bool, String> {
    Ok(read::<MapQuestion>(question)?.is_same_place(read(other)?))
}

#[wasm_bindgen(js_name = isRoom)]
pub fn is_room(place: &str) -> bool {
    map::is_room(place)
}

/// For `ways` of a story. `players` is whether other people play along.
#[wasm_bindgen(js_name = drawnWays)]
pub fn drawn_ways(maps: &str, players: bool) -> Answer {
    write(&map::drawn_ways(&read::<Vec<_>>(maps)?, players))
}

/// `maps` and the homes of the people, as a pair, and gives back the same.
#[wasm_bindgen(js_name = mapsHere)]
pub fn maps(maps: &str, same: &str) -> Answer {
    let (mut maps, mut homes): (Vec<StoryMap>, Vec<MapHome>) = read(maps)?;
    maps_here(&mut maps, &mut homes, &read::<Vec<_>>(same)?);
    write(&(maps, homes))
}

/// `known` are the [`KnownPlace`]s and the ways between them, as a pair.
#[wasm_bindgen(js_name = drawMaps)]
pub fn draw_maps(story: &str, seed: u32, maps: &str, known: &str, changing: bool) -> Answer {
    let maps: Vec<StoryMap> = read(maps)?;
    let (places, ways): (Vec<KnownPlace>, Vec<[MapPlace; 2]>) = read(known)?;
    let draw = if changing { draw_to_change } else { draw };
    write(&draw(read(story)?, seed, &maps, &places, &ways))
}

/// Draws what the user sees by itself, so that the steps can only touch that.
#[wasm_bindgen(js_name = changeMaps)]
pub fn change_maps(
    story: &str,
    settings: &str,
    maps: &str,
    known: &str,
    map: &str,
    steps: &str,
) -> Answer {
    let (story, map): (Uuid, Uuid) = (read(story)?, read(map)?);
    let settings: MapSettings = read(settings)?;
    let maps: Vec<StoryMap> = read(maps)?;
    let (places, ways): (Vec<KnownPlace>, Vec<[MapPlace; 2]>) = read(known)?;
    let steps: Vec<MapStep> = read(steps)?;
    let seen = draw_to_change(story, settings.seed, &maps, &places, &ways);
    write(&change(story, &settings, &maps, &seen, map, &steps))
}

/// How an AI writes a change.
#[wasm_bindgen(js_name = mapLines)]
pub fn map_lines() -> String {
    STEP_LINES.to_owned()
}

/// How an AI writes what is there, for the app to lay out.
#[wasm_bindgen(js_name = planLines)]
pub fn plan_lines() -> String {
    PLAN_LINES.to_owned()
}

/// Which map such a plan is for. Null if the text is none.
#[wasm_bindgen(js_name = planFor)]
#[allow(clippy::too_many_arguments)]
pub fn plan_for_map(
    story: &str,
    seed: u32,
    maps: &str,
    known: &str,
    map: &str,
    names: &str,
    here: &str,
    text: &str,
) -> Answer {
    let maps: Vec<StoryMap> = read(maps)?;
    let (places, ways): (Vec<KnownPlace>, Vec<[MapPlace; 2]>) = read(known)?;
    let names: Vec<NamedPlace> = read(names)?;
    let here: Option<MapPlace> = read(here)?;
    let seen = draw_to_change(read(story)?, seed, &maps, &places, &ways);
    write(&plan_for(&seen, read(map)?, &names, here.as_ref(), text))
}

/// `names` are the [`NamedPlace`]s that the AI may hear of. No other place is told.
#[wasm_bindgen(js_name = tellMap)]
pub fn tell_map(story: &str, seed: u32, maps: &str, known: &str, map: &str, names: &str) -> Answer {
    let maps: Vec<StoryMap> = read(maps)?;
    let (places, ways): (Vec<KnownPlace>, Vec<[MapPlace; 2]>) = read(known)?;
    let names: Vec<NamedPlace> = read(names)?;
    let seen = draw_to_change(read(story)?, seed, &maps, &places, &ways);
    write(&describe(&seen, read(map)?, &names))
}

/// `at` is the map and the floor that the user looks at. `ids` are new, for what the
/// lines add.
#[wasm_bindgen(js_name = readMapSteps)]
#[allow(clippy::too_many_arguments)]
pub fn read_map_steps(
    story: &str,
    seed: u32,
    maps: &str,
    known: &str,
    at: &str,
    names: &str,
    hidden: &str,
    text: &str,
    ids: &str,
) -> Answer {
    let maps: Vec<StoryMap> = read(maps)?;
    let (places, ways): (Vec<KnownPlace>, Vec<[MapPlace; 2]>) = read(known)?;
    let (map, floor): (Uuid, Uuid) = read(at)?;
    let names: Vec<NamedPlace> = read(names)?;
    let ids: Vec<Uuid> = read(ids)?;
    let seen = draw_to_change(read(story)?, seed, &maps, &places, &ways);
    let mut hidden: Vec<MapPlace> = read(hidden)?;
    let known: HashSet<&MapPlace> = places.iter().map(|one| &one.place).collect();
    let stored = maps.iter().flat_map(|map| {
        let spots = map.spots.iter().map(|spot| &spot.place);
        let within = map.within.iter().map(|one| &one.place);
        spots.chain(within).chain(&map.left_off)
    });
    hidden.extend(stored.filter(|place| !known.contains(place)).cloned());
    write(&read_steps(&seen, map, &names, &hidden, floor, text, &ids))
}

/// A story's maps and everything that is on them.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Whole {
    story: Uuid,
    seed: u32,
    maps: Vec<StoryMap>,
    places: Vec<KnownPlace>,
    ways: Vec<[MapPlace; 2]>,
    pieces: Vec<Piece>,
}

impl Whole {
    pub(crate) fn all(&self) -> WholeMaps<'_> {
        WholeMaps {
            story: self.story,
            seed: self.seed,
            maps: &self.maps,
            places: &self.places,
            ways: &self.ways,
            pieces: &self.pieces,
        }
    }
}

/// What of a map can go into the library.
#[wasm_bindgen(js_name = offerMaps)]
pub fn offer_maps(whole: &str, map: &str) -> Answer {
    write(&offer(read::<Whole>(whole)?.all(), read(map)?))
}

/// The readable copy of the [`MapPick`], as `prepareItem` gives it, and the
/// [`MapBeside`] of it.
#[wasm_bindgen(js_name = prepareMaps)]
pub fn prepare_maps(whole: &str, pick: &str, kinds: &str, numbers: &str) -> Answer {
    let whole: Whole = read(whole)?;
    let pick: MapPick = read(pick)?;
    let kinds: Vec<Kind> = read(kinds)?;
    let mut numbers: Numbers = read(numbers)?;
    let made = publish_maps(whole.all(), &pick, &kinds, &mut numbers).map_err(failed)?;
    let prepared = Prepared {
        story: made.story,
        pictures: made.pictures,
        numbers,
        left_out: made.left_out,
        // Nobody picks any for a map, but the screen says which.
        ties_left_out: made.ties_left_out,
        tags_left_out: Vec::new(),
    };
    let beside: MapBeside = made.beside;
    write(&(prepared, beside))
}

/// `prepared` is what `prepareItem` gave for the scene that these maps belong to. The
/// same comes back with them, see [`publish_with_scene`].
#[wasm_bindgen(js_name = addMaps)]
pub fn add_maps(prepared: &str, whole: &str, pick: &str, kinds: &str) -> Answer {
    let mut prepared: Prepared = read(prepared)?;
    let whole: Whole = read(whole)?;
    let kinds: Vec<Kind> = read(kinds)?;
    publish_with_scene(whole.all(), &read(pick)?, &kinds, &mut prepared).map_err(failed)?;
    write(&prepared)
}

/// Null if it holds no maps that can be shown.
#[wasm_bindgen(js_name = showMaps)]
pub fn show(story: &str, with_spoilers: bool) -> Answer {
    write(&show_maps(&read::<PublicStory>(story)?, with_spoilers))
}

/// What of it is only for those who ask. Null if it holds no maps.
#[wasm_bindgen(js_name = mapSecrets)]
pub fn secrets(story: &str) -> Answer {
    write(&map_secrets(&read::<PublicStory>(story)?))
}

/// See [`map_name`].
#[wasm_bindgen(js_name = mapName)]
pub fn name(name: &str) -> String {
    map_name(name)
}

/// Places in the item whose names the story has too.
#[wasm_bindgen(js_name = metPlaces)]
pub fn met_places(maps: &str, loose: &str) -> Answer {
    write(&met(
        &read::<PublicMaps>(maps)?,
        &read::<Vec<MapPlace>>(loose)?,
    ))
}

/// See [`MapTarget`].
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Into {
    story: Uuid,
    maps: Vec<StoryMap>,
    begun: bool,
    loose: Vec<MapPlace>,
    same: Vec<MapPlace>,
    suggested: Vec<u16>,
}

/// Only for an item that has passed `checkStory`. `numbers` are those of the copy
/// that `copyStory` made of the same item.
#[wasm_bindgen(js_name = takeMaps)]
pub fn take(maps: &str, numbers: &str, into: &str, new_id: &js_sys::Function) -> Answer {
    let maps: PublicMaps = read(maps)?;
    let numbers: Numbers = read(numbers)?;
    let into: Into = read(into)?;
    let pieces: HashMap<u16, Uuid> = numbers.all().map(|(id, number)| (number, id)).collect();
    let target = MapTarget {
        story: into.story,
        maps: &into.maps,
        begun: into.begun,
        loose: &into.loose,
        same: &into.same,
        suggested: &into.suggested,
    };
    let mut refused = None;
    let taken = with_ids(new_id, |next| {
        let taken = take_maps(&maps, &pieces, target, next);
        taken.map_err(|problem| refused = Some(problem)).ok()
    })?;
    refused.map_or(Ok(taken), |problem| Err(failed(problem)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const STORY: &str = "\"00000000-0000-0000-0000-000000000001\"";

    #[test]
    fn a_step_crosses_as_agreed_and_errors_never_quote_the_input() {
        let known = r#"[[{"place":"loose:inn","been":true}],[]]"#;
        let step = r#"[{"place":{"place":"loose:mill","at":{"side":[{"place":"loose:inn"},"north_east"]},"floor":"00000000-0000-0000-0000-000000000000"}},
            {"move":{"item":{"place":"loose:inn"},"to":{"exactly":[5,6]}}},{"look":{"item":{"thing":"00000000-0000-0000-0000-000000000009"},"looks":{"size":50}}}]"#;
        let map = first(STORY).unwrap();
        let changed = change_maps(STORY, "{}", "[]", known, &map, step).unwrap();
        let changed: serde_json::Value = serde_json::from_str(&changed).unwrap();
        assert_eq!(
            changed["maps"][0]["spots"][0]["at"],
            serde_json::json!([5, 6])
        );
        assert_eq!(changed["refused"], serde_json::json!([[2, "unknown"]]));

        let bad = Err("\"bad_input\"".to_owned());
        assert_eq!(draw_maps(STORY, 1, "[]", "MARKER", false), bad);
        let step = r#"[{"MARKER":{}}]"#;
        assert_eq!(change_maps(STORY, "{}", "[]", known, &map, step), bad);
    }

    #[test]
    fn a_map_is_told_and_changed_in_words() {
        let known =
            r#"[[{"place":"loose:inn","been":true},{"place":"loose:cave","been":true}],[]]"#;
        let names = r#"[{"place":"loose:inn","name":"The Inn"}]"#;
        let map = first(STORY).unwrap();
        let told = tell_map(STORY, 0, "[]", known, &map, names).unwrap();
        assert!(told.contains("The Inn") && !told.contains("cave"));

        let at = format!("[{map},\"00000000-0000-0000-0000-000000000000\"]");
        let ids = r#"["00000000-0000-0000-0000-000000000009"]"#;
        let read = |text, names| read_map_steps(STORY, 0, "[]", known, &at, names, "[]", text, ids);
        let steps = read("add well beside the inn\nremove cave", names).unwrap();
        let steps: serde_json::Value = serde_json::from_str(&steps).unwrap();
        assert_eq!(steps["steps"][0]["thing"]["form"], "well");
        assert_eq!(
            steps["lines"][1]["problem"],
            serde_json::json!({"unknown": "cave"})
        );
        assert_eq!(read("", "MARKER"), Err("\"bad_input\"".to_owned()));
    }
}
