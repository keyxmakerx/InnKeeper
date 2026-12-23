//! Several people in one story. Values cross as in `engine`.

use std::collections::HashMap;

use inn_engine::{Roleplay, story};
use inn_protocol::{
    Going, LedgerChange, Piece, PlayerMessage, PlayerPersona, Present, Private, SavedMessage,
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
    names: &str,
) -> Answer {
    let shared: TogetherStory = story::shared_story(
        &read::<SavedRoleplay>(roleplay)?,
        &read::<Vec<SavedMessage>>(messages)?,
        &read(opened)?,
        &read(behind)?,
        &read(ids)?,
        &read(names)?,
    )
    .map_err(failed)?;
    shared.check().map_err(failed)?;
    write(&shared)
}

#[wasm_bindgen(js_name = castOf)]
pub fn cast_of(piece: &str, roleplay: &str, explicit: bool, ids: &str, names: &str) -> Answer {
    let roleplay: SavedRoleplay = read(roleplay)?;
    let shared: TogetherCast = story::cast_of(
        &read::<Piece>(piece)?,
        &roleplay,
        &read(ids)?,
        &read(names)?,
    )
    .map_err(failed)?;
    shared.check(explicit).map_err(failed)?;
    write(&shared)
}

/// An object of whole stamps by the ids of messages.
#[wasm_bindgen(js_name = stampsToHear)]
pub fn stamps_to_hear(roleplay: &str, messages: &str) -> Answer {
    let messages: Vec<SavedMessage> = read(messages)?;
    write(&story::stamps_to_hear(&read(roleplay)?, &messages))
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

/// `known` is an object of names by the ids of places on the player's map. Null if
/// it does not fit.
#[wasm_bindgen(js_name = takeGoing)]
pub fn take_going(going: &str, persona: &str, roleplay: &str, known: &str, ids: &str) -> Answer {
    let going: Going = read(going)?;
    let roleplay: SavedRoleplay = read(roleplay)?;
    let known: HashMap<Uuid, Private<String>> = read(known)?;
    let went = story::take_going(&going, read(persona)?, &roleplay, &known, &read(ids)?);
    write(&went)
}

// The group splits up. A group is an id, or null for the one on stage.

/// Null if there is no such group.
#[wasm_bindgen(js_name = asGroup)]
pub fn as_group(roleplay: &str, branch: &str, group: &str) -> Answer {
    let roleplay: SavedRoleplay = read(roleplay)?;
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&story::as_group(&roleplay, &branch, read(group)?))
}

#[wasm_bindgen(js_name = leftOut)]
pub fn left_out(roleplay: &str, branch: &str, voice: &str) -> Answer {
    let roleplay: SavedRoleplay = read(roleplay)?;
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&story::left_out(&roleplay, &branch, read(voice)?))
}

#[wasm_bindgen(js_name = leftOutOfEach)]
pub fn left_out_of_each(roleplay: &str, branch: &str) -> Answer {
    let roleplay: SavedRoleplay = read(roleplay)?;
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&story::left_out_of_each(&roleplay, &branch))
}

#[wasm_bindgen]
pub fn unheard(message: &str, who: &str) -> Answer {
    let message: SavedMessage = read(message)?;
    write(&story::unheard(&message, read(who)?))
}

#[wasm_bindgen(js_name = splitGroup)]
pub fn split_group(roleplay: &str, going: &str, id: &str) -> Answer {
    let going: Vec<Uuid> = read(going)?;
    write(&story::split(&read(roleplay)?, &going, read(id)?))
}

#[wasm_bindgen(js_name = joinGroups)]
pub fn join_groups(roleplay: &str, one: &str, other: &str) -> Answer {
    write(&story::join(&read(roleplay)?, read(one)?, read(other)?))
}

#[wasm_bindgen(js_name = playElsewhere)]
pub fn play_elsewhere(roleplay: &str, persona: &str, id: &str) -> Answer {
    write(&story::play_elsewhere(
        &read(roleplay)?,
        read(persona)?,
        read(id)?,
    ))
}

#[wasm_bindgen(js_name = groupsAt)]
pub fn groups_at(roleplay: &str, branch: &str) -> Answer {
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&story::groups_at(&read(roleplay)?, &branch))
}

/// Null if there is none yet.
#[wasm_bindgen(js_name = stampOf)]
pub fn stamp_of(branch: &str) -> Answer {
    write(&story::stamp_of(&read::<Vec<SavedMessage>>(branch)?))
}

/// Pairs of a message's id and a stamp. Empty for a story that never split.
#[wasm_bindgen(js_name = stampsHeld)]
pub fn stamps_held(roleplay: &str, branch: &str) -> Answer {
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&story::stamps_held(&read(roleplay)?, &branch))
}
