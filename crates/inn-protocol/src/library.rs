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
use unicode_normalization::{char::is_combining_mark, is_nfkc};
use unicode_script::{Script, ScriptExtension, UnicodeScript};
use uuid::Uuid;

use crate::text::{is_line, is_tag, is_text};
use crate::{PublicBody, PublicStory, StoryProblem};

pub const MAX_NAME: usize = 100;
pub const MAX_SUMMARY: usize = 300;
pub const MAX_NOTE: usize = 500;
pub const MAX_TAGS: usize = 12;
pub const MAX_TAG: usize = 30;
/// By the creator, and as many again by the admin.
pub const MAX_THEMES: usize = 12;
pub const MAX_PICTURES: usize = 300;
pub const MAX_PEN_NAME: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LibraryKind {
    Character,
    Lorebook,
    Scene,
    Map,
}

/// Who an item is for. The creator chooses, and there is no default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum LibraryLevel {
    Sfw,
    Nsfw,
    /// What most readers of NSFW would not want to come across.
    Edge,
}

impl LibraryLevel {
    /// Whether everyone in the item needs a stated age of 18 or over.
    pub fn is_explicit(self) -> bool {
        self > Self::Sfw
    }

    /// Whether these themes go with the level: none with SFW, at least one with
    /// Edge.
    pub fn accepts(self, themes: &[String]) -> bool {
        match self {
            Self::Sfw => themes.is_empty(),
            Self::Nsfw => true,
            Self::Edge => !themes.is_empty(),
        }
    }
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
    /// The browser hides what the reader has not turned on, and never tells the
    /// server about that choice.
    pub level: LibraryLevel,
    /// What the item is about, for readers who want to avoid it.
    pub themes: Vec<String>,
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
    pub level: LibraryLevel,
    /// In the creator's own words, spelled like tags.
    pub themes: Vec<String>,
    /// Uploaded before. `story` names them by their position in this list, and
    /// shows each of them.
    pub pictures: Vec<Uuid>,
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

/// The part of a catalogue entry that comes out of the item itself.
#[derive(Clone, PartialEq, Eq)]
pub struct Listing {
    pub kind: LibraryKind,
    pub name: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub picture: Option<Uuid>,
}

/// Why an item cannot be published. Never quotes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PublishProblem {
    /// A lorebook item without a lorebook.
    Nothing,
    /// The name is empty, too long or has a line break.
    Name,
    Summary,
    Tags,
    Themes,
    /// An SFW item has no themes, and an Edge item at least one.
    ThemesForLevel,
    Note,
    Pictures,
    Story(StoryProblem),
}

impl Publish {
    /// What the catalogue will show, or none if the server refuses the item. Text
    /// is never corrected: what the user saw on the confirmation screen is what
    /// gets published, or nothing is.
    pub fn check(&self) -> Option<Listing> {
        self.look().ok()
    }

    /// The same, with the reason. For the browser, before it sends.
    pub fn look(&self) -> Result<Listing, PublishProblem> {
        let shown = self.story.listing().ok_or(PublishProblem::Nothing)?;
        let need = |fits: bool, problem| if fits { Ok(()) } else { Err(problem) };
        let picture = match shown.picture {
            Some(at) => {
                let id = self.pictures.get(usize::from(at));
                Some(*id.ok_or(PublishProblem::Pictures)?)
            }
            None => None,
        };
        let listing = Listing {
            kind: match self.story.body {
                PublicBody::Character(_) => LibraryKind::Character,
                PublicBody::Lorebook => LibraryKind::Lorebook,
                PublicBody::Scene(_) => LibraryKind::Scene,
                PublicBody::Map(_) => LibraryKind::Map,
            },
            name: shown.name.expose().clone(),
            summary: shown.summary.expose().clone(),
            tags: shown.tags.iter().map(|tag| tag.expose().clone()).collect(),
            picture,
        };
        need(is_line(&listing.name, 1, MAX_NAME), PublishProblem::Name)?;
        need(
            is_line(&listing.summary, 0, MAX_SUMMARY),
            PublishProblem::Summary,
        )?;
        need(are_labels(&listing.tags, MAX_TAGS), PublishProblem::Tags)?;
        need(are_labels(&self.themes, MAX_THEMES), PublishProblem::Themes)?;
        need(
            self.level.accepts(&self.themes),
            PublishProblem::ThemesForLevel,
        )?;
        need(is_text(&self.note, MAX_NOTE), PublishProblem::Note)?;
        need(
            self.pictures.len() <= MAX_PICTURES && no_repeats(&self.pictures),
            PublishProblem::Pictures,
        )?;
        self.story
            .check(self.level.is_explicit(), self.pictures.len())
            .map_err(PublishProblem::Story)?;
        Ok(listing)
    }
}

