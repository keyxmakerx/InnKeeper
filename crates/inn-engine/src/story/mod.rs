//! Characters, lore, events and scenes, on the shared types of `inn-protocol`.
//!
//! Nothing here calls an AI. New ids come from the caller, because this crate
//! has no source of randomness.

mod about;
mod apart;
mod arrive;
mod book;
mod card;
mod clock;
mod close;
mod copy;
mod edit;
mod events;
mod happens;
mod headings;
mod hints;
mod ids;
mod kept;
mod kinds;
mod lengths;
mod names;
mod near;
mod own;
mod publish;
mod reading;
mod scene;
pub(crate) mod share;
mod shorter;
mod since;
mod stays;
mod taste;
mod ties;
mod together;
mod which;
mod wishes;
mod wondering;
mod wording;

pub(crate) use about::REST as MOST_MORE;
pub(crate) use apart::as_seen;
pub use apart::{
    GroupView, as_group, groups_at, join, left_out, left_out_of_each, play_elsewhere, split,
    stamp_of, stamps_held, unheard,
};
pub use arrive::arrivals_in;
pub use book::{
    ExportedBook, ImportedBook, book_from_lorebook, book_to_lorebook, entry_from_piece,
};
pub use card::{ExportedCard, ImportedCharacter, character_from_card, character_to_card};
pub use clock::StoryTime;
pub(crate) use clock::{Clock, clocks};
pub use close::{CloseHere, CloseLine, HereTheme, close_asks};
pub use copy::{Copied, CopiedPicture, CopiedSubject, copy_story};
pub use edit::{EditError, SectionEdit, edit_piece, edit_section};
pub use events::{EventTurn, Reached, advance_events, event_states, remembered};
pub use happens::{
    Watched, length_for_events, read_the_watched, time_in_story, watch_for, what_events_do,
    where_events_stand,
};
pub use hints::{ask_for_hints, read_hints};
pub use ids::renew_ids;
pub use kinds::{BuiltInStart, built_in_kind, new_piece};
pub use lengths::{TextLength, WhichText, text_lengths};
pub use own::{
    BranchStep, Holding, Leaving, OwnBefore, OwnEdit, OwnWrites, PiecesHere, Same, ShortHere,
    TreeStep, WithOwn, add_own, edit_own, keep_originals, messages_here, pieces_here, print_of,
    print_of_text, settle_change, short_form,
};
pub use publish::{Numbers, PublishError, Published, Selection, Subject, publish};
pub use reading::{Audience, book_owner, may_read, owner_of, readable_sections, readable_summary};
pub use scene::{
    ChosenLore, KeptBack, LevelNotes, Story, StoryBook, WhyKept, kept_back, models_for, scene_for,
    secrets_told,
};
pub use share::{
    CopiedPlay, CopiedShare, Receiver, ShareChoice, Shared, WholeStory, copy_share, share_item,
    share_story,
};
pub use shorter::{ShortQuestion, ask_for_short, read_short};
pub use since::{
    LoreCheck, LorePair, NewFact, PairAnswer, Writing, ask_about_lore, check_lore, lore_since,
    lore_that_stands,
};
pub use stays::{StaysQuestion, ask_what_stays, read_what_stays, take_what_stays};
pub use taste::{
    DueTaste, TasteKind, TasteLine, TasteOffer, ask_about_taste, read_about_taste, taste_due,
    taste_offers,
};
pub use ties::{Home, LIVES_HERE, WHOEVER_PLAYS, home_of, leads_to_whoever_plays};
pub use together::{
    Arrived, Behind, Ids, Opened, SecretNotes, SharedMessage, TogetherError, ViewedStory, Views,
    Went, cast_of, met_in, persona_to_send, shared_messages, shared_story, stamps_to_hear,
    take_going, take_message, take_persona, view_message, view_story, with_notes,
};
pub(crate) use together::{filled, open_sections, section as shown_section};
pub use which::{LoreQuestion, ask_which_lore, read_which_lore};
pub use wishes::{DueHint, WishState, hint_again, hint_due, where_wishes_stand};
pub(crate) use wishes::{limits_as_lines, limits_in};
pub use wondering::{AboutHint, AboutHints, HintsSeen, ask_about_hints, read_about_hints};
pub use wording::{AboutSection, WordingRequest, ask_for_wording, read_wording};

#[cfg(test)]
pub(crate) mod testing {
    use inn_protocol::*;
    use uuid::Uuid;

    pub fn id(number: u128) -> Uuid {
        Uuid::from_u128(number)
    }

    /// Ids that count up from a number no test uses itself.
    pub fn counter() -> impl FnMut() -> Uuid {
        let mut next = 1_000_000;
        move || {
            next += 1;
            id(next)
        }
    }

    pub fn piece(number: u128, name: &str) -> Piece {
        Piece {
            id: id(number),
            kind: KindRef::BuiltIn(BuiltInKind::Other),
            name: name.to_owned().into(),
            summary: Private::default(),
            picture: None,
            accent: None,
            tags: Vec::new(),
            creator: Private::default(),
            age: None,
            nicknames: Vec::new(),
            sections: Vec::new(),
            importance: Importance::default(),
            usage: Usage::default(),
            place: PromptPlace::default(),
            links: Vec::new(),
            ties: Vec::new(),
            spoiler: false,
            voice: None,
            plan: None,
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

    /// What the player of a persona wishes and does not want, with a mark in every text.
    pub fn with_wishes(piece: &mut Piece, mark: &str) {
        let text = || Private::from(mark.to_owned());
        let number = piece.id.as_u128() * 1_000;
        piece.limits = vec![PlayerLimit {
            id: id(number + 700),
            text: text(),
            firmness: Firmness::Never,
        }];
        piece.wishes = vec![Wish {
            id: id(number + 701),
            text: text(),
            on: true,
            covered: false,
            hints: vec![WishHint {
                id: id(number + 702),
                text: text(),
            }],
        }];
    }

    /// Everybody may know it, and the line is `line`.
    pub fn tie(number: u128, to: Option<u128>, name: &str, line: &str) -> Tie {
        Tie {
            id: id(number),
            to: to.map(id),
            name: name.to_owned().into(),
            what: "brother".to_owned().into(),
            line: line.to_owned().into(),
            reader: Reader::Everyone,
        }
    }

    pub fn section(number: u128, title: &str, text: &str, reader: Reader) -> Section {
        Section {
            id: id(number),
            title: title.to_owned().into(),
            text: text.to_owned().into(),
            reader,
            locked: false,
            place: None,
            shows: None,
            traits: Vec::new(),
        }
    }
}
