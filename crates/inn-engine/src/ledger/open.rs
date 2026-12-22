//! What of the Ledger may leave the host of a story that several people play.
//!
//! Each change is built anew from a list of fields, so a field that is added
//! later stays at home until somebody puts it here. Two things never have a
//! field: which lines the user removed or locked, and how far they have read.

use std::collections::{BTreeSet, HashMap};

use inn_protocol::{LedgerChange, LedgerNotes, LedgerRuns, LedgerSettings, SavedMessage};
use uuid::Uuid;

use super::page::{Key, LedgerReader, Secrets};
use super::{Ledger, LedgerMessage};

/// One change that counts, and what may be said of it.
struct Fact<'a> {
    /// The position of its message.
    at: usize,
    change: &'a LedgerChange,
    key: Key,
    is_secret: bool,
    /// The user opened a line that was secret.
    opens: bool,
}

fn open(messages: &[SavedMessage], settings: &LedgerSettings) -> Ledger {
    let mut ledger = Ledger::new(settings.clone());
    if settings.runs != LedgerRuns::Off {
        ledger.set_chat(0, messages.iter().map(Into::into).collect());
    }
    ledger
}

impl Ledger {
    fn facts(&self) -> Vec<Fact<'_>> {
        let mut secrets: HashMap<Uuid, Secrets> = HashMap::new();
        for start in &self.settings.starts {
            secrets.entry(start.whose).or_default().next(start);
        }
        let mut facts = Vec::new();
        for (at, message) in self.messages.iter().enumerate() {
            for change in message.changes() {
                let key = Key::from(&change.line);
                let secrets = secrets.entry(change.whose).or_default();
                let was_secret = secrets.has(&key);
                let is_secret = secrets.next(change);
                facts.push(Fact {
                    at,
                    change,
                    is_secret,
                    opens: was_secret && !is_secret,
                    key,
                });
            }
        }
        facts.retain(|fact| !self.is_removed(fact.change.whose, &fact.key));
        facts
    }

    /// One for each message, with the facts that pass.
    fn notes_of<'a>(
        messages: &[SavedMessage],
        facts: impl Iterator<Item = &'a Fact<'a>>,
    ) -> Vec<LedgerNotes> {
        // The same for every message of the story: that nothing is there must not
        // look different from something that stayed at home.
        let empty = |message: &SavedMessage| LedgerNotes {
            read: LedgerMessage::from(message)
                .is_story()
                .then_some(message.revision),
            changes: Vec::new(),
        };
        let mut notes: Vec<LedgerNotes> = messages.iter().map(empty).collect();
        for fact in facts {
            notes[fact.at].changes.push(LedgerChange {
                whose: fact.change.whose,
                line: fact.change.line.clone(),
                now: fact.change.now.clone(),
                secret: fact.is_secret,
                by_hand: false,
            });
        }
        notes
    }
}

/// What everybody in the story may get, one entry for each message of the branch.
///
/// A line that is secret is out from there on, its end too. If the user made it
/// secret, it is out from the beginning, as for those who had read it. So send
/// earlier messages again if their entry has changed.
pub(crate) fn open_notes(messages: &[SavedMessage], settings: &LedgerSettings) -> Vec<LedgerNotes> {
    let ledger = open(messages, settings);
    let facts = ledger.facts();
    let open = facts.iter().enumerate().filter(|(n, fact)| {
        let is_taken_back = || {
            facts[n + 1..].iter().any(|later| {
                later.is_secret
                    && later.change.by_hand
                    && later.change.whose == fact.change.whose
                    && later.key.covers(&fact.key)
            })
        };
        !fact.is_secret && !is_taken_back()
    });
    Ledger::notes_of(messages, open.map(|(_, fact)| fact))
}

/// What only this persona's player may get besides: its secret lines.
///
/// A secret line that the user has opened since is here once more, marked as
/// written by hand, so that the player's page does not go on calling it secret.
pub(crate) fn own_notes(
    messages: &[SavedMessage],
    settings: &LedgerSettings,
    persona: Uuid,
) -> Vec<LedgerNotes> {
    let ledger = open(messages, settings);
    let facts = ledger.facts();
    let own = facts
        .iter()
        .filter(|fact| fact.change.whose == persona && (fact.is_secret || fact.opens));
    let mut notes = Ledger::notes_of(messages, own);
    for change in notes.iter_mut().flat_map(|notes| &mut notes.changes) {
        change.by_hand = !change.secret;
    }
    notes
}