/// How a word is spelled as a tag or theme: in lower case, with single spaces or
/// dashes between letters and digits. None if nothing is left, or too much.
pub fn tidy_label(text: &str) -> Option<String> {
    let spaced: String = text
        .to_lowercase()
        .chars()
        // An apostrophe, and the dot that a Turkish capital I leaves behind.
        .filter(|c| !matches!(c, '\'' | '’' | '\u{307}'))
        .map(|c| {
            if c.is_alphanumeric() || c == '-' {
                c
            } else {
                ' '
            }
        })
        .collect();
    let words = spaced.split(' ').map(|word| {
        let parts = word.split('-').filter(|part| !part.is_empty());
        parts.collect::<Vec<_>>().join("-")
    });
    let label = words
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    is_tag(&label, MAX_TAG).then_some(label)
}

/// What the admin changed about an item that was marked wrongly. It counts on
/// top of what the creator chooses, now and in later revisions, and can only
/// raise the level.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Correction {
    pub id: Uuid,
    /// The lowest level the item can have.
    pub level: Option<LibraryLevel>,
    /// Shown besides the creator's own.
    pub themes: Vec<String>,
}

impl Correction {
    pub fn check(&self) -> bool {
        are_labels(&self.themes, MAX_THEMES)
    }

    /// The level and themes that readers see.
    pub fn apply(&self, level: LibraryLevel, themes: &[String]) -> (LibraryLevel, Vec<String>) {
        let mut all = themes.to_vec();
        for theme in &self.themes {
            if !all.contains(theme) {
                all.push(theme.clone());
            }
        }
        (self.level.map_or(level, |least| level.max(least)), all)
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
    /// Belongs at a higher level, or a theme is missing.
    WrongLevel,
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

/// Tells a creator that an item they withdrew had been corrected by the admin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WithdrawnCorrection {
    pub id: Uuid,
    /// The level the admin gave it. Null if they only added themes.
    pub level: Option<LibraryLevel>,
    /// Seconds since 1970, rounded down to the day.
    #[ts(type = "number")]
    pub day: i64,
}

/// What the signed-in user has in the library.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MyLibrary {
    pub creators: Vec<Creator>,
    /// As readers see them.
    pub items: Vec<CatalogueEntry>,
    /// What the admin changed about them.
    pub corrections: Vec<Correction>,
    pub taken_down: Vec<TakenDown>,
    /// The admin keeps these for 90 days.
    pub withdrawn: Vec<WithdrawnCorrection>,
    /// Uploaded and not published. Deleted after a day, or when discarded.
    pub unused_pictures: Vec<Uuid>,
    /// The admin has stopped this account from publishing.
    pub stopped: bool,
    /// The highest level that this server's library accepts.
    pub highest_level: LibraryLevel,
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
    pub correction: Option<Correction>,
    pub reasons: Vec<ReasonCount>,
}

/// For the admin: an item that its creator withdrew while it had open reports or
/// a correction. Kept for 90 days, so that withdrawing something and publishing
/// it again does not go unnoticed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WithdrawnItem {
    pub id: Uuid,
    pub account: Uuid,
    /// The reports that were open.
    pub reasons: Vec<ReasonCount>,
    pub corrected: bool,
    /// The level the admin gave it. Null if they only added themes, or nothing.
    pub level: Option<LibraryLevel>,
    /// Seconds since 1970, rounded down to the day.
    #[ts(type = "number")]
    pub day: i64,
}

fn are_labels(labels: &[String], most: usize) -> bool {
    labels.len() <= most && labels.iter().all(|label| is_tag(label, MAX_TAG)) && no_repeats(labels)
}

fn no_repeats<T: Eq + Hash>(list: &[T]) -> bool {
    let mut seen = HashSet::new();
    list.iter().all(|one| seen.insert(one))
}

/// What makes two pen names the same: letters and digits, whatever their case.
/// None if the name is not acceptable.
///
/// It refuses letters in unusual forms, such as full width, and letters of two
/// scripts in one name, because those are ways to copy a name without anyone
/// seeing it. Names within one script can still look alike, and so can a
/// name written wholly in another script.
pub fn pen_name_key(name: &str) -> Option<String> {
    let allowed = |c: char| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '\'');
    if !is_line(name, 2, MAX_PEN_NAME)
        || !name.chars().all(allowed)
        || !is_nfkc(name)
        || !is_one_script(name)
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

/// Scripts that one language writes together.
const TOGETHER: [&[Script]; 3] = [
    &[Script::Han, Script::Hiragana, Script::Katakana],
    &[Script::Han, Script::Bopomofo],
    &[Script::Han, Script::Hangul],
];

