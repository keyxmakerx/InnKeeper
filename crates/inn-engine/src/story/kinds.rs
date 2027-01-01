use inn_protocol::*;
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

/// How a built-in kind looks and what a new piece of it starts with. Its name
/// is up to the screens, which may be translated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct BuiltInStart {
    pub accent: Accent,
    pub icon: Icon,
    pub starts_with: KindStart,
}

const PERSONALITY: &str = "Personality";
/// Titles that the app gives by itself: what the built-in kinds start with, what an
/// imported card or lorebook is split into, and what is known of a player's persona.
const OF_THE_APP: [&str; 17] = [
    "",
    "Profile",
    "Appearance",
    PERSONALITY,
    "Background",
    "Way of talking",
    "Secrets",
    "Description",
    "Members",
    "What happens",
    "Rule",
    "Plot",
    "Scenario",
    "Instructions",
    "Final instructions",
    "Note",
    "About",
];

/// Whether a title says nothing that the user wrote.
pub(super) fn is_the_apps(title: &str) -> bool {
    let title = title.trim();
    OF_THE_APP.iter().any(|own| own.eq_ignore_ascii_case(title))
}

pub fn built_in_kind(kind: BuiltInKind) -> BuiltInStart {
    use Reader::{Character, Everyone, Narrator};
    let (accent, icon, sections): (_, _, &[(&str, Reader)]) = match kind {
        BuiltInKind::Person => (
            Accent::Blue,
            Icon::Person,
            &[
                ("Profile", Everyone),
                ("Appearance", Everyone),
                (PERSONALITY, Character),
                ("Secrets", Character),
            ],
        ),
        BuiltInKind::Place => (
            Accent::Green,
            Icon::Place,
            &[("Description", Everyone), ("Secrets", Narrator)],
        ),
        BuiltInKind::Faction => (
            Accent::Purple,
            Icon::Banner,
            &[
                ("Description", Everyone),
                ("Members", Everyone),
                ("Secrets", Narrator),
            ],
        ),
        BuiltInKind::Thing => (Accent::Gold, Icon::Box, &[("Description", Everyone)]),
        BuiltInKind::Event => (
            Accent::Orange,
            Icon::Hourglass,
            &[("What happens", Narrator)],
        ),
        BuiltInKind::Rule => (Accent::Red, Icon::Scroll, &[("Rule", Everyone)]),
        BuiltInKind::Plot => (Accent::Teal, Icon::Thread, &[("Plot", Narrator)]),
        BuiltInKind::Other => (Accent::Gray, Icon::Dot, &[("Description", Everyone)]),
    };
    let is_rule = kind == BuiltInKind::Rule;
    BuiltInStart {
        accent,
        icon,
        starts_with: KindStart {
            sections: sections
                .iter()
                .map(|(title, reader)| SectionStart {
                    title: (*title).to_owned().into(),
                    reader: *reader,
                    shows: (*title == PERSONALITY).then_some(Shows::Hint),
                })
                .collect(),
            usage: Usage {
                always: is_rule,
                ..Usage::default()
            },
            place: if is_rule {
                PromptPlace::Instructions
            } else {
                PromptPlace::Auto
            },
            voice: kind == BuiltInKind::Person,
            plan: kind == BuiltInKind::Event,
            ..KindStart::default()
        },
    }
}

/// A new piece with the sections and settings its kind starts with. `kinds` are
/// the user's own, and one that is gone counts as `other`.
pub fn new_piece(kind: KindRef, kinds: &[Kind], new_id: &mut dyn FnMut() -> Uuid) -> Piece {
    let start = match kind {
        KindRef::BuiltIn(kind) => built_in_kind(kind).starts_with,
        KindRef::Own(id) => kinds.iter().find(|own| own.id == id).map_or_else(
            || built_in_kind(BuiltInKind::Other).starts_with,
            |own| own.starts_with.clone(),
        ),
    };
    let KindStart {
        sections,
        importance,
        usage,
        place,
        voice,
        plan,
    } = start;
    Piece {
        id: new_id(),
        kind,
        name: Private::default(),
        summary: Private::default(),
        picture: None,
        accent: None,
        tags: Vec::new(),
        creator: Private::default(),
        age: None,
        nicknames: Vec::new(),
        sections: sections
            .into_iter()
            .map(|start| {
                let SectionStart {
                    title,
                    reader,
                    shows,
                } = start;
                Section {
                    id: new_id(),
                    title,
                    text: Private::default(),
                    reader,
                    locked: false,
                    place: None,
                    shows,
                    traits: Vec::new(),
                }
            })
            .collect(),
        importance,
        usage,
        place,
        links: Vec::new(),
        ties: Vec::new(),
        spoiler: false,
        voice: voice.then(Voice::default),
        plan: plan.then(Plan::default),
        limits: Vec::new(),
        wishes: Vec::new(),
        kept: Private::default(),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        left_empty: Vec::new(),
        made: None,
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{counter, id};
    use super::*;

    #[test]
    fn a_title_of_the_apps_is_told_from_the_users() {
        use BuiltInKind::*;
        for kind in [Person, Place, Faction, Thing, Event, Rule, Plot, Other] {
            for section in built_in_kind(kind).starts_with.sections {
                assert!(is_the_apps(section.title.expose()), "{kind:?}");
            }
        }
        assert!(is_the_apps(" description "));
        assert!(!is_the_apps("Last night"));
    }

    #[test]
    fn a_new_piece_starts_as_its_kind_says() {
        let new = |kind| new_piece(KindRef::BuiltIn(kind), &[], &mut counter());
        let person = new(BuiltInKind::Person);
        assert!(person.voice.is_some() && person.plan.is_none());
        assert_eq!(person.sections.len(), 4);
        let shows: Vec<_> = person.sections.iter().map(|one| one.shows).collect();
        assert_eq!(shows, [None, None, Some(Shows::Hint), None]);
        let rule = new(BuiltInKind::Rule);
        assert!(rule.usage.always && rule.voice.is_none());
        assert!(new(BuiltInKind::Event).plan.is_some());

        let spell = Kind {
            id: id(1),
            name: "Spell".to_owned().into(),
            accent: Accent::Pink,
            icon: Icon::Star,
            people: false,
            starts_with: KindStart {
                importance: Importance::Minor,
                sections: vec![SectionStart {
                    title: "Cost".to_owned().into(),
                    reader: Reader::Narrator,
                    shows: Some(Shows::Strong),
                }],
                ..KindStart::default()
            },
        };
        let kind = KindRef::Own(id(1));
        let new = new_piece(kind, std::slice::from_ref(&spell), &mut counter());
        assert_eq!(new.importance, Importance::Minor);
        assert_eq!(new.sections[0].reader, Reader::Narrator);
        assert_eq!(new.sections[0].shows, Some(Shows::Strong));
        assert_eq!(new.kind, kind);
        // The kind was deleted meanwhile.
        let gone = new_piece(kind, &[], &mut counter());
        assert_eq!(gone.sections[0].title.expose(), "Description");
    }
}
