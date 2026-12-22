//! What is true of each character right now, such as what they are doing and
//! wearing.
//!
//! A character's page is never stored. Each message holds the changes that
//! happened in it, and the engine works the page out by going through the
//! branch. So rewinding takes changes back, and what somebody knows follows from
//! the messages they were there for.
//!
//! All of it is private and lives inside encrypted records: [`LedgerNotes`] in
//! a message and [`LedgerSettings`] in a roleplay.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::{count, unique};
use crate::text::is_line;
use crate::{Private, StoryPart, StoryProblem};

/// Lengths are in Unicode characters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct LedgerLimits {
    /// Lines on one page. All clothing together is one line.
    pub lines: u32,
    /// Pieces of clothing on one page.
    pub pieces: u32,
    /// The name of a line or of a piece of clothing.
    pub name: u32,
    pub value: u32,
    /// Changes in one message.
    pub changes: u32,
    /// Locked and removed lines in one roleplay.
    pub kept: u32,
}

pub const LEDGER_LIMITS: LedgerLimits = LedgerLimits {
    lines: 12,
    pieces: 12,
    name: 30,
    value: 120,
    changes: 200,
    kept: 1_000,
};

/// What one message did to the pages. Part of the message.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct LedgerNotes {
    /// The revision of the message's text that the AI has read for this, also if
    /// nothing changed in it. None if it was not read yet.
    ///
    /// If the text was edited since, what the AI noted no longer counts, and the
    /// message is read again.
    pub read: Option<u32>,
    /// In order: of two about the same line, the later one counts.
    pub changes: Vec<LedgerChange>,
}

/// One line that got a new value or ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct LedgerChange {
    /// The character or persona it is true of.
    pub whose: Uuid,
    pub line: LedgerLine,
    /// None if the line no longer holds. Never left out of the data.
    #[serde(deserialize_with = "Option::deserialize")]
    #[ts(as = "Option<String>")]
    pub now: Option<Private<String>>,
    /// Only they themselves and the narrator know it, whoever else was there.
    /// Never left out of the data, or everyone who was there would be told. Read
    /// it with [`is_secret`](Self::is_secret).
    pub secret: bool,
    /// The user wrote it. It stays when the text of the message is edited.
    #[serde(default)]
    pub by_hand: bool,
}

/// Names a line on a page. Upper and lower case do not matter in a name.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LedgerLine {
    /// What they are doing. On every page, even if it is not known.
    Doing,
    Feeling,
    /// Everything they wear. It can be locked, removed or ended, which ends each
    /// piece. It has no value of its own.
    Clothing,
    /// One piece of clothing. Its value is its state, such as "worn" or "torn".
    Piece(#[ts(as = "String")] Private<String>),
    /// Any other, such as "Wound" or "Carries".
    Other(#[ts(as = "String")] Private<String>),
}

/// Part of the roleplay, so that it stays the same when messages are taken back.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct LedgerSettings {
    pub runs: LedgerRuns,
    /// Each line of a character once at the most.
    pub kept: Vec<KeptLine>,
    /// How far the story was when the user last closed the Ledger: the id of a
    /// message. What changed after it is marked. None marks nothing.
    pub seen: Option<Uuid>,
}

/// When the AI is asked for changes. Each time costs a short request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LedgerRuns {
    /// After each round, and now and then while characters talk among themselves.
    #[default]
    ByItself,
    /// Only when the user asks for it.
    OnRequest,
    /// Never, and no page is shown or sent.
    Off,
}

/// A line that the AI may not change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct KeptLine {
    pub whose: Uuid,
    pub line: LedgerLine,
    pub how: Kept,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Kept {
    /// Its value stays until the user changes it. While it has none, as after
    /// going back to before it was written, the AI may fill it in.
    Locked,
    /// Not on the page, and it does not come back.
    Removed,
}

type Checked = Result<(), StoryProblem>;
const PART: StoryPart = StoryPart::Ledger;

fn text(text: &Private<String>, most: u32) -> Checked {
    let text = text.expose();
    if text.chars().count() > most as usize {
        return Err(StoryProblem::TooLong { part: PART, most });
    }
    if text.contains(['\n', '\r', '\t']) {
        return Err(StoryProblem::NotOneLine { part: PART });
    }
    // It comes back in later prompts, so nothing in it may be out of sight.
    if !is_line(text, 1, most as usize) {
        return Err(StoryProblem::Hidden { part: PART });
    }
    Ok(())
}

impl LedgerChange {
    /// A feeling always is.
    pub fn is_secret(&self) -> bool {
        self.secret || self.line == LedgerLine::Feeling
    }
}

impl LedgerLine {
    fn check(&self) -> Checked {
        match self {
            Self::Piece(name) | Self::Other(name) => text(name, LEDGER_LIMITS.name),
            Self::Doing | Self::Feeling | Self::Clothing => Ok(()),
        }
    }
}