/// Whether the letters, digits and marks belong to one script, or to scripts
/// written together. The digits 0 to 9 and the separators go with all.
fn is_one_script(name: &str) -> bool {
    let mut scripts = Vec::new();
    let mut after_letter = false;
    for c in name.chars() {
        if c.is_ascii_digit() || !c.is_alphanumeric() {
            after_letter = false;
            continue;
        }
        let found = c.script_extension();
        // Marks and letters shared between scripts would let a copy differ by
        // little. And a mark behind a digit or a space has no letter to show
        // that it belongs there.
        let shared = matches!(c.script(), Script::Common | Script::Inherited);
        if shared && found.contains_script(Script::Latin)
            || is_combining_mark(c) && !after_letter
            // Latin letters that look like a line, an exclamation mark, an
            // apostrophe or a dot.
            || matches!(c, '\u{1c0}'..='\u{1c3}' | '\u{a78b}' | '\u{a78c}' | '\u{a78f}')
        {
            return false;
        }
        after_letter = true;
        scripts.push(found);
    }
    let all_in = |group: &[Script]| {
        let fits = |found: &ScriptExtension| group.iter().any(|&one| found.contains_script(one));
        scripts.iter().all(fits)
    };
    let Some(first) = scripts.first() else {
        return true;
    };
    first.iter().any(|script| all_in(&[script])) || TOGETHER.into_iter().any(all_in)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::PublicPiece;

    fn publish() -> Publish {
        serde_json::from_value(json!({
            "update": null,
            "creator": Uuid::nil(),
            "level": "sfw",
            "themes": [],
            "pictures": [],
            "note": "",
            "story": {
                "kinds": [],
                "books": [],
                "body": { "character": {
                    "number": 0,
                    "kind": { "built_in": "person" },
                    "name": "Wren the baker",
                    "summary": "Knows everyone in town.",
                    "picture": null,
                    "accent": null,
                    "tags": ["slice of life", "cosy"],
                    "age": null,
                    "sections": [],
                    "importance": "standard",
                    "usage": {},
                    "place": "auto",
                    "links": [],
                    "spoiler": false,
                    "voice": {
                        "called": "", "openings": [], "examples": "",
                        "talkativeness": 50, "wordiness": "usual", "playable": true,
                    },
                    "plan": null,
                } },
            },
        }))
        .unwrap()
    }

    fn wren(item: &mut Publish) -> &mut PublicPiece {
        match &mut item.story.body {
            PublicBody::Character(piece) => piece,
            _ => unreachable!(),
        }
    }

    #[test]
    fn the_catalogue_shows_what_is_inside() {
        let mut item = publish();
        wren(&mut item).picture = Some(1);
        assert!(item.check().is_none(), "no such picture");
        wren(&mut item).picture = Some(0);
        item.pictures = vec![Uuid::max()];
        let listing = item.check().unwrap();
        assert_eq!(listing.name, "Wren the baker");
        assert_eq!(listing.tags, ["slice of life", "cosy"]);
        assert!(listing.kind == LibraryKind::Character && listing.picture == Some(Uuid::max()));
        item.pictures = vec![Uuid::max(), Uuid::nil()];
        assert!(item.check().is_none(), "one that nothing shows");
        item.pictures = vec![Uuid::max(), Uuid::max()];
        assert!(item.check().is_none(), "a repeat");
    }

    #[test]
    fn everyone_above_sfw_is_a_stated_adult() {
        for level in [LibraryLevel::Nsfw, LibraryLevel::Edge] {
            let mut item = publish();
            item.level = level;
            item.themes = vec!["captivity".into()];
            for (age, accepted) in [
                (None, false),
                (Some(17), false),
                (Some(18), true),
                (Some(340), true),
            ] {
                wren(&mut item).age = age;
                assert_eq!(item.check().is_some(), accepted, "{level:?} {age:?}");
            }
        }
    }

    #[test]
    fn themes_go_with_the_level() {
        let mut item = publish();
        wren(&mut item).age = Some(30);
        for (level, themes, accepted) in [
            (LibraryLevel::Sfw, 0, true),
            (LibraryLevel::Sfw, 1, false),
            (LibraryLevel::Nsfw, 0, true),
            (LibraryLevel::Nsfw, MAX_THEMES, true),
            (LibraryLevel::Nsfw, MAX_THEMES + 1, false),
            (LibraryLevel::Edge, 0, false),
            (LibraryLevel::Edge, 1, true),
        ] {
            item.level = level;
            item.themes = (0..themes).map(|at| format!("theme {at}")).collect();
            assert_eq!(item.check().is_some(), accepted, "{level:?} {themes}");
        }
    }

    #[test]
    fn labels_have_one_spelling() {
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
            let mut item = publish();
            wren(&mut item).tags = vec![bad.to_owned().into()];
            assert!(item.check().is_none(), "tag {bad:?}");
            let mut item = publish();
            wren(&mut item).age = Some(30);
            item.level = LibraryLevel::Nsfw;
            item.themes = vec![bad.into()];
            assert!(item.check().is_none(), "theme {bad:?}");
        }
        assert!(!are_labels(&["cosy".into(), "cosy".into()], 5), "a repeat");
        let good = ["slow-burn".into(), "été".into(), "1920s".into()];
        assert!(are_labels(&good, 3) && !are_labels(&good, 2));
    }

    #[test]
    fn a_correction_only_adds() {
        let own = ["captivity".to_owned()];
        let correction = |level, themes: &[&str]| Correction {
            id: Uuid::nil(),
            level,
            themes: themes.iter().map(|&theme| theme.into()).collect(),
        };
        use LibraryLevel::{Edge, Nsfw, Sfw};
        for (least, chosen, seen) in [
            (None, Nsfw, Nsfw),
            (Some(Sfw), Nsfw, Nsfw),
            (Some(Edge), Nsfw, Edge),
            (Some(Nsfw), Edge, Edge),
        ] {
            let (level, themes) = correction(least, &["horror", "captivity"]).apply(chosen, &own);
            assert_eq!(level, seen);
            assert_eq!(themes, ["captivity", "horror"]);
        }
        assert!(!correction(None, &["Horror"]).check());
    }

    #[test]
    fn unknown_fields_are_refused_at_every_level() {
        let good = serde_json::to_value(publish()).unwrap();
        assert!(serde_json::from_value::<Publish>(good.clone()).is_ok());
        for place in ["", "/story", "/story/body/character"] {
            let mut bad = good.clone();
            bad.pointer_mut(place).unwrap()["model"] = "some-model".into();
            assert!(serde_json::from_value::<Publish>(bad).is_err(), "{place}");
        }
    }

    #[test]
    fn labels_are_spelled_in_one_way() {
        for (typed, label) in [
            ("Slice of Life", Some("slice of life")),
            ("  Sci-Fi,  space! ", Some("sci-fi space")),
            ("-- found--family --", Some("found-family")),
            ("Don't", Some("dont")),
            ("İstanbul", Some("istanbul")),
            ("???", None),
            ("a word that is much too long for a label", None),
        ] {
            assert_eq!(tidy_label(typed).as_deref(), label, "{typed:?}");
        }
    }

    #[test]
    fn a_refused_item_says_why() {
        let look = |change: &dyn Fn(&mut Publish)| {
            let mut item = publish();
            change(&mut item);
            item.look().err()
        };
        assert_eq!(look(&|_| {}), None);
        assert_eq!(
            look(&|item| item.themes = vec!["horror".into()]),
            Some(PublishProblem::ThemesForLevel)
        );
        assert_eq!(
            look(&|item| item.level = LibraryLevel::Nsfw),
            Some(PublishProblem::Story(StoryProblem::AgeNeeded))
        );
        assert_eq!(
            look(&|item| item.note = "x".repeat(501)),
            Some(PublishProblem::Note)
        );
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
            "コーヒー 9",
            "조용한 墨",
            "安靜ㄇㄛ",
            "नीली ९",
            "הדיו השקט",
            "Թանաք",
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
            ("C\u{585}pper Ink", "Armenian letter"),
            ("C\u{2c9f}pper Ink", "Coptic letter"),
            ("\u{13df}opper Ink", "Cherokee letter"),
            ("\u{a4da}opper Ink", "Lisu letter"),
            ("Copper \u{a4f2}nk", "Lisu letter"),
            ("C\u{3007}pper Ink", "Chinese zero"),
            ("C\u{966}pper Ink", "Devanagari digit"),
            ("C\u{ed0}pper Ink", "Lao digit"),
            ("Copper \u{1c0}nk", "click"),
            ("Copper Ink\u{1c3}", "click"),
            ("Copper Ink\u{a78c}", "letter like an apostrophe"),
            ("Copper Ink\u{2bc}", "letter like an apostrophe"),
            ("Copper Ink\u{369}", "small letter above"),
            ("Copper Ink\u{345}", "Greek mark"),
            ("Copper Ink\u{5b4}", "Hebrew mark"),
            ("Copper Ink\u{610}", "Arabic mark"),
            ("Copper Ink\u{e31}", "Thai mark"),
            ("1984\u{5b4}", "mark behind a digit"),
        ] {
            assert_eq!(pen_name_key(copy), None, "{how}");
        }
    }
}
