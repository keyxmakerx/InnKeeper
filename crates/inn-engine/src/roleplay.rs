//! Everything the engine needs to know about a roleplay to take a turn.

use inn_protocol::{Stamp, Wordiness};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::Audience;
use crate::{Card, DepthNote, Left, Lorebook, Macros, private_debug};

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Roleplay {
    pub style: Style,
    /// Everyone in the roleplay, on stage or not.
    pub cast: Vec<Member>,
    pub persona: Persona,
    /// Takes the place of the scenario on each card.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub scenario: Option<String>,
    /// Lorebooks of the roleplay. A character's own is on their card.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub lorebooks: Vec<Lorebook>,
    /// The messages of the current branch, oldest first. Never the whole tree.
    /// Send all of it: leaving old messages out moves the point where the prompt
    /// is cut, and a prompt that begins differently costs the user more.
    pub branch: Vec<Line>,
    /// Which greeting opened the chat. 0 is the main one.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub greeting: Option<usize>,
    /// Memories chosen for this turn, one line of text each, most important
    /// first. Any that does not fit is left out. In Cast style, only what
    /// the speaker knows.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub memories: Vec<String>,
    /// Parts of old messages chosen for this turn, word for word. The oldest are
    /// left out if they do not fit. Any that the speaker may not know, or that
    /// the prompt holds anyway, is left out too.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub passages: Vec<Passage>,
    /// The user's own main instructions, in place of the built-in ones.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub instructions: Option<String>,
    /// The user's own last word, placed after the messages.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub closing: Option<String>,
    /// The author's note.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub note: Option<DepthNote>,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub stamps: Stamps,
    /// Fixed for the life of the roleplay.
    pub chat_seed: u32,
    /// New for every turn and every regeneration.
    pub turn_seed: u32,
    /// For every voice that has no length of its own.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub length: ReplyLength,
    /// For this turn: whom the user picked to speak next. Take it out again once
    /// they have.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub chosen: Option<Speaker>,
    /// For this turn: whether another reply may follow without the user. The
    /// model is then asked to say whose.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub more_to_come: bool,
    /// For this turn: how close "Let them talk" is to its limit. Near the end,
    /// the model is asked to bring the scene to a close.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub left: Option<Left>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Style {
    /// Characters take turns, each through its own model.
    Cast,
    /// One model writes everyone.
    Narrator,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Member {
    pub id: Uuid,
    pub card: Card,
    /// What anyone meeting this character could know, in a line or two. This,
    /// and never the card, is what other characters' models are told.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub brief: Option<String>,
    pub place: Presence,
    /// On stage, but does not take turns unless asked by hand.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub muted: bool,
    /// This character in this roleplay. None follows the roleplay.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub length: Option<ReplyLength>,
    /// The character's own lean. Counts only while the length fits the moment.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub wordiness: Wordiness,
}

/// How long a reply should be. What the user's instructions or a card says about
/// length goes before it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum ReplyLength {
    #[default]
    FitsTheMoment,
    /// One to three sentences.
    Short,
    /// One or two paragraphs.
    Medium,
    /// Three to five paragraphs.
    Long,
}

/// Where a member is, seen from the current scene.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Presence {
    /// In the scene. Only these take turns.
    Stage,
    /// Could walk in. Gets one line in the prompt.
    Nearby,
    /// Not mentioned in the prompt, unless somebody just spoke of them.
    Away,
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Persona {
    /// Stays the same when the persona is renamed.
    pub id: Uuid,
    pub name: String,
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub description: String,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Line {
    pub id: Uuid,
    pub from: Speaker,
    /// The name shown on the message, which may differ from today's card.
    pub name: String,
    pub text: String,
    /// Shown to the user but never sent to an AI.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub hidden: bool,
    /// The persona and the cast on stage when this was written, and whoever it
    /// brings on stage, or they would arrive without knowing why. Moving
    /// somebody later must not change it. A character's model reads only the
    /// messages they were present for.
    pub present: Present,
    /// Goes up by one each time the text is edited in place, so that anything
    /// made from the old text can be spotted.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub revision: u32,
    /// Where and when the story is as of this message: what the reply said, or
    /// the user's correction. None if it did not change here.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub stamp: Option<Stamp>,
    /// Set if this is not part of the story.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub out_of_character: Option<OutOfCharacter>,
}

/// Has no default, because leaving it out must not show a message to everyone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Present {
    /// The ids of the persona and the characters.
    Known(Vec<Uuid>),
    /// Every character reads the message, also one who joins later. Only for
    /// messages from an imported chat.
    Unknown,
}

