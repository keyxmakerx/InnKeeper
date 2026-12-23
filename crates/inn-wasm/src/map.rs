//! The maps of a story. Values cross as JSON text, and `web/src/engine/map.ts`
//! gives them types.

use inn_engine::map::{
    KnownPlace, MapQuestion, MapSent, MapStep, change, draw, draw_to_change, maps_here,
};
use inn_protocol::{MapHome, MapPlace, MapSettings, StoryMap, first_map};
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, read, write};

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

#[wasm_bindgen(js_name = isSamePlace)]
pub fn is_same_place(question: &str, other: &str) -> Result<bool, String> {
    Ok(read::<MapQuestion>(question)?.is_same_place(read(other)?))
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
}
