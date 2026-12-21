//! The public library: what people publish and what others browse.
//!
//! This is the only place where the server can read something a user wrote, and
//! only because they chose to publish it. Every type a browser sends refuses
//! fields it does not know, so nothing private can ride along unnoticed.
//!
//! Types that hold text have no `Debug`, so they cannot be written to a log.

use std::{collections::HashSet, hash::Hash};

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use unicode_normalization::is_nfkc;
use uuid::Uuid;

use crate::text::{is_line, is_tag, is_text};

pub const MAX_NAME: usize = 100;
pub const MAX_SUMMARY: usize = 300;
pub const MAX_NOTE: usize = 500;
pub const MAX_TAGS: usize = 12;
pub const MAX_TAG: usize = 30;
pub const MAX_PICTURES: usize = 300;
pub const MAX_PEN_NAME: usize = 40;
/// Everyone in an explicit item is at least this old.
pub const ADULT: u16 = 18;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LibraryKind {
    Character,
    Lorebook,
    Scene,
}

/// A pen name. The account behind it is known to its owner and the admin only.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Creator {
    pub id: Uuid,
    pub name: String,
}

/// One line of the catalogue. Browsers keep the whole catalogue and search it
/// themselves, so keep this small.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CatalogueEntry {
    pub id: Uuid,
    pub kind: LibraryKind,
    pub name: String,
    pub summary: String,
    pub tags: Vec<String>,
    /// The browser hides these until the reader opts in, and never tells the
    /// server about that choice.
    pub explicit: bool,
    pub creator: Creator,
    /// Starts at 1 and rises by one with each update.
    pub revision: u32,
    pub picture: Option<Uuid>,
}

/// What changed in the catalogue, oldest change first. Following a creator or
/// an item is a comparison the browser makes with this.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CataloguePage {
    /// New and changed entries. Each replaces the one with the same id.
    pub entries: Vec<CatalogueEntry>,
    /// Items that are no longer in the library.
    pub gone: Vec<Uuid>,
    /// Pass back as `since` to continue. None at the end.
    #[ts(type = "number | null")]
    pub next: Option<u64>,
    /// The highest change number there is. Ask from here next time. If it is
    /// lower than one seen before, the server was restored from a backup and
    /// the browser must download the catalogue again.
    #[ts(type = "number")]
    pub latest: u64,
}

/// Names an item. Sent in a body, because addresses end up in proxy logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct LibraryId {
    pub id: Uuid,
}

/// One update of an item. Only the newest text is kept, so taking something out
/// of an item removes it from the server.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Revision {
    pub number: u32,
    pub note: String,
    /// Seconds since 1970, rounded down to the day.
    #[ts(type = "number")]
    pub day: i64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LibraryItem {
    pub entry: CatalogueEntry,
    /// `story` names them by their position in this list.
    pub pictures: Vec<Uuid>,
    pub story: PublicStory,
    /// Oldest first.
    pub revisions: Vec<Revision>,
}