/// Something said earlier in the story, as [`crate::memory::View::recall`]
/// finds it. The prompt leaves it out unless `id` and `revision` are those of
/// the message at `at`, because who may read it is judged by that message.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Passage {
    /// The message's position in the branch.
    pub at: usize,
    /// The message's id.
    pub id: String,
    #[ts(type = "number")]
    pub revision: u64,
    /// All or part of its text, without the name of who said it.
    pub text: String,
}

/// Whether the prompt keeps track of where and when the story is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Stamps {
    /// On screen, above each message.
    #[default]
    Shown,
    /// Only in the prompt.
    Background,
    Off,
}

/// A message between the user and an AI, outside the story.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct OutOfCharacter {
    pub reader: MessageReader,
    /// Stays in the prompt after the message has scrolled out of it. Counts only
    /// on the user's own messages.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub standing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MessageReader {
    Everyone,
    /// The model behind this one voice. If that voice is not in the roleplay,
    /// nobody.
    Only(Audience),
}

/// The words of a message that the user marked as out of character by how they
/// typed it: `OOC:` in front, or all of it in `((double brackets))`.
///
/// Only for what the user writes in the message box, at the moment it is sent.
/// In any other text these are ordinary characters.
pub fn typed_out_of_character(text: &str) -> Option<String> {
    let text = text.trim();
    let bracketed = text
        .strip_prefix("((")
        .and_then(|rest| rest.strip_suffix("))"))
        .filter(|inside| !inside.contains("))"));
    let marked = |text: &str| {
        let text = text.trim_start();
        text.get(..4)
            .filter(|mark| mark.eq_ignore_ascii_case("ooc:"))
            .map(|mark| text[mark.len()..].trim().to_owned())
    };
    match bracketed {
        Some(inside) => marked(inside).or_else(|| Some(inside.trim().to_owned())),
        None => marked(text),
    }
    .filter(|words| !words.is_empty())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Speaker {
    User,
    Character(Uuid),
    Narrator,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Aim {
    Reply,
    /// Carry on the last message, which the AI side wrote.
    Continue,
    /// Answer the user's last message, which is out of character. Store the reply
    /// as the prompt's `out_of_character` says.
    Answer,
}

/// How much the chosen model can take, in tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Room {
    pub context: usize,
    /// Kept free for the answer. Only a safety stop: the wording of the prompt
    /// decides how long a reply is.
    pub reply: usize,
}

impl Room {
    /// What to start with for a model, until the user sets something else.
    pub fn for_model(context: usize) -> Self {
        Self {
            context,
            reply: (context / 4).min(1_500),
        }
    }
}

private_debug!(Roleplay, Member, Persona, Line, Passage);

impl Roleplay {
    pub(crate) fn macros(&self, char: &str) -> Macros {
        Macros {
            char: char.to_owned(),
            user: self.persona.name.clone(),
            turn_seed: self.turn_seed,
            chat_seed: self.chat_seed,
        }
    }

    /// For text that opens every request. Random picks in it are made once for
    /// the whole roleplay.
    pub(crate) fn opening_macros(&self, char: &str) -> Macros {
        Macros {
            turn_seed: self.chat_seed,
            ..self.macros(char)
        }
    }

    /// The messages that may be sent to the model that writes as `audience`, with
    /// their positions in the branch. Every request that carries messages must
    /// take them from here or from [`Self::story`].
    pub fn messages_for(
        &self,
        audience: Audience,
    ) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.sendable()
            .filter(move |(_, line)| match line.out_of_character {
                // The user chose these readers, wherever they are in the story.
                Some(mark) => match mark.reader {
                    MessageReader::Everyone => true,
                    MessageReader::Only(reader) => reader == audience,
                },
                None => match audience {
                    Audience::Character(id) => line.known_to(id),
                    Audience::Narrator => true,
                },
            })
    }

    /// All of the story and nothing else, for a request that is nobody's voice,
    /// such as memory, the judging of events and the assistant.
    pub fn story(&self) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.sendable()
            .filter(|(_, line)| line.out_of_character.is_none())
    }

    fn sendable(&self) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        let lines = self.branch.iter().enumerate();
        lines.filter(|(_, line)| !line.hidden && !line.text.trim().is_empty())
    }

    pub(crate) fn is_on_stage(&self, id: Uuid) -> bool {
        let mut stage = self.cast.iter().filter(|member| member.on_stage());
        stage.any(|member| member.id == id)
    }

    /// Whether this speaker is asked to say where and when the story is. Someone
    /// off stage is not, because everyone in the scene can read the answer.
    pub(crate) fn asks_for_a_stamp(&self, speaker: Speaker) -> bool {
        let in_the_scene = match speaker {
            Speaker::Character(id) => self.is_on_stage(id),
            Speaker::Narrator => true,
            Speaker::User => false,
        };
        self.stamps != Stamps::Off && in_the_scene
    }

    /// Whose model answers an out of character message, unless the user picks
    /// another: the narrator's, or that of whoever spoke last.
    pub fn answers_out_of_character(&self) -> Option<Speaker> {
        if self.style == Style::Narrator {
            return Some(Speaker::Narrator);
        }
        let in_cast = |id: &Uuid| self.cast.iter().any(|member| member.id == *id);
        self.story()
            .rev()
            .find_map(|(_, line)| match line.from {
                Speaker::Character(id) => Some(id).filter(in_cast),
                _ => None,
            })
            .or_else(|| {
                let first = self.cast.iter().find(|member| member.on_stage())?;
                Some(first.id)
            })
            .map(Speaker::Character)
    }
}

