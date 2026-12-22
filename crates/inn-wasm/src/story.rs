//! Characters, lore, events and scenes. Values cross as in `engine`.

use inn_engine::{Card, Lorebook, story};
use inn_protocol::{Book, BuiltInKind, Kind, KindRef, Piece, PublicStory, Reader, text};
use serde::Serialize;
use uuid::Uuid;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// Fills in what an older record leaves out, and refuses a newer one.
#[wasm_bindgen(js_name = openPiece)]
pub fn open_piece(saved: &str) -> Answer {
    write(&read::<Piece>(saved)?)
}

#[wasm_bindgen(js_name = openBook)]
pub fn open_book(saved: &str) -> Answer {
    write(&read::<Book>(saved)?)
}

#[wasm_bindgen(js_name = openKind)]
pub fn open_kind(saved: &str) -> Answer {
    write(&read::<Kind>(saved)?)
}

/// How a built-in kind looks and what a new piece of it starts with.
#[wasm_bindgen(js_name = builtInKind)]
pub fn built_in_kind(kind: &str) -> Answer {
    write(&story::built_in_kind(read::<BuiltInKind>(kind)?))
}

/// `new_id` as in `copyStory`.
#[wasm_bindgen(js_name = newPiece)]
pub fn new_piece(kind: &str, kinds: &str, new_id: &js_sys::Function) -> Answer {
    let kind: KindRef = read(kind)?;
    let kinds: Vec<Kind> = read(kinds)?;
    with_ids(new_id, |next| story::new_piece(kind, &kinds, next))
}

/// From a character card that was read. `new_id` as in `copyStory`.
#[wasm_bindgen(js_name = characterFromCard)]
pub fn character_from_card(card: &str, split_headings: bool, new_id: &js_sys::Function) -> Answer {
    let card: Card = read(card)?;
    with_ids(new_id, |next| {
        story::character_from_card(&card, split_headings, next)
    })
}

/// From a lorebook of its own, which everyone in the scene may read.
#[wasm_bindgen(js_name = bookFromLorebook)]
pub fn book_from_lorebook(
    lorebook: &str,
    name: &str,
    split_headings: bool,
    new_id: &js_sys::Function,
) -> Answer {
    let lorebook: Lorebook = read(lorebook)?;
    with_ids(new_id, |next| {
        story::book_from_lorebook(&lorebook, name, Reader::Everyone, split_headings, next)
    })
}

/// `book` is null or a lorebook with its pieces. `include` are the ids of
/// sections for no AI that go along all the same.
#[wasm_bindgen(js_name = characterToCard)]
pub fn character_to_card(
    piece: &str,
    book: &str,
    include: &str,
    new_id: &js_sys::Function,
) -> Answer {
    let piece: Piece = read(piece)?;
    let book: Option<(Book, Vec<Piece>)> = read(book)?;
    let book = book.as_ref().map(|(book, pieces)| (book, &pieces[..]));
    let include: Vec<Uuid> = read(include)?;
    with_ids(new_id, |next| {
        story::character_to_card(&piece, book, &include, next)
    })
}

#[wasm_bindgen(js_name = bookToLorebook)]
pub fn book_to_lorebook(
    book: &str,
    pieces: &str,
    include: &str,
    new_id: &js_sys::Function,
) -> Answer {
    let book: Book = read(book)?;
    let pieces: Vec<Piece> = read(pieces)?;
    let include: Vec<Uuid> = read(include)?;
    with_ids(new_id, |next| {
        story::book_to_lorebook(&book, &pieces, &include, next)
    })
}

/// Whether a text holds no characters that nobody can see.
#[wasm_bindgen(js_name = showsEverything)]
pub fn shows_everything(value: &str) -> bool {
    text::shows_everything(value)
}

/// Whether a lorebook may be saved.
#[wasm_bindgen(js_name = checkBook)]
pub fn check_book(book: &str) -> Result<(), String> {
    read::<Book>(book)?.check().map_err(failed)
}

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
    with_ids(new_id, |next| {
        story::copy_story(&story, creator, &kinds, next)
    })
}

/// Fails if `new_id` ever gave something else than an id.
fn with_ids<T: Serialize>(
    new_id: &js_sys::Function,
    make: impl FnOnce(&mut dyn FnMut() -> Uuid) -> T,
) -> Answer {
    let mut missing = false;
    let made = make(&mut || {
        let id = new_id.call0(&JsValue::NULL).ok();
        let id = id.and_then(|id| Uuid::try_parse(&id.as_string()?).ok());
        missing |= id.is_none();
        id.unwrap_or_default()
    });
    if missing {
        return Err("\"bad_input\"".to_owned());
    }
    write(&made)
}
