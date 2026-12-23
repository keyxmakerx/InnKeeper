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

use std::fmt;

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
    /// The most that a number can be.
    pub number: u32,
    /// Changes in one message.
    pub changes: u32,
    /// Locked and removed lines in one roleplay.
    pub kept: u32,
    /// Lines in one roleplay that hold from the start.
    pub starts: u32,
    /// Outfits of one character.
    pub outfits: u32,
}

pub const LEDGER_LIMITS: LedgerLimits = LedgerLimits {
    lines: 12,
    pieces: 12,
    name: 30,
    value: 120,
    number: 9_999,
    changes: 200,
    kept: 1_000,
    starts: 2_000,
    outfits: 30,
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
    pub now: Option<LedgerValue>,
    /// Only they themselves and the narrator know it, whoever else was there.
    /// Never left out of the data, or everyone who was there would be told. Read
    /// it with [`is_secret`](Self::is_secret).
    pub secret: bool,
    /// The user wrote it. It stays when the text of the message is edited.
    #[serde(default)]
    pub by_hand: bool,
}

/// What a line says. Only a line of the kind [`LedgerLine::Other`] can be a number.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum LedgerValue {
    Words(#[ts(as = "String")] Private<String>),
    /// Such as health at 30 of 50.
    Number(LedgerNumber),
    /// So much more or less than before. The engine works out the sum by going
    /// through the branch, and keeps it between 0 and the most.
    Step(LedgerStep),
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct LedgerNumber {
    pub now: u32,
    pub most: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct LedgerStep {
    pub by: i32,
}

/// Names a line on a page. Upper and lower case do not matter in a name.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LedgerLine {
    /// What they are doing. On every page, even if it is not known.
    Doing,
    /// Where they are on their way to: the name of a place. It ends when they
    /// arrive or turn back. The map lets them walk there.
    Heading,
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
    /// What was so before the first message, copied from each character's
    /// [`LedgerStart`] when they join the cast. Changing the character later
    /// does not change the story. Whoever meets them sees what is not secret.
    pub starts: Vec<LedgerChange>,
    /// How far the story was when the user last closed the Ledger: the id of a
    /// message. What changed after it is marked. None marks nothing.
    pub seen: Option<Uuid>,
}

/// The page a character brings into a new story, and what they can wear. Part of
/// the character.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct LedgerStart {
    pub lines: Vec<StartLine>,
    pub outfits: Vec<Outfit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct StartLine {
    /// Not all clothing together, and once at the most.
    pub line: LedgerLine,
    /// Not a step.
    pub now: LedgerValue,
    /// As in a [`LedgerChange`]. Never left out of the data.
    pub secret: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Outfit {
    /// Stays the same when it is renamed.
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub pieces: Vec<Worn>,
}

/// One piece of an outfit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Worn {
    #[ts(as = "String")]
    pub name: Private<String>,
    /// Such as "worn" or "open".
    #[ts(as = "String")]
    pub state: Private<String>,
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

impl From<&str> for LedgerValue {
    fn from(words: &str) -> Self {
        Self::Words(words.to_owned().into())
    }
}

/// How hurt somebody is, is private too.
impl fmt::Debug for LedgerValue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("LedgerValue(…)")
    }
}

impl LedgerValue {
    fn check(&self, line: &LedgerLine) -> Checked {
        let most = LEDGER_LIMITS.number;
        let fits = match self {
            Self::Words(words) => {
                text(words, LEDGER_LIMITS.value)?;
                *line != LedgerLine::Clothing
            }
            Self::Number(number) => {
                (1..=most).contains(&number.most) && number.now <= number.most && is_other(line)
            }
            Self::Step(step) => (1..=most).contains(&step.by.unsigned_abs()) && is_other(line),
        };
        if fits {
            Ok(())
        } else {
            Err(StoryProblem::OutOfRange { part: PART })
        }
    }
}

fn is_other(line: &LedgerLine) -> bool {
    matches!(line, LedgerLine::Other(_))
}

