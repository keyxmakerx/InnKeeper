//! The public library. Values cross as in `engine`.

use inn_engine::library::{ToPublish, prepare};
use inn_protocol::{Book, Kind, Piece, Publish, SavedRoleplay, Scene, pen_name_key, tidy_label};
use serde::Deserialize;
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// What to publish, beside the lorebooks, or only those.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
enum Picked {
    Character(Box<Piece>),
    Lorebook,
    Scene(Box<Scene>, Vec<Piece>),
    Story(Box<SavedRoleplay>, Vec<Piece>),
}

/// `books` are the lorebooks that the user ticked, with their pieces, and
/// `characters` are all of the user's. `ties` are the ids of ties to somebody who is not
/// in the item that go along all the same. `numbers` come from the last revision.
#[wasm_bindgen(js_name = prepareItem)]
pub fn prepare_item(
    what: &str,
    books: &str,
    kinds: &str,
    characters: &str,
    ties: &str,
    numbers: &str,
) -> Answer {
    let what: Picked = read(what)?;
    let books: Vec<(Book, Vec<Piece>)> = read(books)?;
    let books: Vec<_> = books.iter().map(|(book, all)| (book, &all[..])).collect();
    let kinds: Vec<Kind> = read(kinds)?;
    let characters: Vec<Piece> = read(characters)?;
    let characters: Vec<&Piece> = characters.iter().collect();
    let what = match &what {
        Picked::Character(piece) => ToPublish::Character(piece),
        Picked::Lorebook => ToPublish::Lorebook,
        Picked::Scene(scene, cast) => ToPublish::Scene(scene, cast),
        Picked::Story(story, cast) => ToPublish::Story(story, cast),
    };
    let ties: Vec<Uuid> = read(ties)?;
    write(&prepare(what, &books, &kinds, &characters, &ties, read(numbers)?).map_err(failed)?)
}

/// Throws the reason why the server would refuse it.
#[wasm_bindgen(js_name = checkPublish)]
pub fn check_publish(item: &str) -> Result<(), String> {
    read::<Publish>(item)?.look().map_err(failed)?;
    Ok(())
}

/// Whether the library takes a pen name. It may still be in use.
#[wasm_bindgen(js_name = penNameFits)]
pub fn pen_name_fits(name: &str) -> bool {
    pen_name_key(name).is_some()
}

/// How the library spells a tag or theme, or undefined if it cannot.
#[wasm_bindgen(js_name = tidyLabel)]
pub fn tidy(text: &str) -> Option<String> {
    tidy_label(text)
}
