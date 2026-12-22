use inn_protocol::{
    Accent, BuiltInKind, Icon, KindStart, PromptPlace, Reader, SectionStart, Usage,
};

/// How a built-in kind looks and what a new piece of it starts with. Its name
/// is up to the screens, which may be translated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuiltInStart {
    pub accent: Accent,
    pub icon: Icon,
    pub starts_with: KindStart,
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
                ("Personality", Character),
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