impl LedgerChange {
    /// A feeling always is.
    pub fn is_secret(&self) -> bool {
        self.secret || self.line == LedgerLine::Feeling
    }

    fn check(&self) -> Checked {
        self.line.check()?;
        if self.is_secret() != self.secret {
            return Err(StoryProblem::OutOfRange { part: PART });
        }
        let mut now = self.now.iter();
        now.try_for_each(|now| now.check(&self.line))
    }

    /// For one that holds from the start.
    fn check_start(&self) -> Checked {
        match self.now {
            None | Some(LedgerValue::Step(_)) => Err(StoryProblem::OutOfRange { part: PART }),
            _ => self.check(),
        }
    }
}

impl LedgerLine {
    fn check(&self) -> Checked {
        match self {
            Self::Piece(name) | Self::Other(name) => text(name, LEDGER_LIMITS.name),
            Self::Doing | Self::Heading | Self::Feeling | Self::Clothing => Ok(()),
        }
    }
}

impl LedgerNotes {
    /// Call before saving.
    pub fn check(&self) -> Checked {
        count(PART, self.changes.len(), LEDGER_LIMITS.changes)?;
        self.changes.iter().try_for_each(LedgerChange::check)
    }
}

impl LedgerSettings {
    /// Call before saving.
    pub fn check(&self) -> Checked {
        count(PART, self.kept.len(), LEDGER_LIMITS.kept)?;
        unique(PART, self.kept.iter().map(|kept| (kept.whose, &kept.line)))?;
        self.kept.iter().try_for_each(|kept| kept.line.check())?;
        count(PART, self.starts.len(), LEDGER_LIMITS.starts)?;
        unique(PART, self.starts.iter().map(|one| (one.whose, &one.line)))?;
        self.starts.iter().try_for_each(LedgerChange::check_start)
    }
}

impl LedgerStart {
    pub fn is_empty(&self) -> bool {
        self.lines.is_empty() && self.outfits.is_empty()
    }