/// Publishes a new item, or a new revision of one.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Publish {
    /// None for a new item, which gets its id from the server. A private record
    /// id must never be used here, because it would link the two.
    pub update: Option<PublishUpdate>,
    /// One of the user's own pen names. An item cannot move to another one, nor
    /// change its kind.
    pub creator: Uuid,
    pub kind: LibraryKind,
    pub name: String,
    pub summary: String,
    /// Lower case, without repeats.
    pub tags: Vec<String>,
    pub explicit: bool,
    /// Uploaded before. `picture` and `story` name them by their position in
    /// this list.
    pub pictures: Vec<Uuid>,
    /// The main picture, shown in the catalogue.
    pub picture: Option<u16>,
    /// What changed. May be empty.
    pub note: String,
    pub story: PublicStory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublishUpdate {
    pub id: Uuid,
    /// The revision being replaced. A mismatch is a conflict.
    pub base_revision: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Published {
    pub id: Uuid,
    pub revision: u32,
}

/// The readable content of an item.
///
/// A stand-in until the public form of pieces and scenes exists in `story.rs`.
/// The server relies only on [`PublicStory::check`].
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicStory {
    pub pieces: Vec<PublicPiece>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicPiece {
    pub name: String,
    /// Whether this is someone, who then needs an age in an explicit item.
    pub character: bool,
    pub age: Option<u16>,
    pub picture: Option<u16>,
    pub sections: Vec<PublicSection>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicSection {
    pub title: String,
    pub text: String,
    /// Only the narrator may know this. Readers are warned before they see it.
    pub spoiler: bool,
}

impl PublicStory {
    /// Whether the text, the amounts and the ages are acceptable. `pictures` is
    /// how many are published with it.
    pub fn check(&self, explicit: bool, pictures: usize) -> bool {
        const PIECES: usize = 1000;
        const SECTIONS: usize = 100;
        const TEXT: usize = 100_000;
        !self.pieces.is_empty()
            && self.pieces.len() <= PIECES
            && self.pieces.iter().all(|piece| {
                is_line(&piece.name, 1, MAX_NAME)
                    && piece.picture.is_none_or(|at| usize::from(at) < pictures)
                    && (!explicit || !piece.character || piece.age.is_some_and(|age| age >= ADULT))
                    && piece.sections.len() <= SECTIONS
                    && piece.sections.iter().all(|section| {
                        is_line(&section.title, 0, MAX_NAME) && is_text(&section.text, TEXT)
                    })
            })
    }
}

impl Publish {
    /// Whether the server accepts this, apart from who sends it. The browser can
    /// ask the same before sending. Text is never corrected: what the user saw
    /// on the confirmation screen is what gets published, or nothing is.
    pub fn check(&self) -> bool {
        is_line(&self.name, 1, MAX_NAME)
            && is_line(&self.summary, 0, MAX_SUMMARY)
            && is_text(&self.note, MAX_NOTE)
            && self.tags.len() <= MAX_TAGS
            && self.tags.iter().all(|tag| is_tag(tag, MAX_TAG))
            && no_repeats(&self.tags)
            && self.pictures.len() <= MAX_PICTURES
            && no_repeats(&self.pictures)
            && self
                .picture
                .is_none_or(|at| usize::from(at) < self.pictures.len())
            && self.story.check(self.explicit, self.pictures.len())
    }
}

/// An uploaded picture, which nobody else sees until an item uses it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LibraryPicture {
    pub id: Uuid,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct NewPenName {
    pub name: String,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RenamePenName {
    pub id: Uuid,
    pub name: String,
}

/// Fixed reasons and no free text, so that nobody pastes a private chat into a
/// report. Also used when the admin takes something down.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ReportReason {
    /// Sexual content involving someone under 18.
    Minors,
    /// Explicit, but not marked as such.
    NotMarkedExplicit,
    /// Shows a real person's private details or likeness.
    PrivatePerson,
    /// Somebody else's work.
    Copied,
    Illegal,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Report {
    pub id: Uuid,
    pub reason: ReportReason,
}

/// Tells a creator that the admin removed one of their items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TakenDown {
    pub id: Uuid,
    pub reason: ReportReason,
    /// Seconds since 1970, rounded down to the day.
    #[ts(type = "number")]
    pub day: i64,
}

/// What the signed-in user has in the library.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MyLibrary {
    pub creators: Vec<Creator>,
    pub items: Vec<CatalogueEntry>,
    pub taken_down: Vec<TakenDown>,
    /// Uploaded and not published. Deleted after a day, or when discarded.
    pub unused_pictures: Vec<Uuid>,
    /// The admin has stopped this account from publishing.
    pub stopped: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReasonCount {
    pub reason: ReportReason,
    pub count: u32,
}

/// For the admin: an item that people reported. Who reported it is not stored.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReportedItem {
    pub entry: CatalogueEntry,
    /// The account behind the pen name.
    pub account: Uuid,
    pub stopped: bool,
    pub reasons: Vec<ReasonCount>,
}

fn no_repeats<T: Eq + Hash>(list: &[T]) -> bool {
    let mut seen = HashSet::new();
    list.iter().all(|one| seen.insert(one))
}

/// What makes two pen names the same: letters and digits, whatever their case.
/// None if the name is not acceptable.
///
/// It refuses letters in unusual forms, such as full width, and Latin, Greek and
/// Cyrillic letters in one name, because those are ways to copy a name without
/// anyone seeing it. Names within one script can still look alike, and so can a
/// name written wholly in another script.
pub fn pen_name_key(name: &str) -> Option<String> {
    let allowed = |c: char| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '\'');
    if !is_line(name, 2, MAX_PEN_NAME)
        || !name.chars().all(allowed)
        || !is_nfkc(name)
        || mixes_scripts(name)
    {
        return None;
    }
    let key: String = name
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    (key.chars().count() >= 2).then_some(key)
}

fn mixes_scripts(name: &str) -> bool {
    let mut scripts = name.chars().filter_map(|c| match c {
        'a'..='z'
        | 'A'..='Z'
        | '\u{c0}'..='\u{2af}'
        | '\u{1e00}'..='\u{1eff}'
        | '\u{2c60}'..='\u{2c7f}'
        | '\u{a722}'..='\u{a7ff}'
        | '\u{ab30}'..='\u{ab64}' => Some('L'),
        '\u{370}'..='\u{3ff}' | '\u{1f00}'..='\u{1fff}' => Some('G'),
        '\u{400}'..='\u{52f}' | '\u{1c80}'..='\u{1c8f}' | '\u{a640}'..='\u{a69f}' => Some('C'),
        _ => None,
    });
    let first = scripts.next();
    scripts.any(|script| Some(script) != first)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn publish() -> Publish {
        Publish {
            update: None,
            creator: Uuid::nil(),
            kind: LibraryKind::Character,
            name: "Wren the baker".into(),
            summary: "Knows everyone in town.".into(),
            tags: vec!["slice of life".into(), "cosy".into()],
            explicit: false,
            pictures: Vec::new(),
            picture: None,
            note: String::new(),
            story: PublicStory {
                pieces: vec![PublicPiece {
                    name: "Wren".into(),
                    character: true,
                    age: None,
                    picture: None,
                    sections: vec![PublicSection {
                        title: "Looks".into(),
                        text: "Flour on both sleeves.\n\tAlways.".into(),
                        spoiler: false,
                    }],
                }],
            },
        }
    }

    #[test]
    fn everyone_in_an_explicit_item_is_a_stated_adult() {
        let mut item = publish();
        assert!(item.check());
        item.explicit = true;
        for (age, accepted) in [
            (None, false),
            (Some(17), false),
            (Some(18), true),
            (Some(340), true),
        ] {
            item.story.pieces[0].age = age;
            assert_eq!(item.check(), accepted, "{age:?}");
        }
        let mut second = item.story.pieces[0].clone();
        second.age = None;
        item.story.pieces.push(second);
        assert!(!item.check(), "one without an age is enough to refuse");
        item.story.pieces[1].character = false;
        assert!(item.check(), "a place needs no age");
    }

    #[test]
    fn hidden_characters_are_refused_everywhere() {
        let places: [fn(&mut Publish) -> &mut String; 6] = [
            |p| &mut p.name,
            |p| &mut p.summary,
            |p| &mut p.note,
            |p| &mut p.story.pieces[0].name,
            |p| &mut p.story.pieces[0].sections[0].title,
            |p| &mut p.story.pieces[0].sections[0].text,
        ];
        for (at, place) in places.iter().enumerate() {
            for hidden in ['\0', '\u{200b}', '\u{202e}', '\u{e0041}', '\u{feff}'] {
                let mut item = publish();
                *place(&mut item) = format!("a{hidden}b");
                assert!(!item.check(), "place {at}, {hidden:?}");
            }
            let mut item = publish();
            *place(&mut item) = "👩\u{200d}🚀 می\u{200c}خواهم".into();
            assert!(item.check(), "place {at} refused ordinary text");
        }
    }

    #[test]
    fn tags_have_one_spelling() {
        let mut item = publish();
        for bad in [
            "",
            "Cosy",
            " cosy",
            "cosy ",
            "slow  burn",
            "a-",
            "a/b",
            "#cosy",
        ] {
            item.tags = vec![bad.into()];
            assert!(!item.check(), "{bad:?}");
        }
        item.tags = vec!["cosy".into(), "cosy".into()];
        assert!(!item.check(), "a repeat");
        item.tags = vec!["slow-burn".into(), "été".into(), "1920s".into()];
        assert!(item.check());
    }

    #[test]
    fn pictures_are_named_by_a_position_that_exists() {
        let places: [fn(&mut Publish) -> &mut Option<u16>; 2] =
            [|p| &mut p.picture, |p| &mut p.story.pieces[0].picture];
        for place in places {
            let mut item = publish();
            *place(&mut item) = Some(0);
            assert!(!item.check());
            item.pictures = vec![Uuid::nil()];
            assert!(item.check());
            item.pictures = vec![Uuid::nil(), Uuid::nil()];
            assert!(!item.check(), "a repeat");
        }
    }

    #[test]
    fn unknown_fields_are_refused_at_every_level() {
        let good = serde_json::to_value(publish()).unwrap();
        assert!(serde_json::from_value::<Publish>(good.clone()).is_ok());
        for place in [
            "",
            "/story",
            "/story/pieces/0",
            "/story/pieces/0/sections/0",
        ] {
            let mut bad = good.clone();
            bad.pointer_mut(place).unwrap()["model"] = "some-model".into();
            assert!(serde_json::from_value::<Publish>(bad).is_err(), "{place}");
        }
    }

    #[test]
    fn pen_names_that_look_the_same_have_the_same_key() {
        assert_eq!(pen_name_key("Quiet Ink"), pen_name_key("quiet_INK"));
        assert_ne!(pen_name_key("Quiet Ink"), pen_name_key("Quiet Inks"));
        for bad in ["", "a", "--", " ink", "ink@inn.example", "a\u{200b}bc"] {
            assert_eq!(pen_name_key(bad), None, "{bad:?}");
        }
        for good in [
            "Zoë's Ink",
            "Тихие чернила",
            "Ήσυχο μελάνι",
            "静かなインク",
            "Ink 9",
        ] {
            assert!(pen_name_key(good).is_some(), "{good:?}");
        }
    }

    #[test]
    fn a_pen_name_cannot_be_copied_without_anyone_seeing_it() {
        for (copy, how) in [
            ("Quiet Ink\u{3164}", "Hangul filler"),
            ("Quiet\u{115f} Ink", "Hangul filler"),
            ("Quiet Ink\u{ffa0}", "half-width filler"),
            ("\u{ff31}uiet Ink", "full-width letter"),
            ("\u{1d410}uiet Ink", "mathematical letter"),
            ("Qu\u{456}et Ink", "Cyrillic letter"),
            ("Quiet \u{399}nk", "Greek letter"),
        ] {
            assert_eq!(pen_name_key(copy), None, "{how}");
        }
    }
}
