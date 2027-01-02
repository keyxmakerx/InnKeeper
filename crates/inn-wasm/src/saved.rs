//! Roleplays and messages on their way to and from the encrypted store. Values
//! cross as JSON text, and `web/src/engine/saved.ts` gives them types.

use inn_protocol::{
    CloseMenus, Preset, SavedMessage, SavedRoleplay, StoryMap, StoryProblem, Tuning,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// Fills in what an older record leaves out, and refuses a newer one.
fn open<T: DeserializeOwned + Serialize>(saved: &str) -> Answer {
    write(&read::<T>(saved)?)
}

fn save<T: DeserializeOwned + Serialize>(
    value: &str,
    check: fn(&T) -> Result<(), StoryProblem>,
) -> Answer {
    let value: T = read(value)?;
    check(&value).map_err(failed)?;
    write(&value)
}

#[wasm_bindgen(js_name = openRoleplay)]
pub fn open_roleplay(saved: &str) -> Answer {
    open::<SavedRoleplay>(saved)
}

#[wasm_bindgen(js_name = saveRoleplay)]
pub fn save_roleplay(roleplay: &str) -> Answer {
    save(roleplay, SavedRoleplay::check)
}

#[wasm_bindgen(js_name = openMessage)]
pub fn open_message(saved: &str) -> Answer {
    open::<SavedMessage>(saved)
}

#[wasm_bindgen(js_name = saveMessage)]
pub fn save_message(message: &str) -> Answer {
    save(message, SavedMessage::check)
}

#[wasm_bindgen(js_name = openPreset)]
pub fn open_preset(saved: &str) -> Answer {
    open::<Preset>(saved)
}

#[wasm_bindgen(js_name = savePreset)]
pub fn save_preset(preset: &str) -> Answer {
    save(preset, Preset::check)
}

#[wasm_bindgen(js_name = openMap)]
pub fn open_map(saved: &str) -> Answer {
    open::<StoryMap>(saved)
}

#[wasm_bindgen(js_name = saveMap)]
pub fn save_map(map: &str) -> Answer {
    save(map, StoryMap::check)
}

/// The user's menus for close moments.
#[wasm_bindgen(js_name = openClose)]
pub fn open_close(saved: &str) -> Answer {
    open::<CloseMenus>(saved)
}

#[wasm_bindgen(js_name = saveClose)]
pub fn save_close(menus: &str) -> Answer {
    save(menus, CloseMenus::check)
}

/// Whether settings that are not in a roleplay or a preset may be saved.
#[wasm_bindgen(js_name = checkSettings)]
pub fn check_settings(settings: &str) -> Result<(), String> {
    read::<Tuning>(settings)?.check().map_err(failed)
}

/// Deletes what a message says and leaves its place in the tree.
#[wasm_bindgen(js_name = emptyMessage)]
pub fn empty_message(message: &str) -> Answer {
    let mut message: SavedMessage = read(message)?;
    message.empty();
    write(&message)
}
