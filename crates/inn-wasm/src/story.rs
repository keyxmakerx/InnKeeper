//! Characters, lore, events and scenes. Values cross as in `engine`.

use inn_engine::{Card, Lorebook, story};
use inn_protocol::{
    Book, BuiltInKind, Kind, KindRef, Piece, PlayerLimit, PublicStory, Reader, STORY_LIMITS,
    SavedMessage, SavedRoleplay, Scene, Section, Share, text,
};
use serde::{Deserialize, Serialize};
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

/// A scene with only an id and a name is a new one.
#[wasm_bindgen(js_name = openScene)]
pub fn open_scene(saved: &str) -> Answer {
    write(&read::<Scene>(saved)?)
}

#[wasm_bindgen(js_name = openKind)]
pub fn open_kind(saved: &str) -> Answer {
    write(&read::<Kind>(saved)?)
}

#[wasm_bindgen(js_name = openKeptShare)]
pub fn open_kept_share(saved: &str) -> Answer {
    write(&read::<inn_protocol::KeptShare>(saved)?)
}

#[wasm_bindgen(js_name = checkKind)]
pub fn check_kind(kind: &str) -> Result<(), String> {
    read::<Kind>(kind)?.check().map_err(failed)
}

/// How a built-in kind looks and what a new piece of it starts with.
#[wasm_bindgen(js_name = builtInKind)]
pub fn built_in_kind(kind: &str) -> Answer {
    write(&story::built_in_kind(read::<BuiltInKind>(kind)?))
}

/// Where somebody lives, or null. `homes` are those on the map of the story, if it is
/// asked for one, and `pieces` what it holds.
#[wasm_bindgen(js_name = homeOf)]
pub fn home_of(piece: &str, homes: &str, pieces: &str) -> Answer {
    let pieces: Vec<Piece> = read(pieces)?;
    let pieces: Vec<&Piece> = pieces.iter().collect();
    write(&story::home_of(
        &read(piece)?,
        &read::<Vec<_>>(homes)?,
        &pieces,
    ))
}

