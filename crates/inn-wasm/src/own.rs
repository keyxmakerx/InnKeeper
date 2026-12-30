//! What a story keeps of its own of a character or lore. Values cross as JSON text,
//! and `web/src/engine/own.ts` gives them types.

use inn_engine::story::{
    add_own, ask_about_lore, ask_for_short, ask_what_stays, check_lore, edit_own, keep_originals,
    lore_since, lore_that_stands, messages_here, pieces_here, print_of, print_of_text, read_short,
    read_what_stays, settle_change, short_form, take_what_stays,
};
use inn_protocol::{OwnContent, OwnPiece, SavedMessage};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::engine::{Answer, failed, read, write};
use crate::story::with_ids;

/// Fills in what an older record leaves out.
#[wasm_bindgen(js_name = openOwn)]
pub fn open_own(saved: &str) -> Answer {
    write(&read::<OwnPiece>(saved)?)
}

#[wasm_bindgen(js_name = saveOwn)]
pub fn save_own(own: &str) -> Answer {
    let mut own: OwnPiece = read(own)?;
    // Secret wishes stand only with the persona, and go with it.
    if let OwnContent::Piece(piece) = &mut own.now {
        piece.wishes.clear();
    }
    own.check().map_err(failed)?;
    write(&own)
}

#[wasm_bindgen(js_name = piecesHere)]
pub fn pieces(story: &str) -> Answer {
    write(&pieces_here(&read(story)?))
}

#[wasm_bindgen(js_name = messagesHere)]
pub fn messages(messages: &str, same: &str) -> Answer {
    let mut messages: Vec<SavedMessage> = read(messages)?;
    messages_here(&mut messages, &read::<Vec<_>>(same)?);
    write(&messages)
}

#[wasm_bindgen(js_name = addOwn)]
pub fn add(before: &str, new: &str) -> Answer {
    write(&add_own(&read(before)?, read(new)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = settleChange)]
pub fn settle(before: &str, change: &str, holds: bool) -> Answer {
    write(&settle_change(&read(before)?, read(change)?, holds).map_err(failed)?)
}

#[wasm_bindgen(js_name = editOwn)]
pub fn edit(branch: &str, own: &str, edit: &str) -> Answer {
    let (branch, own): (Vec<_>, Vec<_>) = (read(branch)?, read(own)?);
    write(&edit_own(&branch, &own, read(edit)?))
}

/// `now` is the time in milliseconds.
#[wasm_bindgen(js_name = keepOriginals)]
pub fn keep(before: &str, leaving: &str, now: f64) -> Answer {
    write(&keep_originals(&read(before)?, read(leaving)?, now as u64).map_err(failed)?)
}

/// `section` is null for a memory. The answer is null if there is none for this text.
#[wasm_bindgen(js_name = shortForm)]
pub fn short(own: &str, piece: &str, section: &str, text: &str) -> Answer {
    let own: Vec<OwnPiece> = read(own)?;
    write(&short_form(&own, read(piece)?, read(section)?, text))
}

#[wasm_bindgen(js_name = printOfText)]
pub fn print_text(text: &str) -> String {
    print_of_text(text)
}

#[wasm_bindgen(js_name = printOf)]
pub fn print(piece: &str) -> Answer {
    Ok(print_of(&read(piece)?))
}

/// `facts` is all that memory holds.
#[wasm_bindgen(js_name = checkLore)]
pub fn check_added(story: &str, own: &str, facts: &str) -> Answer {
    let (own, facts): (Vec<_>, Vec<_>) = (read(own)?, read(facts)?);
    write(&check_lore(&read(story)?, &own, &facts))
}

/// `facts` is all that memory holds.
#[wasm_bindgen(js_name = loreThatStands)]
pub fn that_stands(story: &str, own: &str, facts: &str) -> Answer {
    let (own, facts): (Vec<_>, Vec<_>) = (read(own)?, read(facts)?);
    write(&lore_that_stands(&read(story)?, &own, &facts))
}

/// `facts` is what memory has just written down.
#[wasm_bindgen(js_name = askAboutLore)]
pub fn about_lore(story: &str, own: &str, facts: &str) -> Answer {
    let (own, facts): (Vec<_>, Vec<_>) = (read(own)?, read(facts)?);
    write(&ask_about_lore(&read(story)?, &own, &facts))
}

#[wasm_bindgen(js_name = loreSince)]
pub fn since(story: &str, own: &str, asked: &str, answers: &str, writing: &str) -> Answer {
    let (own, asked, answers): (Vec<_>, Vec<_>, Vec<_>) =
        (read(own)?, read(asked)?, read(answers)?);
    write(&lore_since(
        &read(story)?,
        &own,
        &asked,
        &answers,
        &read(writing)?,
    ))
}

#[wasm_bindgen(js_name = askForShort)]
pub fn for_short(story: &str, own: &str) -> Answer {
    write(&ask_for_short(&read(story)?, &read::<Vec<_>>(own)?))
}

#[wasm_bindgen(js_name = askWhatStays)]
pub fn what_stays(story: &str, event: &str) -> Answer {
    write(&ask_what_stays(&read(story)?, read(event)?))
}

/// `now` is the time in milliseconds, and `new_id` as in `copyStory`.
#[wasm_bindgen(js_name = readWhatStays)]
pub fn what_stays_from(
    story: &str,
    own: &str,
    asked: &str,
    answer: &str,
    now: f64,
    new_id: &js_sys::Function,
) -> Answer {
    let (story, own, asked): (_, Vec<OwnPiece>, _) = (read(story)?, read(own)?, read(asked)?);
    with_ids(new_id, |next| {
        read_what_stays(&story, &own, &asked, answer, now as u64, next)
    })
}

#[wasm_bindgen(js_name = takeWhatStays)]
pub fn yes_to_what_stays(before: &str, branch: &str, change: &str, here: &str) -> Answer {
    let (before, branch): (_, Vec<_>) = (read(before)?, read(branch)?);
    write(&take_what_stays(&before, &branch, read(change)?, &read(here)?).map_err(failed)?)
}

/// `now` is the time in milliseconds.
#[wasm_bindgen(js_name = readShort)]
pub fn take_short(
    story: &str,
    asked: &str,
    answer: &str,
    id: &str,
    change: &str,
    now: f64,
) -> Answer {
    let (story, asked) = (read(story)?, read(asked)?);
    write(&read_short(
        &story,
        &asked,
        answer,
        read(id)?,
        read(change)?,
        now as u64,
    ))
}
