//! How it goes when people in a story are close, as the user set it in the menus NSFW
//! and Edge, and what differs in one story.
//!
//! Only the person fills this in. An AI may draft fields, themes and the pace on a card,
//! never who begins. Nothing of it is ever shared, published, logged or sent while
//! somebody in the story is under 18 or has no stated age, or where others play or have
//! played.
//!
//! Every choice is an `Option`. None means what stands above it: in a story the menu of
//! its level, in Edge the menu NSFW, in NSFW what the app does by itself.

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::{Meter, count, unique};
use crate::{Private, STORY_LIMITS, StoryPart, StoryProblem};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct CloseLimits {
    /// Fields of one's own in one menu, and how many go along with one reply.
    pub fields: u32,
    pub sent: u32,
    /// Letters in the name of a field and in its text.
    pub field_name: u32,
    pub field: u32,
    pub themes: u32,
    pub theme: u32,
    /// What one character is like when close, in one story.
    pub person: u32,
    /// The word of one's own that ends it.
    pub word: u32,
}

pub const CLOSE_LIMITS: CloseLimits = CloseLimits {
    fields: 12,
    sent: 4,
    field_name: 40,
    field: 200,
    themes: 20,
    theme: 90,
    person: 300,
    word: 40,
};

/// The user's two menus. In a `settings` record of its own, as the `menus` of
/// `{ about: "close", form: 1, menus }`. Encrypted like every record.
/// Whatever is added here, or in one of its parts, raises `form`: an InnKeeper that does not
/// know the new part then says that a newer one wrote it, and never writes over it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct CloseMenus {
    /// Ends it at once, like a clear "stop", wherever one counts. Beside "stop", never
    /// in its place. Empty: none. Found by code in the user's own newest message. It is
    /// told to no AI, other than in that message.
    #[ts(as = "String")]
    pub word: Private<String>,
    pub nsfw: CloseMenu,
    pub edge: CloseMenu,
}