    /// For whoever holds it, before saving.
    pub(crate) fn check(&self) -> Checked {
        let is_piece = |one: &&StartLine| matches!(one.line, LedgerLine::Piece(_));
        let pieces = self.lines.iter().filter(is_piece).count();
        count(PART, pieces, LEDGER_LIMITS.pieces)?;
        // Together they are one line.
        let lines = self.lines.len() - pieces + usize::from(pieces > 0);
        count(PART, lines, LEDGER_LIMITS.lines)?;
        unique(PART, self.lines.iter().map(|one| &one.line))?;
        for StartLine { line, now, secret } in &self.lines {
            let change = LedgerChange {
                whose: Uuid::nil(),
                line: line.clone(),
                now: Some(now.clone()),
                secret: *secret,
                by_hand: true,
            };
            change.check_start()?;
        }
        count(PART, self.outfits.len(), LEDGER_LIMITS.outfits)?;
        unique(PART, self.outfits.iter().map(|outfit| outfit.id))?;
        for outfit in &self.outfits {
            text(&outfit.name, LEDGER_LIMITS.name)?;
            count(PART, outfit.pieces.len(), LEDGER_LIMITS.pieces)?;
            unique(PART, outfit.pieces.iter().map(|piece| &piece.name))?;
            for piece in &outfit.pieces {
                text(&piece.name, LEDGER_LIMITS.name)?;
                text(&piece.state, LEDGER_LIMITS.value)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn other(name: &str) -> LedgerLine {
        LedgerLine::Other(name.to_owned().into())
    }

    fn change(line: LedgerLine, now: Option<&str>) -> LedgerChange {
        LedgerChange {
            whose: Uuid::nil(),
            line,
            now: now.map(LedgerValue::from),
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
        let number = |line: LedgerLine, now: serde_json::Value| {
            let mut change = change(line, None);
            change.now = Some(serde_json::from_value(now).unwrap());
            let changes = vec![change];
            LedgerNotes {
                read: None,
                changes,
            }
            .check()
        };
        let health = || other("Health");
        for fits in [
            json!({"now": 0, "most": 9_999}),
            json!({"now": 50, "most": 50}),
            json!({"by": -9_999}),
        ] {
            assert_eq!(number(health(), fits), Ok(()));
        }
        for (line, now) in [
            (health(), json!({"now": 51, "most": 50})),
            (health(), json!({"now": 0, "most": 0})),
            (health(), json!({"now": 0, "most": 10_000})),
            (health(), json!({"by": 0})),
            (health(), json!({"by": i32::MIN})),
            (LedgerLine::Doing, json!({"by": 1})),
            (
                LedgerLine::Piece("coat".to_owned().into()),
                json!({"now": 1, "most": 2}),
            ),
        ] {
            assert_eq!(number(line, now), Err(StoryProblem::OutOfRange { part }));
        }
        for unknown in [json!({"by": 1, "MARKER": 2}), json!({"now": 1}), json!(3)] {
            let refused = serde_json::from_value::<LedgerValue>(unknown).unwrap_err();
            assert!(!refused.to_string().contains("MARKER"));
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

    #[test]
    fn a_starting_page_holds_only_what_can_stand_on_one() {
        let start = |lines: serde_json::Value| -> LedgerStart {
            serde_json::from_value(json!({"lines": lines})).unwrap()
        };
        let whole = start(json!([
            {"line": "doing", "now": "resting", "secret": false},
            {"line": {"piece": "coat"}, "now": "worn", "secret": false},
            {"line": {"other": "Health"}, "now": {"now": 50, "most": 50}, "secret": true},
        ]));
        assert_eq!(whole.check(), Ok(()));
        let problem = Err(StoryProblem::OutOfRange { part: PART });
        for wrong in [
            json!({"line": {"other": "Health"}, "now": {"by": 5}, "secret": false}),
            json!({"line": "clothing", "now": "worn", "secret": false}),
            json!({"line": "feeling", "now": "calm", "secret": false}),
        ] {
            assert_eq!(start(json!([wrong])).check(), problem);
        }
        let line =
            |n: usize| json!({"line": {"other": format!("L{n}")}, "now": "a", "secret": false});
        assert_eq!(start((0..12).map(line).collect()).check(), Ok(()));
        let most = LEDGER_LIMITS.lines;
        let too_many = Err(StoryProblem::TooMany { part: PART, most });
        assert_eq!(start((0..13).map(line).collect()).check(), too_many);
        let twice = start(json!([line(1), line(1)])).check();
        assert_eq!(twice, Err(StoryProblem::Repeated { part: PART }));

        let mut settings = LedgerSettings::default();
        settings
            .starts
            .push(change(LedgerLine::Doing, Some("resting")));
        assert_eq!(settings.check(), Ok(()));
        settings.starts.push(change(other("Wound"), None));
        assert_eq!(settings.check(), problem);
    }

    #[test]
    fn an_outfit_is_a_name_and_pieces() {
        let outfit = |name: &str, pieces: &[&str]| Outfit {
            id: Uuid::nil(),
            name: name.to_owned().into(),
            pieces: pieces
                .iter()
                .map(|piece| Worn {
                    name: (*piece).to_owned().into(),
                    state: "worn".to_owned().into(),
                })
                .collect(),
        };
        let check = |outfits: Vec<Outfit>| {
            let lines = Vec::new();
            LedgerStart { lines, outfits }.check()
        };
        assert_eq!(check(vec![outfit("Travel", &["coat", "boots"])]), Ok(()));
        let repeated = Err(StoryProblem::Repeated { part: PART });
        assert_eq!(check(vec![outfit("Travel", &["coat", "coat"])]), repeated);
        assert_eq!(check(vec![outfit("A", &[]), outfit("B", &[])]), repeated);
        assert!(check(vec![outfit("", &[])]).is_err());
        assert!(check(vec![outfit("A\nB", &[])]).is_err());
    }
}
