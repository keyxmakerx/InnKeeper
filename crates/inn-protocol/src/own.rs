//! A story's own versions of characters, personas and lore. The original stays as
//! it is.
//!
//! Unknown fields are refused, as in [`crate::Piece`]. A new field needs a default.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::{count, unique};
use crate::{Piece, Private, Reader, StoryPart, StoryProblem};

/// How many of them fit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct OwnLimits {
    /// Versions in one story, and of one piece in it.
    pub in_story: u32,
    pub of_piece: u32,
    /// Messages that one change of an AI's rests on.
    pub because: u32,
    /// Deleted sections that one version remembers.
    pub gone: u32,
    /// Short forms kept of one text, for the states it has had.
    pub short_forms: u32,
    /// Characters in one, as many as in the longest memory.
    pub short_text: u32,
}

pub const OWN_LIMITS: OwnLimits = OwnLimits {
    in_story: 4_000,
    of_piece: 50,
    because: 40,
    gone: 400,
    short_forms: 4,
    short_text: 4_000,
};

/// What a piece is in one story, from one message on. A record of the kind `own`
/// below its roleplay.
///
/// Everything in the story goes on naming [`piece`](Self::piece). Which version
/// holds depends on the branch, so nobody looks for one themselves:
/// `inn_engine::story::pieces_here` does it for all.
///
/// A short form is kept the same way but is no version: see [`ShortForm`].
///
/// Never publish or share this. What leaves the story is the piece it stands for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct OwnPiece {
    /// The same as the id of the record that holds it.
    pub id: Uuid,
    /// The piece it stands for, which may be gone or may never have been anywhere
    /// but here. For the short form of a memory, the memory.
    pub piece: Uuid,
    pub what: OwnKind,
    /// The lorebook that a piece of lore is in. Without one, or if that is gone too,
    /// it is lore of this story alone, which belongs to no character.
    #[serde(default)]
    pub book: Option<Uuid>,
    pub now: OwnContent,
    /// Off, its picture is the one that held before, in the end the original's, and
    /// the piece in here names none. On, the picture belongs to this record, and
    /// none means that it has none here. Only a person chooses one.
    #[serde(default)]
    pub own_picture: bool,
    /// The message since which it holds. None is the beginning. Never left out of the
    /// data, because the wrong guess would change the past.
    #[serde(deserialize_with = "Option::deserialize")]
    pub from: Option<Uuid>,
    /// One higher than the highest for this piece in the story. Of two that begin at
    /// the same message, the higher holds.
    pub turn: u32,
    /// Shared by all versions of one change, which are saved and undone together.
    pub change: Uuid,
    /// Milliseconds since 1970, by the clock of the browser that wrote it.
    #[ts(type = "number")]
    pub written: u64,
    pub by: OwnBy,
    /// Only what holds counts in the story. The others are kept for the person's list
    /// of what an AI did, and no AI is sent them.
    #[serde(default)]
    pub state: OwnState,
    /// Only for an AI.
    #[serde(default)]
    pub did: Option<OwnChange>,
    /// Only for an AI: what it read this from. If one of them is hidden, edited or not
    /// on the branch, the version does not hold.
    #[serde(default)]
    pub because: Vec<Because>,
    /// A fingerprint of the original when this was made, to notice that it has
    /// changed since. None if it had no original.
    #[serde(default)]
    pub original: Option<String>,
    /// Only for a person: sections that they do not have here, and that not every AI
    /// could read. Another version can still have them, and must not show them to more.
    #[serde(default)]
    pub gone: Vec<GoneSection>,
}

/// A section that a person deleted in a story, or that is not on the branch on which
/// they wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct GoneSection {
    /// The one the section had.
    pub id: Uuid,
    /// The fewest who could read it.
    pub reader: Reader,
}

/// Which kind of record the original is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OwnKind {
    Character,
    Persona,
    Lore,
    /// Only for a short form.
    Memory,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OwnContent {
    /// All of it, under the id of the piece it stands for.
    Piece(Box<Piece>),
    /// It has turned out to be this other piece of the story. Never one that is
    /// itself another, and never a persona.
    SameAs(Uuid),
    Short(ShortForm),
}

