//! Everything the engine needs to know about a roleplay to take a turn.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::{Card, DepthNote, Lorebook, Macros, private_debug};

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
    /// first. The last are left out if they do not fit. In Cast style, only what
    /// the speaker knows.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub memories: Vec<String>,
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
    /// Fixed for the life of the roleplay.
    pub chat_seed: u32,
    /// New for every turn and every regeneration.
    pub turn_seed: u32,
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
    /// messages they were present for. Empty means unknown, and they read it.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub present: Vec<Uuid>,
    /// Goes up by one each time the text is edited in place, so that anything
    /// made from the old text can be spotted.
    #[serde(default)]
    #[ts(as = "Option<_>", optional)]
    pub revision: u32,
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
}

/// How much the chosen model can take, in tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Room {
    pub context: usize,
    /// Kept free for the answer.
    pub reply: usize,
}

private_debug!(Roleplay, Member, Persona, Line);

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

    /// The messages that a character may know of, or all of them for a narrator.
    pub(crate) fn heard_by(
        &self,
        character: Option<Uuid>,
    ) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.visible().filter(move |(_, line)| {
            character.is_none_or(|id| {
                line.present.is_empty()
                    || line.present.contains(&id)
                    || line.from == Speaker::Character(id)
            })
        })
    }

    pub(crate) fn visible(&self) -> impl DoubleEndedIterator<Item = (usize, &Line)> {
        self.branch
            .iter()
            .enumerate()
            .filter(|(_, line)| !line.hidden && !line.text.trim().is_empty())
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