impl Line {
    fn known_to(&self, character: Uuid) -> bool {
        self.from == Speaker::Character(character)
            || match &self.present {
                Present::Known(ids) => ids.contains(&character),
                Present::Unknown => true,
            }
    }
}

impl Member {
    pub(crate) fn on_stage(&self) -> bool {
        self.place == Presence::Stage
    }

    pub(crate) fn name(&self) -> &str {
        self.card.prompt_name()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{line, scene};

    #[test]
    fn typed_marks_are_recognised() {
        for (text, words) in [
            ("OOC: slower, please", Some("slower, please")),
            ("  ooc:slower ", Some("slower")),
            ("((slower :)))", Some("slower :)")),
            ("((OOC: slower))", Some("slower")),
            ("((slower)) She nods. ((thanks))", None),
            ("She nods. ((slower))", None),
            ("(slower)", None),
            ("(())", None),
            ("((", None),
            ("OOC:", None),
            ("ooé", None),
            ("", None),
        ] {
            assert_eq!(typed_out_of_character(text).as_deref(), words, "{text}");
        }
    }

    #[test]
    fn whoever_spoke_last_answers() {
        let mut scene = scene(&["Ilse", "Teodor"]);
        let voice = |id| Some(Speaker::Character(Uuid::from_u128(id)));
        assert_eq!(scene.answers_out_of_character(), voice(1));
        scene.branch = [2, 9]
            .map(|id| line(Speaker::Character(Uuid::from_u128(id)), "Hm."))
            .to_vec();
        assert_eq!(scene.answers_out_of_character(), voice(2));
        scene.style = Style::Narrator;
        assert_eq!(scene.answers_out_of_character(), Some(Speaker::Narrator));
    }
}
