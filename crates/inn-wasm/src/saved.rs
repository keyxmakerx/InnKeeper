//! Roleplays and messages on their way to and from the encrypted store. Values
//! cross as JSON text, and `web/src/engine/saved.ts` gives them types.

use inn_protocol::{SavedMessage, SavedRoleplay, StoryProblem};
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

/// Deletes what a message says and leaves its place in the tree.
#[wasm_bindgen(js_name = emptyMessage)]
pub fn empty_message(message: &str) -> Answer {
    let mut message: SavedMessage = read(message)?;
    message.empty();
    write(&message)
}