/// The moods that the AI is told how to show.
#[wasm_bindgen(js_name = moodList)]
pub fn mood_list() -> Answer {
    write(&inn_engine::MOODS)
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
/// sections for no AI, and of ties to somebody who is not in the file, that go along all
/// the same.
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

/// Whether a scene may be saved.
#[wasm_bindgen(js_name = checkScene)]
pub fn check_scene(scene: &str) -> Result<(), String> {
    read::<Scene>(scene)?.check().map_err(failed)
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

/// What to share, beside the choices: a character, a scene or a whole story, or
/// only `books`.
#[derive(Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
enum ToShare {
    Character(Box<Piece>),
    Lorebook,
    Scene(Box<Scene>, Vec<Piece>),
    Story {
        story: Box<SavedRoleplay>,
        cast: Vec<Piece>,
        personas: Vec<Piece>,
        messages: Vec<SavedMessage>,
        /// With what the user picked. Only if they ticked it.
        #[serde(default)]
        maps: Option<Box<(crate::map::Whole, inn_engine::map::MapPick)>>,
    },
}

/// `books` are the lorebooks that the user ticked, with their pieces, and
/// `characters` are all of the user's. `ties` as in `prepareItem`.
#[wasm_bindgen(js_name = makeShare)]
pub fn make_share(
    what: &str,
    books: &str,
    kinds: &str,
    characters: &str,
    ties: &str,
    choice: &str,
) -> Answer {
    let what: ToShare = read(what)?;
    let books: Vec<(Book, Vec<Piece>)> = read(books)?;
    let books: Vec<_> = books.iter().map(|(book, all)| (book, &all[..])).collect();
    let kinds: Vec<Kind> = read(kinds)?;
    let characters: Vec<Piece> = read(characters)?;
    let characters: Vec<&Piece> = characters.iter().collect();
    let ties: Vec<Uuid> = read(ties)?;
    let choice: story::ShareChoice = read(choice)?;
    let item = |subject| {
        let selection = story::Selection {
            subject,
            books: &books,
            kinds: &kinds,
            characters: &characters,
            ties: &ties,
        };
        story::share_item(selection, choice.explicit)
    };
    let shared = match &what {
        ToShare::Character(piece) => item(story::Subject::Character(piece)),
        ToShare::Lorebook => item(story::Subject::Lorebook),
        ToShare::Scene(scene, cast) => item(story::Subject::Scene(scene, cast)),
        ToShare::Story {
            story: roleplay,
            cast,
            personas,
            messages,
            maps,
        } => {
            let whole = story::WholeStory {
                story: roleplay,
                cast,
                personas,
                books: &books,
                kinds: &kinds,
                characters: &characters,
                ties: &ties,
                messages,
                maps: maps.as_deref().map(|(whole, pick)| (whole.all(), pick)),
            };
            story::share_story(whole, choice)
        }
    };
    write(&shared.map_err(failed)?)
}

/// What the sender states about a share, or why it may not be made or opened.
#[wasm_bindgen(js_name = checkShare)]
pub fn check_share(share: &str) -> Answer {
    write(&read::<Share>(share)?.check().map_err(failed)?)
}

/// Only for a share that has passed `checkShare`. `now` is in milliseconds since
/// 1970, and `new_id` as in `copyStory`.
#[wasm_bindgen(js_name = copyShare)]
pub fn copy_share(
    share: &str,
    persona: &str,
    kinds: &str,
    now: f64,
    seed: u32,
    new_id: &js_sys::Function,
) -> Answer {
    let share: Share = read(share)?;
    let persona: Piece = read(persona)?;
    let kinds: Vec<Kind> = read(kinds)?;
    let receiver = story::Receiver {
        persona: &persona,
        kinds: &kinds,
        #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        now: now as u64,
        seed,
    };
    with_ids(new_id, |next| story::copy_share(&share, receiver, next))
}

/// Fails if `new_id` ever gave something else than an id.
pub(crate) fn with_ids<T: Serialize>(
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

/// The sections with a new text in one of them. `edit` is a `SectionEdit`.
/// Check what holds the sections before it is saved.
#[wasm_bindgen(js_name = editSection)]
pub fn edit_section(sections: &str, edit: &str) -> Answer {
    let mut sections: Vec<Section> = read(sections)?;
    story::edit_section(&mut sections, &read(edit)?).map_err(failed)?;
    write(&sections)
}

/// `about` is an `AboutSection`.
#[wasm_bindgen(js_name = askForWording)]
pub fn ask_for_wording(about: &str, section: &str, wish: &str) -> Answer {
    let about: story::AboutSection = read(about)?;
    let request = story::ask_for_wording(&about, read(section)?, wish);
    write(&request.map_err(failed)?)
}

/// The new text, or undefined if the answer holds none.
#[wasm_bindgen(js_name = readWording)]
pub fn read_wording(answer: &str, title: &str) -> Option<String> {
    story::read_wording(answer, title)
}

/// The numbers that the check of a record uses, for the fields on a page.
#[wasm_bindgen(js_name = storyLimits)]
pub fn story_limits() -> Answer {
    write(&STORY_LIMITS)
}

/// What to send to have hints written for a secret wish. The only request that ever
/// holds the wish. `limits` are `PlayerLimit`s.
#[wasm_bindgen(js_name = askForHints)]
pub fn ask_for_hints(wish: &str, limits: &str) -> Answer {
    write(&story::ask_for_hints(
        wish,
        &read::<Vec<PlayerLimit>>(limits)?,
    ))
}

/// The hints from faint to plain, or null if the answer holds too few.
#[wasm_bindgen(js_name = readHints)]
pub fn read_hints(answer: &str) -> Answer {
    write(&story::read_hints(answer))
}