/// One of the two menus. The text under "Anything else" is not here: it stays where it
/// is, in the record of the levels.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct CloseMenu {
    pub choices: CloseChoices,
    /// At Edge, those of NSFW count as well.
    pub fields: Vec<CloseField>,
    /// Only at Edge. In the user's own words: the app suggests none.
    pub themes: Vec<CloseTheme>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct CloseChoices {
    /// Only the person sets it. No AI may set or suggest it.
    pub first_move: Option<FirstMove>,
    pub pace: Option<ClosePace>,
    /// Not `told`: where two devices changed a record, that name is about memories.
    pub detail: Option<CloseDetail>,
    pub afterwards: Option<CloseAfter>,
    /// The rest is only for Edge.
    pub leads: Option<CloseLead>,
    pub dark: Option<CloseDark>,
    /// A look or a short question now and then, inside the story.
    pub checks_in: Option<bool>,
    pub calm_after: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FirstMove {
    /// The app does this by itself.
    OnlyMe,
    Either,
    MostlyThem,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ClosePace {
    Slow,
    Natural,
    Fast,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseDetail {
    Hinted,
    Plainly,
    InDetail,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseAfter {
    FadeOut,
    Stay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseLead {
    Me,
    Them,
    Changes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseDark {
    Shadow,
    Tense,
    Dark,
}

/// A field of the user's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct CloseField {
    pub id: Uuid,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    #[serde(default)]
    pub when: CloseWhen,
    /// The record of a character. None: everybody. Whoever is gone is nobody.
    #[serde(default)]
    pub who: Option<Uuid>,
    /// It goes along each time. The others take turns.
    #[serde(default)]
    pub every_time: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseWhen {
    FirstMove,
    #[default]
    WhileClose,
    Afterwards,
    Any,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct CloseTheme {
    pub id: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
    pub how: ThemeUse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ThemeUse {
    Often,
    Sometimes,
    /// Goes to no AI in a story until the user said yes to it there.
    AskFirst,
}

/// What differs in one story. In its [`SavedRoleplay`](crate::SavedRoleplay), which
/// names it only if there is something in it. Never in a scene, a share, a publication or
/// a story with others.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(export)]
pub struct StoryClose {
    pub choices: CloseChoices,
    pub people: Vec<ClosePerson>,
    /// Themes of "Ask me first" that the user said yes or no to here. Whoever adds one
    /// first takes out those of themes that are in neither menu any more, or the oldest
    /// if the menus can't be read. Else a long story could one day not be saved.
    pub themes: Vec<ThemeAnswer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ClosePerson {
    /// A member of the cast.
    pub piece: Uuid,
    /// Whether they may make the first move here. None follows the menu. Only the person
    /// sets it.
    #[serde(default)]
    pub may_begin: Option<bool>,
    /// What they are like when close. Only their own voice is told.
    #[serde(default)]
    #[ts(as = "String")]
    pub text: Private<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct ThemeAnswer {
    /// That of the theme. So named, because two devices' answers are told apart by it.
    pub id: Uuid,
    pub yes: bool,
}

impl CloseMenus {
    /// Call before saving.
    pub fn check(&self) -> Result<(), StoryProblem> {
        let mut meter = Meter::new(STORY_LIMITS.record_bytes);
        meter.text(PART, &self.word, CLOSE_LIMITS.word)?;
        for menu in [&self.nsfw, &self.edge] {
            count(PART, menu.fields.len(), CLOSE_LIMITS.fields)?;
            count(PART, menu.themes.len(), CLOSE_LIMITS.themes)?;
            for field in &menu.fields {
                meter.text(PART, &field.name, CLOSE_LIMITS.field_name)?;
                meter.text(PART, &field.text, CLOSE_LIMITS.field)?;
            }
            for theme in &menu.themes {
                meter.text(PART, &theme.text, CLOSE_LIMITS.theme)?;
            }
        }
        let menus = [&self.nsfw, &self.edge];
        unique(
            PART,
            menus.iter().flat_map(|menu| &menu.fields).map(|one| one.id),
        )?;
        unique(
            PART,
            menus.iter().flat_map(|menu| &menu.themes).map(|one| one.id),
        )
    }
}

impl StoryClose {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub(crate) fn check(&self, meter: &mut Meter) -> Result<(), StoryProblem> {
        count(PART, self.people.len(), STORY_LIMITS.cast)?;
        unique(PART, self.people.iter().map(|one| one.piece))?;
        for one in &self.people {
            meter.text(PART, &one.text, CLOSE_LIMITS.person)?;
        }
        count(PART, self.themes.len(), CLOSE_LIMITS.themes * 2)?;
        unique(PART, self.themes.iter().map(|one| one.id))
    }
}

const PART: StoryPart = StoryPart::Close;

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn nothing_chosen_is_an_empty_object_and_back() {
        let menus: CloseMenus = serde_json::from_value(json!({})).unwrap();
        assert_eq!(menus, CloseMenus::default());
        assert_eq!(menus.nsfw.choices.first_move, None);
        assert!(StoryClose::default().is_empty());
    }

    #[test]
    fn what_a_page_does_not_know_is_refused_and_not_lost() {
        let newer = json!({ "nsfw": { "choices": { "music": true } } });
        assert!(serde_json::from_value::<CloseMenus>(newer).is_err());
    }

    #[test]
    fn a_debug_line_says_nothing() {
        let field = CloseField {
            id: Uuid::nil(),
            name: "MARKER".to_string().into(),
            text: "MARKER".to_string().into(),
            when: CloseWhen::default(),
            who: None,
            every_time: false,
        };
        let mut menus = CloseMenus {
            word: "MARKER".to_string().into(),
            ..Default::default()
        };
        menus.edge.fields = vec![field; 2];
        assert!(!format!("{menus:?}").contains("MARKER"));
        assert!(matches!(menus.check(), Err(StoryProblem::Repeated { .. })));
        menus.edge.fields.pop();
        assert_eq!(menus.check(), Ok(()));
        menus.word = "w".repeat(41).into();
        assert!(matches!(
            menus.check(),
            Err(StoryProblem::TooLong { most: 40, .. })
        ));
    }
}
