//! The roleplay engine. Values cross as JSON text, and `web/src/engine` gives
//! them types. A failure throws the error as JSON text.

use inn_engine::story::{self as hints, Audience, TasteLine};
use inn_engine::{
    Aim, Card, DirectorQuestion, ImportedChat, Lorebook, Macros, NextQuestion, Reached, Roleplay,
    Room, Speaker, Story, Stretch, Turns,
};
use inn_protocol::{
    HintNote, ModelRef, Piece, Private, Question, SavedMessage, SavedRoleplay, SceneDirector,
    ServiceRef, Tuning,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use wasm_bindgen::prelude::wasm_bindgen;

pub(crate) type Answer = Result<String, String>;

pub(crate) fn read<T: DeserializeOwned>(json: &str) -> Result<T, String> {
    // The parser's own message could quote the text.
    serde_json::from_str(json).map_err(|_| "\"bad_input\"".to_owned())
}

pub(crate) fn write(value: &impl Serialize) -> Answer {
    serde_json::to_string(value).map_err(|_| "\"bad_output\"".to_owned())
}

pub(crate) fn failed(error: impl Serialize) -> String {
    write(&error).unwrap_or_else(|error| error)
}

#[wasm_bindgen(js_name = importCard)]
pub fn import_card(file: &[u8]) -> Answer {
    write(&Card::import(file).map_err(failed)?)
}

#[wasm_bindgen(js_name = cardToJson)]
pub fn card_to_json(card: &str) -> Result<Vec<u8>, String> {
    Ok(read::<Card>(card)?.to_json())
}

#[wasm_bindgen(js_name = cardToPng)]
pub fn card_to_png(card: &str, picture: &[u8]) -> Result<Vec<u8>, String> {
    read::<Card>(card)?.to_png(picture).map_err(failed)
}

#[wasm_bindgen(js_name = importLorebook)]
pub fn import_lorebook(file: &[u8]) -> Answer {
    write(&Lorebook::from_json(file).map_err(failed)?)
}

#[wasm_bindgen(js_name = lorebookToJson)]
pub fn lorebook_to_json(book: &str) -> Result<Vec<u8>, String> {
    Ok(read::<Lorebook>(book)?.to_json())
}

#[wasm_bindgen(js_name = importChat)]
pub fn import_chat(file: &[u8]) -> Answer {
    write(&ImportedChat::from_jsonl(file).map_err(failed)?)
}

#[wasm_bindgen(js_name = storyAsText)]
pub fn story_as_text(roleplay: &str, branch: &str, covered: &str, choice: &str) -> Answer {
    let branch: Vec<SavedMessage> = read(branch)?;
    let covered: Vec<Uuid> = read(covered)?;
    Ok(inn_engine::story_as_text(
        &read(roleplay)?,
        &branch,
        &covered,
        read(choice)?,
    ))
}

/// Null if whom the user plays is not in `story`.
#[wasm_bindgen(js_name = sceneFor)]
pub fn scene_for(story: &str, voice: &str) -> Answer {
    write(&inn_engine::scene_for(&read::<Story>(story)?, read(voice)?))
}

/// For "What will be sent", beside the prompt's `parts`.
#[wasm_bindgen(js_name = keptBack)]
pub fn kept_back(story: &str, voice: &str) -> Answer {
    write(&inn_engine::kept_back(&read::<Story>(story)?, read(voice)?))
}

/// `user` is the user's default, or null.
#[wasm_bindgen(js_name = modelsFor)]
pub fn models_for(roleplay: &str, voice: &str, user: &str) -> Answer {
    write(&inn_engine::models_for(
        &read::<SavedRoleplay>(roleplay)?,
        read(voice)?,
        read(user)?,
    ))
}

#[wasm_bindgen(js_name = pictureOfTheMoment)]
pub fn picture_of_the_moment(story: &str, intimate: bool) -> Answer {
    let question = inn_engine::picture_of_the_moment(&read(story)?, intimate);
    write(&question.map_err(failed)?)
}

#[wasm_bindgen(js_name = pictureOfThePlace)]
pub fn picture_of_the_place(story: &str) -> Answer {
    write(&inn_engine::picture_of_the_place(&read(story)?).map_err(failed)?)
}

#[wasm_bindgen(js_name = pictureOfAPiece)]
pub fn picture_of_a_piece(piece: &str, others: &str, intimate: bool) -> Answer {
    let others: Vec<Piece> = read(others)?;
    let question = inn_engine::picture_of_a_piece(&read(piece)?, &others, intimate);
    write(&question.map_err(failed)?)
}

#[wasm_bindgen(js_name = readDescription)]
pub fn read_description(answer: &str) -> Option<String> {
    inn_engine::read_description(answer)
}

#[wasm_bindgen(js_name = namedInADescription)]
pub fn named_in_a_description(description: &str, people: &str) -> Answer {
    let people: Vec<Piece> = read(people)?;
    write(&inn_engine::named_in_a_description(description, &people))
}

#[wasm_bindgen(js_name = settingsFor)]
pub fn settings_for(
    roleplay: &str,
    voice: &str,
    own: &str,
    context: Option<u32>,
    thinks: &str,
) -> Answer {
    let own: Option<Tuning> = read(own)?;
    let roleplay = read::<SavedRoleplay>(roleplay)?;
    let settings = inn_engine::settings_for(
        &roleplay,
        read(voice)?,
        own.as_ref(),
        context,
        read(thinks)?,
    );
    write(&settings)
}

#[wasm_bindgen(js_name = nextTurn)]
pub fn next_turn(scene: &str, turns: &str, stretch: &str, said: Option<String>) -> Answer {
    write(&inn_engine::next_turn(
        &read::<Roleplay>(scene)?,
        read::<Turns>(turns)?,
        read::<Stretch>(stretch)?,
        said.as_deref(),
    ))
}

/// Null if there is nothing to ask.
#[wasm_bindgen(js_name = askWhoIsNext)]
pub fn ask_who_is_next(scene: &str, turns: &str, stretch: &str, said: Option<String>) -> Answer {
    write(&inn_engine::ask_who_is_next(
        &read::<Roleplay>(scene)?,
        read::<Turns>(turns)?,
        read::<Stretch>(stretch)?,
        said.as_deref(),
    ))
}

/// Null if there is nothing to ask. `director` holds a roleplay's settings for it.
#[wasm_bindgen(js_name = askTheDirector)]
pub fn ask_the_director(
    scene: &str,
    turns: &str,
    stretch: &str,
    said: Option<String>,
    director: &str,
) -> Answer {
    write(&inn_engine::ask_the_director(
        &read::<Roleplay>(scene)?,
        read::<Turns>(turns)?,
        read::<Stretch>(stretch)?,
        said.as_deref(),
        &read::<SceneDirector>(director)?,
    ))
}

#[wasm_bindgen(js_name = readTheDirector)]
pub fn read_the_director(question: &str, answers: &str) -> Answer {
    write(&inn_engine::read_the_director(
        &read::<DirectorQuestion>(question)?,
        &read::<Vec<Option<Vec<f32>>>>(answers)?,
    ))
}

#[wasm_bindgen(js_name = afterEmpty)]
pub fn after_empty(
    scene: &str,
    turns: &str,
    stretch: &str,
    said: Option<String>,
    failed: &str,
) -> Answer {
    write(&inn_engine::after_empty(
        &read::<Roleplay>(scene)?,
        read::<Turns>(turns)?,
        read::<Stretch>(stretch)?,
        said.as_deref(),
        &read::<Vec<Speaker>>(failed)?,
    ))
}

/// Null if it goes on.
#[wasm_bindgen(js_name = cameOut)]
pub fn came_out(scene: &str, said: &str) -> Answer {
    write(&inn_engine::came_out(&read::<Roleplay>(scene)?, said))
}

#[wasm_bindgen(js_name = saysItAgain)]
pub fn says_it_again(scene: &str, reply: &str) -> Result<bool, String> {
    Ok(inn_engine::says_it_again(&read::<Roleplay>(scene)?, reply))
}

#[wasm_bindgen(js_name = hasWords)]
pub fn has_words(reply: &str) -> bool {
    inn_engine::has_words(reply)
}

#[wasm_bindgen(js_name = readWhoIsNext)]
pub fn read_who_is_next(question: &str, answer: &str) -> Result<Option<String>, String> {
    let question: NextQuestion = read(question)?;
    Ok(inn_engine::read_who_is_next(&question, answer).map(str::to_owned))
}

#[wasm_bindgen]
pub fn arrivals(scene: &str) -> Answer {
    write(&inn_engine::arrivals(&read::<Roleplay>(scene)?))
}

#[wasm_bindgen(js_name = arrivalsIn)]
pub fn arrivals_in(story: &str) -> Answer {
    write(&inn_engine::arrivals_in(&read::<Story>(story)?))
}

/// The questions of `askTheDirector` or `askWhichLore` for a model that writes.
#[wasm_bindgen(js_name = asAForm)]
pub fn as_a_form(state: &str, questions: &str) -> Answer {
    let questions: Vec<Question> = read(questions)?;
    write(&inn_engine::as_a_form(state, &questions))
}

/// `answer` is what that model wrote, in any form.
#[wasm_bindgen(js_name = readTheForm)]
pub fn read_the_form(questions: &str, answer: &str) -> Answer {
    let questions: Vec<Question> = read(questions)?;
    write(&inn_engine::read_the_form(&questions, answer))
}

/// The changes to store with the last message of the story. `found` is what
/// `readTheWatched` gave, or an empty list.
#[wasm_bindgen(js_name = whatEventsDo)]
pub fn what_events_do(story: &str, found: &str) -> Answer {
    let found: Vec<Reached> = read(found)?;
    write(&inn_engine::what_events_do(&read::<Story>(story)?, &found))
}

#[wasm_bindgen(js_name = whereEventsStand)]
pub fn where_events_stand(story: &str) -> Answer {
    write(&inn_engine::where_events_stand(&read::<Story>(story)?))
}

#[wasm_bindgen(js_name = secretsTold)]
pub fn secrets_told(story: &str) -> Answer {
    write(&inn_engine::secrets_told(&read::<Story>(story)?))
}

#[wasm_bindgen(js_name = lengthForEvents)]
pub fn length_for_events(story: &str) -> Answer {
    write(&inn_engine::length_for_events(&read::<Story>(story)?))
}

/// Null if that can't be read.
#[wasm_bindgen(js_name = timeInStory)]
pub fn time_in_story(story: &str) -> Answer {
    write(&inn_engine::time_in_story(&read::<Story>(story)?))
}

/// Null if nothing is to be watched for now.
#[wasm_bindgen(js_name = watchFor)]
pub fn watch_for(story: &str, most: usize) -> Answer {
    write(&inn_engine::watch_for(&read::<Story>(story)?, most))
}

/// Null if there is no theme that the user should be asked about now.
#[wasm_bindgen(js_name = closeAsks)]
pub fn close_asks(story: &str) -> Answer {
    write(&hints::close_asks(&read::<Story>(story)?))
}

/// Null if no hint is due for the reply of `voice`.
#[wasm_bindgen(js_name = hintDue)]
pub fn hint_due(story: &str, voice: &str) -> Answer {
    let voice: Audience = read(voice)?;
    write(&hints::hint_due(&read::<Story>(story)?, voice))
}

/// `notes` are the `hints` of the reply that is written again.
#[wasm_bindgen(js_name = hintAgain)]
pub fn hint_again(story: &str, notes: &str) -> Answer {
    let notes: Vec<HintNote> = read(notes)?;
    write(&hints::hint_again(&read::<Story>(story)?, &notes))
}

#[wasm_bindgen(js_name = tasteOffers)]
pub fn taste_offers() -> Answer {
    write(&inn_engine::story::taste_offers())
}

/// Null if the reply of `voice` makes room for nothing.
#[wasm_bindgen(js_name = tasteDue)]
pub fn taste_due(story: &str, lines: &str, voice: &str) -> Answer {
    let lines: Vec<TasteLine> = read(lines)?;
    let story: Story = read(story)?;
    write(&inn_engine::story::taste_due(&story, &lines, read(voice)?))
}

/// Null if there is nothing to look at now. `again` are ids of replies.
#[wasm_bindgen(js_name = askAboutTaste)]
pub fn ask_about_taste(story: &str, again: &str) -> Answer {
    let again: Vec<uuid::Uuid> = read(again)?;
    let story: Story = read(story)?;
    write(&inn_engine::story::ask_about_taste(&story, &again))
}

/// A code of [`taste_offers`], or null.
#[wasm_bindgen(js_name = readAboutTaste)]
pub fn read_about_taste(story: &str, answer: &str) -> Answer {
    let story: Story = read(story)?;
    write(&inn_engine::story::read_about_taste(&story, answer))
}

/// `waiting` are the texts of the surprises that have not begun.
#[wasm_bindgen(js_name = askToSurprise)]
pub fn ask_to_surprise(scene: &str, room: &str, waiting: &str) -> Answer {
    let waiting: Vec<Private<String>> = read(waiting)?;
    let scene: Roleplay = read(scene)?;
    write(&inn_engine::ask_to_surprise(&scene, read(room)?, &waiting).map_err(failed)?)
}

#[wasm_bindgen(js_name = readSurprises)]
pub fn read_surprises(answer: &str, waiting: &str) -> Answer {
    let waiting: Vec<Private<String>> = read(waiting)?;
    write(&inn_engine::read_surprises(answer, &waiting))
}

/// Pairs of the id of a wish and how it stands.
#[wasm_bindgen(js_name = whereWishesStand)]
pub fn where_wishes_stand(persona: &str, roleplay: &str, branch: &str) -> Answer {
    let persona: Piece = read(persona)?;
    let roleplay: SavedRoleplay = read(roleplay)?;
    let branch: Vec<SavedMessage> = read(branch)?;
    write(&hints::where_wishes_stand(&persona, &roleplay, &branch))
}

#[wasm_bindgen(js_name = readTheWatched)]
pub fn read_the_watched(watched: &str, answers: &str) -> Answer {
    let answers: Vec<Option<Vec<f32>>> = read(answers)?;
    write(&inn_engine::read_the_watched(&read(watched)?, &answers))
}

/// Null if there is nothing to ask about the hints of a secret wish now.
#[wasm_bindgen(js_name = askAboutHints)]
pub fn ask_about_hints(story: &str, is_due: bool) -> Answer {
    write(&inn_engine::ask_about_hints(&read::<Story>(story)?, is_due))
}

#[wasm_bindgen(js_name = readAboutHints)]
pub fn read_about_hints(asked: &str, answers: &str) -> Answer {
    let answers: Vec<Option<Vec<f32>>> = read(answers)?;
    write(&inn_engine::read_about_hints(&read(asked)?, &answers))
}

/// Advice on how long each text of a piece should be.
#[wasm_bindgen(js_name = textLengths)]
pub fn text_lengths(piece: &str) -> Answer {
    write(&inn_engine::story::text_lengths(&read::<Piece>(piece)?))
}

#[wasm_bindgen(js_name = mainInstructions)]
pub fn main_instructions(style: &str) -> Answer {
    write(&inn_engine::main_instructions(read(style)?))
}

/// What to ask the small AI that directs, to pick lore for the next replies.
#[wasm_bindgen(js_name = askWhichLore)]
pub fn ask_which_lore(story: &str) -> Answer {
    write(&inn_engine::ask_which_lore(&read::<Story>(story)?))
}

#[wasm_bindgen(js_name = readWhichLore)]
pub fn read_which_lore(question: &str, answer: &str) -> Answer {
    let answer: Option<Vec<f32>> = read(answer)?;
    write(&inn_engine::read_which_lore(
        &read(question)?,
        answer.as_deref(),
    ))
}

/// `available` lists the models that can be used now.
#[wasm_bindgen(js_name = chooseModel)]
pub fn choose_model(settings: &str, available: &str) -> Answer {
    let available: Vec<ModelRef> = read(available)?;
    write(&inn_engine::choose_model(read(settings)?, &available))
}

/// Which services would read the text if `models` were used, and which of them
/// the user has not allowed yet.
#[wasm_bindgen]
pub fn readers(models: &str, allowed: &str) -> Answer {
    write(&inn_engine::readers(
        &read::<Vec<ModelRef>>(models)?,
        &read::<Vec<ServiceRef>>(allowed)?,
    ))
}

#[derive(Deserialize)]
struct Turn {
    speaker: Speaker,
    aim: Aim,
    room: Room,
}

#[wasm_bindgen]
pub fn window(scene: &str, turn: &str) -> Answer {
    let turn: Turn = read(turn)?;
    let scene: Roleplay = read(scene)?;
    write(&inn_engine::window(&scene, turn.speaker, turn.aim, turn.room).map_err(failed)?)
}

#[wasm_bindgen(js_name = roomForModel)]
pub fn room_for_model(context: usize) -> Answer {
    write(&Room::for_model(context))
}

#[wasm_bindgen(js_name = buildPrompt)]
pub fn build_prompt(scene: &str, turn: &str) -> Answer {
    let turn: Turn = read(turn)?;
    let scene: Roleplay = read(scene)?;
    write(&inn_engine::build_prompt(&scene, turn.speaker, turn.aim, turn.room).map_err(failed)?)
}

#[wasm_bindgen(js_name = tidyReply)]
pub fn tidy_reply(reply: &str, speaker: &str, others: Vec<String>) -> String {
    inn_engine::tidy_reply(reply, speaker, &others)
}

/// Fills in the placeholders of a greeting before it becomes a message.
#[wasm_bindgen(js_name = fillPlaceholders)]
pub fn fill_placeholders(text: &str, char: &str, user: &str, chat_seed: u32) -> String {
    Macros {
        char: char.to_owned(),
        user: user.to_owned(),
        turn_seed: chat_seed,
        chat_seed,
    }
    .expand(text)
}

/// Belongs in every request that can lead to story text.
#[wasm_bindgen(js_name = adultsRule)]
pub fn adults_rule() -> String {
    inn_engine::ADULTS.to_owned()
}

#[wasm_bindgen(js_name = estimateTokens)]
pub fn estimate_tokens(text: &str) -> usize {
    inn_engine::estimate_tokens(text)
}

/// Positions in the branch of the messages that may be sent to the model that
/// writes as `audience`, or of the whole story for a request that is nobody's
/// voice.
#[wasm_bindgen(js_name = messagesFor)]
pub fn messages_for(scene: &str, audience: Option<String>) -> Answer {
    let scene: Roleplay = read(scene)?;
    let messages: Vec<usize> = match audience {
        Some(audience) => scene
            .messages_for(read::<Audience>(&audience)?)
            .map(|(at, _)| at)
            .collect(),
        None => scene.story().map(|(at, _)| at).collect(),
    };
    write(&messages)
}

/// Who reads what the user says out of character, unless they choose.
#[wasm_bindgen(js_name = messageReader)]
pub fn message_reader(scene: &str) -> Answer {
    write(&read::<Roleplay>(scene)?.message_reader())
}

/// Whether the user's words sound as if they go somewhere, which may be nearby.
#[wasm_bindgen(js_name = goesSomewhere)]
pub fn goes_somewhere(text: &str) -> bool {
    inn_engine::goes_somewhere(text, 1).is_some()
}

#[wasm_bindgen(js_name = typedOutOfCharacter)]
pub fn typed_out_of_character(text: &str) -> Option<String> {
    inn_engine::typed_out_of_character(text)
}

/// What a finished reply opens with and a player could be tired of.
#[wasm_bindgen]
pub fn openings(reply: &str, is_one_person: bool) -> Answer {
    write(&inn_engine::openings(reply, is_one_person))
}

#[wasm_bindgen(js_name = tiredPhrase)]
pub fn tired_phrase(typed: &str) -> Answer {
    write(&inn_engine::tired_phrase(typed))
}

#[wasm_bindgen(js_name = sameTired)]
pub fn same_tired(one: &str, other: &str) -> bool {
    inn_engine::same_tired(one, other)
}

/// Takes the engine's own lines out of a story reply while it streams.
#[wasm_bindgen]
pub struct ReplyReader(inn_engine::ReplyReader);

#[wasm_bindgen]
impl ReplyReader {
    #[wasm_bindgen(constructor)]
    pub fn new(scene: &str, speaker: &str, tired: Vec<String>) -> Result<Self, String> {
        let speaker = read::<Speaker>(speaker)?;
        Ok(Self(inn_engine::ReplyReader::new(
            &read::<Roleplay>(scene)?,
            speaker,
            &tired,
        )))
    }

    pub fn push(&mut self, piece: &str) -> String {
        self.0.push(piece)
    }

    #[wasm_bindgen(js_name = takesBack)]
    pub fn takes_back(&mut self) -> bool {
        self.0.takes_back()
    }

    pub fn waits(&self) -> bool {
        self.0.waits()
    }

    #[wasm_bindgen(js_name = letGo)]
    pub fn let_go(&mut self) -> String {
        self.0.let_go()
    }

    pub fn finish(self) -> Answer {
        write(&self.0.finish())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_codes_and_never_quote_the_input() {
        assert_eq!(import_card(b"MARKER"), Err("\"bad_json\"".into()));
        assert_eq!(arrivals(r#"{"MARKER":1}"#), Err("\"bad_input\"".into()));
        assert_eq!(card_to_png("MARKER", b""), Err("\"bad_input\"".into()));
    }

    #[test]
    fn a_minimal_scene_from_the_page_is_enough() {
        let id = "00000000-0000-0000-0000-000000000001";
        let scene = format!(
            r#"{{"narrator":{{"style":"none"}},"persona":{{"id":"{id}","name":"Sam"}},"limits":[],"chat_seed":1,"turn_seed":2,
                "cast":[{{"id":"{id}","card":{{"name":"Ilse"}},"place":"stage"}}],
                "branch":[{{"id":"{id}","from":"user","name":"Sam","present":"unknown","text":"Hello."}},
                    {{"id":"{id}","from":{{"character":"{id}"}},"name":"Ilse","present":{{"known":["{id}"]}},"text":"Hm."}}]}}"#
        );
        let turn = |context| {
            format!(
                r#"{{"speaker":{{"character":"{id}"}},"aim":"reply","room":{{"context":{context},"reply":100}}}}"#
            )
        };
        let prompt: serde_json::Value =
            serde_json::from_str(&build_prompt(&scene, &turn(4000)).unwrap()).unwrap();
        assert_eq!(prompt["messages"][0]["role"], "system");
        let error = build_prompt(&scene, &turn(150)).unwrap_err();
        assert!(error.starts_with(r#"{"too_long":{"needed":"#), "{error}");
        let forgotten = scene.replace(r#""present":"unknown","#, "");
        assert_eq!(arrivals(&forgotten), Err("\"bad_input\"".into()));
        let next = next_turn(
            &scene,
            r#"{"order":"natural","most":3}"#,
            r#"{"replies":0}"#,
            None,
        )
        .unwrap();
        assert_eq!(
            next,
            format!(r#"{{"speak":{{"speaker":{{"character":"{id}"}},"more":true,"left":null}}}}"#)
        );
    }

    #[test]
    fn unset_models_may_be_left_out() {
        let model = |n| {
            format!(
                r#"{{"service":{{"own":"00000000-0000-0000-0000-00000000000{n}"}},"model":"x"}}"#
            )
        };
        let settings = format!(r#"{{"group":{},"user":{}}}"#, model(1), model(2));
        assert_eq!(
            choose_model(&settings, &format!("[{}]", model(2))).unwrap(),
            format!(
                r#"{{"model":{},"source":"user","passed_over":["group"]}}"#,
                model(2)
            )
        );
        assert_eq!(choose_model(&settings, "[]").unwrap(), "null");
    }
}