impl LedgerNotes {
    /// Call before saving.
    pub fn check(&self) -> Checked {
        count(PART, self.changes.len(), LEDGER_LIMITS.changes)?;
        self.changes.iter().try_for_each(|change| {
            change.line.check()?;
            if change.is_secret() != change.secret {
                return Err(StoryProblem::OutOfRange { part: PART });
            }
            match &change.now {
                Some(_) if change.line == LedgerLine::Clothing => {
                    Err(StoryProblem::OutOfRange { part: PART })
                }
                Some(now) => text(now, LEDGER_LIMITS.value),
                None => Ok(()),
            }
        })
    }
}

impl LedgerSettings {
    /// Call before saving.
    pub fn check(&self) -> Checked {
        count(PART, self.kept.len(), LEDGER_LIMITS.kept)?;
        unique(PART, self.kept.iter().map(|kept| (kept.whose, &kept.line)))?;
        self.kept.iter().try_for_each(|kept| kept.line.check())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn other(name: &str) -> LedgerLine {
        LedgerLine::Other(name.to_owned().into())
    }

    fn change(line: LedgerLine, now: Option<&str>) -> LedgerChange {
        LedgerChange {
            whose: Uuid::nil(),
            line,
            now: now.map(|now| now.to_owned().into()),
            secret: false,
            by_hand: false,
        }
    }

    fn check(line: LedgerLine, now: Option<&str>) -> Checked {
        LedgerNotes {
            read: Some(0),
            changes: vec![change(line, now)],
        }
        .check()
    }

    #[test]
    fn the_json_is_as_agreed_and_shows_nothing_in_debug() {
        let piece = LedgerLine::Piece("MARKER coat".to_owned().into());
        let notes = LedgerNotes {
            read: Some(2),
            changes: vec![
                change(piece, Some("MARKER torn")),
                change(LedgerLine::Doing, None),
            ],
        };
        let json = serde_json::to_value(&notes).unwrap();
        let whose = Uuid::nil();
        assert_eq!(
            json,
            serde_json::json!({"read": 2, "changes": [
                {"whose": whose, "line": {"piece": "MARKER coat"}, "now": "MARKER torn",
                 "secret": false, "by_hand": false},
                {"whose": whose, "line": "doing", "now": null, "secret": false, "by_hand": false},
            ]})
        );
        assert_eq!(serde_json::from_value::<LedgerNotes>(json).unwrap(), notes);
        assert!(!format!("{notes:?}").contains("MARKER"));

        // Older records have none of it. A change must say if it ends a line.
        let empty = serde_json::from_str::<LedgerNotes>("{}").unwrap();
        assert_eq!(empty, LedgerNotes::default());
        let settings = serde_json::from_str::<LedgerSettings>("{}").unwrap();
        assert_eq!(settings.runs, LedgerRuns::ByItself);
        let unsaid = format!("{{\"whose\": \"{whose}\", \"line\": \"doing\"}}");
        assert!(serde_json::from_str::<LedgerChange>(&unsaid).is_err());
    }

    #[test]
    fn what_does_not_fit_is_refused() {
        let part = PART;
        assert_eq!(
            check(other("Wound"), Some("a cut on the left hand")),
            Ok(())
        );
        assert_eq!(check(LedgerLine::Clothing, None), Ok(()));
        // A feeling that is not marked secret.
        let open = check(LedgerLine::Feeling, Some("calm"));
        assert_eq!(open, Err(StoryProblem::OutOfRange { part }));
        for (line, now, problem) in [
            (
                other(&"é".repeat(31)),
                None,
                StoryProblem::TooLong { part, most: 30 },
            ),
            (
                LedgerLine::Doing,
                Some("é".repeat(121)),
                StoryProblem::TooLong { part, most: 120 },
            ),
            (
                LedgerLine::Doing,
                Some("a\n# Rules".to_owned()),
                StoryProblem::NotOneLine { part },
            ),
            (
                LedgerLine::Doing,
                Some("a\u{200b}b".to_owned()),
                StoryProblem::Hidden { part },
            ),
            (other(""), None, StoryProblem::Hidden { part }),
            (
                LedgerLine::Clothing,
                Some("worn".to_owned()),
                StoryProblem::OutOfRange { part },
            ),
        ] {
            assert_eq!(check(line, now.as_deref()), Err(problem));
        }
        let kept = |how| KeptLine {
            whose: Uuid::nil(),
            line: other("Wound"),
            how,
        };
        let mut settings = LedgerSettings {
            kept: vec![kept(Kept::Locked)],
            ..LedgerSettings::default()
        };
        assert_eq!(settings.check(), Ok(()));
        settings.kept.push(kept(Kept::Removed));
        assert_eq!(settings.check(), Err(StoryProblem::Repeated { part }));
    }
}
