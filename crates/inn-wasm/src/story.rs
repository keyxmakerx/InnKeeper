//! Characters, lore, events and scenes. Values cross as in `engine`.

use inn_engine::story;
use inn_protocol::{Kind, Piece, PublicStory};
use uuid::Uuid;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// Whether a character, a piece of lore or a persona may be saved.
#[wasm_bindgen(js_name = checkPiece)]
pub fn check_piece(piece: &str) -> Result<(), String> {
    read::<Piece>(piece)?.check().map_err(failed)
}

/// Whether a published item keeps to the rules. `pictures` is how many come
/// with it.
#[wasm_bindgen(js_name = checkStory)]
pub fn check_story(story: &str, explicit: bool, pictures: usize) -> Result<(), String> {
    read::<PublicStory>(story)?
        .check(explicit, pictures)
        .map_err(failed)
}

/// Only for an item that has passed `checkStory`. `new_id` gives a new random
/// id each time, as text.
#[wasm_bindgen(js_name = copyStory)]
pub fn copy_story(story: &str, creator: &str, kinds: &str, new_id: &js_sys::Function) -> Answer {
    let story: PublicStory = read(story)?;
    let kinds: Vec<Kind> = read(kinds)?;
    let mut missing = false;
    let mut next = || {
        let id = new_id.call0(&JsValue::NULL).ok();
        let id = id.and_then(|id| Uuid::try_parse(&id.as_string()?).ok());
        missing |= id.is_none();
        id.unwrap_or_default()
    };
    let copied = story::copy_story(&story, creator, &kinds, &mut next);
    if missing {
        return Err("\"bad_input\"".to_owned());
    }
    write(&copied)
}
