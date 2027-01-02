//! Made-up roleplays for tests.

use inn_protocol::{Importance, Narrator, NarratorStyle, Private};
use uuid::Uuid;

use crate::{
    Card, Line, Member, Persona, Presence, Present, ReplyLength, Roleplay, Speaker, Stamps,
    Wordiness,
};

pub fn member(id: u128, name: &str) -> Member {
    Member {
        id: Uuid::from_u128(id),
        card: Card {
            name: name.to_owned(),
            description: format!("SECRET-{name} hides a map."),
            ..Card::default()
        },
        brief: Some(format!("BRIEF-{name} wears a grey coat.\nCarries a lamp.")),
        more: None,
        nicknames: Vec::new(),
        place: Presence::Stage,
        muted: false,
        persona: false,
        player: false,
        length: None,
        wordiness: Wordiness::Usual,
        importance: Importance::Standard,
    }
}

/// Members are numbered from 1.
pub fn scene(names: &[&str]) -> Roleplay {
    Roleplay {
        made_for: None,
        asked_by: None,
        user: None,
        narrator: Narrator {
            style: NarratorStyle::None,
            instructions: Private::default(),
        },
        narrator_length: None,
        cast: (1..)
            .zip(names)
            .map(|(id, name)| member(id, name))
            .collect(),
        persona: Persona {
            id: Uuid::from_u128(1000),
            name: "Sam".into(),
            nicknames: Vec::new(),
            description: "{{user}} is new in town.".into(),
            more: None,
        },
        scenario: None,
        lorebooks: Vec::new(),
        lore: Vec::new(),
        links: Vec::new(),
        event_waits: false,
        event_begins: None,
        event_called: None,
        event_secret_of: None,
        event_names: Vec::new(),
        branch: Vec::new(),
        greeting: None,
        memories: Vec::new(),
        ledger: None,
        passages: Vec::new(),
        limits: Vec::new(),
        level: None,
        level_note: None,
        short_lines: false,
        moods: None,
        skip_dull: false,
        minors: false,
        grown: false,
        stop_word: None,
        ended_by_word: false,
        close: None,
        changed: Vec::new(),
        instructions: None,
        closing: None,
        note: None,
        stamps: Stamps::Off,
        chat_seed: 1,
        turn_seed: 1,
        length: ReplyLength::FitsTheMoment,
        chosen: None,
        more_to_come: false,
        again: false,
        think: false,
        agree: false,
        rewrite: None,
        nudge: None,
        own_nudge: None,
        hint: None,
        taste: None,
        left: None,
        draft: None,
    }
}

pub fn line(from: Speaker, text: &str) -> Line {
    Line {
        id: Uuid::nil(),
        from,
        played: None,
        by_player: false,
        name: match from {
            Speaker::User => "Sam".into(),
            Speaker::Character(id) => format!("Character {}", id.as_u128()),
            Speaker::Narrator | Speaker::Outside => String::new(),
        },
        text: text.to_owned(),
        hidden: false,
        present: Present::Unknown,
        revision: 0,
        stamp: None,
        out_of_character: None,
    }
}
