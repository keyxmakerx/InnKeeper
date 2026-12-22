//! Several people in one story. Values cross as in `engine`.

use inn_engine::{Roleplay, story};
use inn_protocol::{
    LedgerChange, Piece, PlayerMessage, PlayerPersona, Present, Private, SavedMessage,
    SavedRoleplay, TogetherCast, TogetherMessage, TogetherNotes, TogetherStory,
};
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};

/// What everybody reads in this content of a message, also the server when somebody
/// reports it. Nothing at all of a message may be shown if this gives nothing.
#[wasm_bindgen(js_name = readMessage)]
pub fn read_message(content: &[u8]) -> Option<String> {
    write(&inn_protocol::read_message(content)?).ok()
}

#[wasm_bindgen(js_name = yetToWrite)]
pub fn yet_to_write(scene: &str) -> Answer {
    write(&read::<Roleplay>(scene)?.yet_to_write())
}

#[wasm_bindgen(js_name = metIn)]
pub fn met_in(roleplay: &str, messages: &str, behind: &str) -> Answer {
    let messages: Vec<SavedMessage> = read(messages)?;
    let roleplay: SavedRoleplay = read(roleplay)?;
    write(&story::met_in(&roleplay, &messages, &read(behind)?))
}

#[wasm_bindgen(js_name = sharedStory)]
pub fn shared_story(
    roleplay: &str,
    messages: &str,
    opened: &str,
    behind: &str,
    ids: &str,
) -> Answer {
    let shared: TogetherStory = story::shared_story(
        &read::<SavedRoleplay>(roleplay)?,
        &read::<Vec<SavedMessage>>(messages)?,
        &read(opened)?,
        &read(behind)?,
        &read(ids)?,
    )
    .map_err(failed)?;
    shared.check().map_err(failed)?;
    write(&shared)
}

#[wasm_bindgen(js_name = castOf)]
pub fn cast_of(piece: &str, roleplay: &str, explicit: bool, ids: &str) -> Answer {
    let roleplay: SavedRoleplay = read(roleplay)?;
    let shared: TogetherCast =
        story::cast_of(&read::<Piece>(piece)?, &roleplay, &read(ids)?).map_err(failed)?;
    shared.check(explicit).map_err(failed)?;
    write(&shared)
}

#[wasm_bindgen(js_name = sharedMessages)]
pub fn shared_messages(
    roleplay: &str,
    messages: &str,
    behind: &str,
    by_hand: &str,
    ids: &str,
) -> Answer {
    let shared = story::shared_messages(
        &read::<SavedRoleplay>(roleplay)?,
        &read::<Vec<SavedMessage>>(messages)?,
        &read(behind)?,
        &read::<Vec<Uuid>>(by_hand)?,
        &read(ids)?,
    )
    .map_err(failed)?;
    for one in &shared {
        if let Some(message) = &one.message {
            message.check().map_err(failed)?;
        }
        one.notes.check().map_err(failed)?;
    }
    write(&shared)
}

/// `picture` is null or an id.
#[wasm_bindgen(js_name = personaToSend)]
pub fn persona_to_send(piece: &str, picture: &str, explicit: bool) -> Answer {
    let persona = story::persona_to_send(&read::<Piece>(piece)?, read(picture)?);
    persona.check(explicit).map_err(failed)?;
    write(&persona)
}

#[wasm_bindgen(js_name = takePersona)]
pub fn take_persona(given: &str, id: &str, explicit: bool) -> Answer {
    let given: PlayerPersona = read(given)?;
    write(&story::take_persona(&given, read(id)?, explicit).map_err(failed)?)
}

/// Refuses what the host would refuse.
#[wasm_bindgen(js_name = checkPlayerMessage)]
pub fn check_player_message(message: &str) -> Result<(), String> {
    read::<PlayerMessage>(message)?.check().map_err(failed)
}

#[wasm_bindgen(js_name = takeMessage)]
pub fn take_message(
    given: &str,
    persona: &str,
    name: String,
    arrived: &str,
    present: &str,
) -> Answer {
    let given: PlayerMessage = read(given)?;
    let name: Private<String> = name.into();
    let present: Present = read(present)?;
    let message = story::take_message(&given, read(persona)?, &name, read(arrived)?, present);
    write(&message.map_err(failed)?)
}

#[wasm_bindgen(js_name = viewStory)]
pub fn view_story(views: &str) -> Answer {
    write(&story::view_story(&read(views)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = viewMessage)]
pub fn view_message(message: &str, arrived: &str) -> Answer {
    let message: TogetherMessage = read(message)?;
    write(&story::view_message(&message, read(arrived)?).map_err(failed)?)
}

/// `secret` are the player's own lines.
#[wasm_bindgen(js_name = withNotes)]
pub fn with_notes(message: &str, notes: &str, secret: &str) -> Answer {
    let message: SavedMessage = read(message)?;
    let notes: TogetherNotes = read(notes)?;
    let secret: Vec<LedgerChange> = read(secret)?;
    write(&story::with_notes(&message, &notes, &secret).map_err(failed)?)
}