/// Everybody's open lines as they stand after these messages, for a story that is
/// opened to others in the middle. Each has its value, never a step.
pub(crate) fn open_starts(
    messages: &[SavedMessage],
    settings: &LedgerSettings,
) -> Vec<LedgerChange> {
    if settings.runs == LedgerRuns::Off {
        return Vec::new();
    }
    let ledger = open(messages, settings);
    let changes = ledger.messages.iter().flat_map(LedgerMessage::changes);
    let people: BTreeSet<Uuid> = settings
        .starts
        .iter()
        .chain(changes)
        .map(|change| change.whose)
        .collect();
    let mut starts = Vec::new();
    for whose in people {
        let narrator = [LedgerReader::Narrator];
        let (views, secrets) = ledger.known(whose, &narrator, ledger.messages.len());
        let lines = views.iter().flat_map(|view| view.iter());
        let open = lines.filter(|(key, _)| !secrets.has(key));
        starts.extend(open.map(|(_, entry)| LedgerChange {
            whose,
            line: entry.change.line.clone(),
            now: Some(entry.now.into()),
            secret: false,
            by_hand: true,
        }));
    }
    starts
}

#[cfg(test)]
mod tests {
    use inn_protocol::{
        Kept, KeptLine, LedgerLine, LedgerNumber, LedgerStep, LedgerValue, Present, Private,
    };
    use serde_json::json;

    use super::*;

    const ROBIN: Uuid = Uuid::from_u128(1);
    const MARA: Uuid = Uuid::from_u128(2);

    fn other(name: &str) -> LedgerLine {
        LedgerLine::Other(name.to_owned().into())
    }

    fn change(whose: Uuid, line: LedgerLine, now: Option<&str>) -> LedgerChange {
        LedgerChange {
            whose,
            line,
            now: now.map(LedgerValue::from),
            secret: false,
            by_hand: false,
        }
    }

    fn secret(change: LedgerChange) -> LedgerChange {
        LedgerChange {
            secret: true,
            ..change
        }
    }

    fn by_hand(change: LedgerChange) -> LedgerChange {
        LedgerChange {
            by_hand: true,
            ..change
        }
    }

    /// One message for each list of changes.
    fn story(changes: Vec<Vec<LedgerChange>>) -> Vec<SavedMessage> {
        let message = |(n, changes): (usize, Vec<LedgerChange>)| {
            let id = Uuid::from_u128(100 + n as u128);
            let mut message: SavedMessage = serde_json::from_value(json!({
                "id": id, "after": null, "written": 0, "from": "narrator", "text": "Rain.",
                "revision": 3, "hidden": false, "out_of_character": null,
                "present": Present::Known(vec![ROBIN, MARA]),
            }))
            .unwrap();
            message.ledger = LedgerNotes {
                read: Some(3),
                changes,
            };
            message
        };
        changes.into_iter().enumerate().map(message).collect()
    }

    fn sent(messages: &[SavedMessage], settings: &LedgerSettings) -> Vec<Vec<LedgerChange>> {
        let notes = open_notes(messages, settings);
        assert_eq!(notes.len(), messages.len());
        notes.into_iter().map(|notes| notes.changes).collect()
    }

    fn plain() -> LedgerSettings {
        LedgerSettings::default()
    }

    #[test]
    fn open_lines_go_out_and_secret_ones_stay() {
        let doing = change(MARA, LedgerLine::Doing, Some("reading"));
        let coat = change(
            MARA,
            LedgerLine::Piece("coat".to_owned().into()),
            Some("worn"),
        );
        let messages = story(vec![
            vec![
                doing.clone(),
                secret(change(MARA, other("MARKER"), Some("MARKER"))),
                secret(change(MARA, LedgerLine::Feeling, Some("MARKER"))),
            ],
            vec![
                coat.clone(),
                secret(change(MARA, LedgerLine::Doing, Some("MARKER"))),
                secret(change(MARA, LedgerLine::Heading, Some("MARKER"))),
            ],
            // The AI forgot that the line is secret. Its end tells its name too.
            vec![change(MARA, other("marker"), Some("MARKER"))],
            vec![change(MARA, other("Marker"), None)],
        ]);
        assert_eq!(
            sent(&messages, &plain()),
            [vec![doing.clone()], vec![coat.clone()], vec![], vec![]]
        );
        let starts = open_starts(&messages[..1], &plain());
        assert_eq!(starts, [by_hand(doing)]);
        // Now what she does is secret, and the older value is not true any more.
        assert_eq!(open_starts(&messages, &plain()), [by_hand(coat)]);
    }

    #[test]
    fn nothing_tells_that_something_stayed_at_home() {
        let line = || secret(change(MARA, other("Letter"), Some("hidden")));
        let settings = LedgerSettings {
            kept: vec![KeptLine {
                whose: MARA,
                line: other("Scar"),
                how: Kept::Removed,
            }],
            ..plain()
        };
        let scar = change(MARA, other("scar"), Some("old"));
        let mut with = story(vec![vec![line()], vec![scar], vec![]]);
        let mut without = story(vec![vec![], vec![], vec![]]);
        // Not read yet, or read before an edit.
        without[0].ledger.read = None;
        without[1].ledger.read = Some(1);
        with[2].ledger.changes = vec![change(MARA, LedgerLine::Doing, Some("old news"))];
        with[2].ledger.read = Some(2);
        assert_eq!(open_notes(&with, &settings), open_notes(&without, &plain()));
        assert!(open_starts(&with, &settings).is_empty());
    }

