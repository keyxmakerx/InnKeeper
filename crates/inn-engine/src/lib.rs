//! Character cards, lorebooks, prompt assembly and group turns. Runs in the
//! browser as WebAssembly.
//!
//! No network and no storage in this crate. Everything it reads is private to
//! the user, and imported files are untrusted: the types here never print
//! their contents, and errors never quote the input.

mod card;
mod chat;
mod copied;
mod decorators;
mod error;
pub mod ledger;
mod lenient;
pub mod library;
mod lore;
mod lorebook;
mod macros;
pub mod map;
pub mod memory;
mod model;
mod mood;
mod nickname;
mod picture;
mod players;
mod png;
mod prompt;
mod random;
mod reply;
mod roleplay;
mod stamp;
pub mod story;
mod surprise;
mod talk;
#[cfg(test)]
mod testing;
mod text;
mod text_file;
mod thoughts;
mod tired;
mod tuning;
mod turns;
mod work;

pub use card::{Card, DepthNote, ImportedCard, NoteRole, SourceFormat};
pub use chat::{ImportedChat, ImportedMessage, ImportedSpeaker};
pub use error::ImportError;
pub use inn_protocol::{TurnOrder, Turns, Wordiness};
pub use lore::{ActiveEntry, LorePiece, LoreScan, LoreSource, Place, PlacedText, Spot, activate};
pub use lorebook::{Entry, Lorebook};
pub use macros::Macros;
pub use model::{
    ModelChoice, ModelRef, ModelSettings, ModelSource, Readers, choose_model, readers,
};
pub use mood::{MOODS, Mood, MoodTemplate, template_for};
pub use picture::{
    PictureError, PictureQuestion, named_in_a_description, picture_of_a_piece,
    picture_of_the_moment, picture_of_the_place, read_description,
};
pub use prompt::{
    ADULTS, MainInstructions, Part, PartKind, Prompt, PromptError, Sent, Window, build_prompt,
    main_instructions, tidy_reply, window,
};
pub use reply::{ReplyEnd, ReplyReader};
pub use roleplay::{
    Aim, Line, Member, MessageReader, NewLength, OutOfCharacter, Passage, Persona, Presence,
    Present, ReplyLength, Rewrite, Roleplay, Room, Speaker, Stamps, typed_out_of_character,
};
pub use story::{
    AboutHints, HintsSeen, KeptBack, LevelNotes, LoreQuestion, Reached, Story, StoryBook, Watched,
    WhyKept, arrivals_in, ask_about_hints, ask_which_lore, kept_back, length_for_events,
    models_for, read_about_hints, read_the_watched, read_which_lore, scene_for, secrets_told,
    time_in_story, watch_for, what_events_do, where_events_stand,
};
pub use surprise::{Surprise, ask_to_surprise, read_surprises};
pub use talk::goes_somewhere;
pub use text::estimate_tokens;
pub use text_file::{TextChoice, story_as_text};
pub use tired::{NoPhrase, TiredPhrase, openings, same_tired, tired_phrase};
pub use tuning::{SettingFrom, Thinks, TurnSettings, settings_for};
pub use turns::{
    Arrival, ArrivalReason, Direction, DirectorQuestion, Form, Gone, Left, NextQuestion, NextTurn,
    Over, StopReason, Stretch, after_empty, arrivals, as_a_form, ask_the_director, ask_who_is_next,
    came_out, has_words, next_turn, read_the_director, read_the_form, read_who_is_next,
    says_it_again,
};

/// Gives types that hold private text a `Debug` that shows only their name.
macro_rules! private_debug {
    ($($name:ty),+ $(,)?) => {$(
        impl std::fmt::Debug for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(concat!(stringify!($name), " [private]"))
            }
        }
    )+};
}
pub(crate) use private_debug;
