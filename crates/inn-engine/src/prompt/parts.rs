//! What a prompt is made of, for "What will be sent".

use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::private_debug;
use crate::text::estimate_tokens;

/// One thing that went into a prompt, or did not. For the user only: a part that
/// was not sent can name what the model must not know.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Part {
    pub what: PartKind,
    /// The character, persona or piece it came from.
    pub id: Option<Uuid>,
    /// The name of that, or the title of a lorebook entry.
    pub title: Option<String>,
    /// How many, for messages, memories and the like. Otherwise 1.
    pub count: usize,
    /// What it takes up, or would have. An estimate that leans high.
    pub tokens: usize,
    pub sent: Sent,
    /// Its words as they went into the prompt, without the headings around them.
    /// Empty if it was not sent.
    pub text: String,
}

private_debug!(Part);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum PartKind {
    /// The app's or the user's, with what the character's card adds, and the rules
    /// that are always there.
    Instructions,
    /// The user's own words for all their stories of this level.
    Level,
    /// What the user asked for out of character and wants to hold.
    Wishes,
    /// The speaker's own page.
    Speaker,
    /// Another character's.
    Character,
    Persona,
    Scenario,
    Examples,
    Lore,
    Ledger,
    Memories,
    /// Old messages, word for word, that fit the moment.
    Passages,
    Messages,
    /// Notes among the messages.
    Notes,
    /// The user's last word and the app's: who writes now, how long, the time and
    /// place, and who is next.
    LastWords,
    /// From the user's hidden wishes. The screen covers it until they want to look.
    Hint,
    /// Room for something that the user enjoys, for this reply.
    Taste,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Sent {
    All,
    /// All of it. Nothing calls for it, but it fits the scene.
    Fits,
    /// Only the first line, or only what fits the moment.
    InPart,
    NameOnly,
    /// There was no room.
    NoRoom,
    /// Nothing in the last messages calls for it.
    NotCalledFor,
    /// It is used only now and then, and not this time.
    Chance,
    /// Example lines help only until the chat itself shows the voice.
    NotNeeded,
    /// The user hid these messages.
    Hidden,
    /// The speaker was not there.
    NotThere,
    /// Said out of character to somebody else.
    ForSomeoneElse,
}

impl Part {
    pub fn text(what: PartKind, text: &str) -> Self {
        Self::several(what, 1, text)
    }

    pub fn several(what: PartKind, count: usize, text: &str) -> Self {
        Self::of(what, count, estimate_tokens(text)).holding(text)
    }

    /// Without its words, for what was not sent.
    pub fn of(what: PartKind, count: usize, tokens: usize) -> Self {
        Self {
            what,
            id: None,
            title: None,
            count,
            tokens,
            sent: Sent::All,
            text: String::new(),
        }
    }

    pub fn from(mut self, id: Uuid, title: &str) -> Self {
        self.id = Some(id);
        self.title = Some(title.to_owned()).filter(|title| !title.is_empty());
        self
    }

    pub fn sent(mut self, sent: Sent) -> Self {
        if !matches!(sent, Sent::All | Sent::Fits | Sent::InPart | Sent::NameOnly) {
            self.text.clear();
        }
        self.sent = sent;
        self
    }

    pub fn holding(mut self, text: &str) -> Self {
        text.clone_into(&mut self.text);
        self
    }
}