    #[test]
    fn what_is_no_part_of_the_story_sends_nothing() {
        let line = || vec![change(MARA, LedgerLine::Doing, Some("MARKER"))];
        let mut messages = story(vec![line(), line(), line()]);
        messages[0].hidden = true;
        messages[1].out_of_character =
            Some(serde_json::from_value(json!({"reader": "everyone"})).unwrap());
        messages[2].text = Private::default();
        let notes = open_notes(&messages, &plain());
        assert!(notes.iter().all(|notes| *notes == LedgerNotes::default()));
        assert!(open_starts(&messages, &plain()).is_empty());
        let off = LedgerSettings {
            runs: LedgerRuns::Off,
            starts: line(),
            ..plain()
        };
        let messages = story(vec![line()]);
        assert_eq!(sent(&messages, &off), [vec![]]);
        assert!(open_starts(&messages, &off).is_empty());
        assert_eq!(own_notes(&messages, &off, MARA)[0].changes, []);
    }

    #[test]
    fn what_the_user_makes_secret_is_taken_back_everywhere() {
        let key = || change(MARA, other("Carries"), Some("a key"));
        let hush = by_hand(secret(change(MARA, other("carries"), Some("a key"))));
        let robin = change(ROBIN, other("Carries"), Some("a lamp"));
        let mut messages = story(vec![vec![key(), robin.clone()], vec![hush], vec![]]);
        assert_eq!(
            sent(&messages, &plain()),
            [vec![robin.clone()], vec![], vec![]]
        );
        // When the AI does it, those who read the old value keep it.
        messages[1].ledger.changes[0].by_hand = false;
        assert_eq!(
            sent(&messages, &plain()),
            [vec![key(), robin], vec![], vec![]]
        );
        // The user opens it again.
        messages[2].ledger.changes = vec![by_hand(key())];
        assert_eq!(sent(&messages, &plain())[2], [key()]);
        assert!(open_starts(&messages, &plain()).contains(&by_hand(key())));
    }

    #[test]
    fn a_secret_from_the_start_stays_secret() {
        let settings = LedgerSettings {
            starts: vec![
                by_hand(secret(change(MARA, other("Curse"), Some("MARKER")))),
                by_hand(change(MARA, other("Limp"), Some("left leg"))),
            ],
            ..plain()
        };
        let messages = story(vec![vec![change(MARA, other("curse"), Some("MARKER"))]]);
        assert_eq!(sent(&messages, &settings), [vec![]]);
        assert_eq!(open_starts(&messages, &settings), settings.starts[1..]);
    }

    #[test]
    fn a_number_starts_with_its_sum() {
        let health = |now| LedgerChange {
            now: Some(now),
            ..change(MARA, other("Health"), None)
        };
        let step = LedgerValue::Step(LedgerStep { by: -10 });
        let full = LedgerValue::Number(LedgerNumber { now: 50, most: 50 });
        let settings = LedgerSettings {
            starts: vec![by_hand(health(full))],
            ..plain()
        };
        let messages = story(vec![vec![health(step.clone())]]);
        let left = LedgerValue::Number(LedgerNumber { now: 40, most: 50 });
        assert_eq!(open_starts(&messages, &settings), [by_hand(health(left))]);
        assert_eq!(sent(&messages, &settings), [vec![health(step)]]);
    }

    #[test]
    fn a_player_gets_the_secret_lines_of_their_own_persona_alone() {
        let own = secret(change(ROBIN, other("Carries"), Some("a ring")));
        let feels = secret(change(ROBIN, LedgerLine::Feeling, Some("calm")));
        let messages = story(vec![
            vec![
                own.clone(),
                feels.clone(),
                secret(change(MARA, other("MARKER"), Some("MARKER"))),
                change(ROBIN, LedgerLine::Doing, Some("open")),
            ],
            vec![change(ROBIN, other("Carries"), Some("two rings"))],
            vec![by_hand(change(ROBIN, other("Carries"), Some("a ring")))],
        ]);
        let notes = own_notes(&messages, &plain(), ROBIN);
        let changes: Vec<_> = notes.into_iter().map(|notes| notes.changes).collect();
        let two = secret(change(ROBIN, other("Carries"), Some("two rings")));
        let opened = by_hand(change(ROBIN, other("Carries"), Some("a ring")));
        assert_eq!(changes, [vec![own, feels], vec![two], vec![opened]]);
    }
}