/// A shorter way to say one text to an AI, to save room. It changes nothing: the
/// piece stays what it is, and the person goes on seeing the whole text.
///
/// It counts only while [`of`](Self::of) is the fingerprint of the text as it is, on
/// every branch. So it needs neither `from` nor `because`, and whoever may read the
/// text may read this. `inn_engine::story::short_form` finds the one for a text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ShortForm {
    /// The section of the piece. None for a memory, which is a single text.
    #[serde(default)]
    pub section: Option<Uuid>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// `inn_engine::story::print_of_text` of the whole text.
    pub of: String,
    /// The person wants the whole text sent. No AI writes another one for it.
    #[serde(default)]
    pub off: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OwnBy {
    Person,
    /// When a person changes it, theirs is a version of its own above it.
    Ai,
}

/// What became of a change. Only an AI's can be anything but `Holds`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OwnState {
    /// It counts from its message on, unless a later one stands above it.
    #[default]
    Holds,
    /// A suggestion that the person has not answered.
    Waits,
    /// Taken back, or a suggestion that the person did not want.
    Undone,
}

/// What an AI did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OwnChange {
    Joined,
    Updated,
    Shortened,
}

/// A message as it was when an AI read it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Because {
    pub message: Uuid,
    pub revision: u32,
}

impl OwnPiece {
    /// The piece as it is here, or None if it is another one or this is a short form.
    pub fn piece_now(&self) -> Option<&Piece> {
        match &self.now {
            OwnContent::Piece(piece) => Some(piece),
            OwnContent::SameAs(_) | OwnContent::Short(_) => None,
        }
    }

    pub fn short(&self) -> Option<&ShortForm> {
        match &self.now {
            OwnContent::Short(short) => Some(short),
            _ => None,
        }
    }

    /// Call before saving. Whether it fits beside the others of the story is for
    /// `inn_engine::story::add_own` to say.
    pub fn check(&self) -> Result<(), StoryProblem> {
        let part = StoryPart::Own;
        let missing = Err(StoryProblem::Missing { part });
        match &self.now {
            OwnContent::Piece(piece) => {
                piece.check()?;
                if piece.id != self.piece || (!self.own_picture && piece.picture.is_some()) {
                    return missing;
                }
                // What an AI wrote after reading the story must not be published
                // without the person reading it over.
                if self.by == OwnBy::Ai && !piece.drafted_from_private {
                    return missing;
                }
            }
            OwnContent::SameAs(other) => {
                if *other == self.piece {
                    return Err(StoryProblem::Repeated { part });
                }
                if self.what == OwnKind::Persona || self.own_picture {
                    return missing;
                }
            }
            OwnContent::Short(short) => self.check_short(short)?,
        }
        if self.what == OwnKind::Memory && self.short().is_none() {
            return missing;
        }
        if self.book.is_some() && self.what != OwnKind::Lore {
            return missing;
        }
        // A persona is the person's own, and so is the choice of a picture.
        if self.by == OwnBy::Ai && (self.what == OwnKind::Persona || self.own_picture) {
            return missing;
        }
        let is_an_ais =
            self.did.is_some() || !self.because.is_empty() || self.state != OwnState::Holds;
        if self.by == OwnBy::Person && is_an_ais {
            return missing;
        }
        let is_a_persons = self.by == OwnBy::Person && self.piece_now().is_some();
        if !self.gone.is_empty() && !is_a_persons {
            return missing;
        }
        count(part, self.gone.len(), OWN_LIMITS.gone)?;
        unique(part, self.gone.iter().map(|one| one.id))?;
        count(part, self.because.len(), OWN_LIMITS.because)?;
        unique(part, self.because.iter().map(|one| one.message))?;
        if let Some(print) = &self.original {
            fingerprint(print)?;
        }
        crate::roleplay::fits(self)
    }

    fn check_short(&self, short: &ShortForm) -> Result<(), StoryProblem> {
        let part = StoryPart::Own;
        let is_bare = self.from.is_none()
            && self.book.is_none()
            && self.original.is_none()
            && self.because.is_empty()
            && !self.own_picture;
        let is_memory = self.what == OwnKind::Memory;
        let says_nothing = short.text.expose().trim().is_empty() && !short.off;
        if !is_bare || is_memory != short.section.is_none() || says_nothing {
            return Err(StoryProblem::Missing { part });
        }
        let most = OWN_LIMITS.short_text;
        if short.text.expose().chars().count() > most as usize {
            return Err(StoryProblem::TooLong { part, most });
        }
        fingerprint(&short.of)
    }
}

fn fingerprint(print: &str) -> Result<(), StoryProblem> {
    let is_hex = |byte: u8| matches!(byte, b'0'..=b'9' | b'a'..=b'f');
    if print.len() == 64 && print.bytes().all(is_hex) {
        return Ok(());
    }
    let part = StoryPart::Own;
    Err(StoryProblem::OutOfRange { part })
}
