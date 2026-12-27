//! Automatic memory: what a roleplay remembers, who knows it, and which of it
//! belongs in the next prompt.
//!
//! This module writes the request to the AI and reads the answer. It never
//! calls a model. A round looks like this:
//!
//! 1. [`Book::view`] works out what is remembered on the current branch.
//! 2. [`View::due`] says which messages should be read now, if any.
//! 3. [`View::ask`] writes the request. The app sends it.
//! 4. [`Book::read_answer`] stores the result as one new [`Run`], or changes
//!    nothing and says why. The answers to a [`Question`] that rode along come with it.
//! 5. [`View::choose`] picks what the next speaker is told, and
//!    [`View::recall`] the old messages that they are shown word for word.
//!
//! The app uses a [`Keeper`], which holds one roleplay's memory and messages and
//! does each of these steps.
//!
//! # Secrets
//!
//! A request lists only memories that everyone in its messages already knows, so
//! an answer cannot pass on a secret from anywhere else. A character counts as
//! knowing something only if they were there for all messages it came from. One
//! thing rests on the AI: if part of a batch was private to some, it must not mix
//! that into a memory it says came from the other messages. Ending a batch where
//! the people present change makes that rarer.
//!
//! If the AI says that someone else knows it too, they are still not told. The
//! claim is kept for the user to answer, with [`Book::tell`].
//!
//! Hidden and out of character messages are never sent.
//!
//! What an event led to comes in through [`Book::add_outcome`], without an AI.
//!
//! Three rules keep memory honest:
//!
//! - **Nothing is overwritten.** A run holds its own wording of each memory it
//!   changed. The newest wording from a run on the current branch counts, so
//!   rewinding or switching branch brings the older one back.
//! - **Nothing is marked as read until an answer was usable.** A bad answer
//!   leaves the messages waiting. If no model will read them, the app can go
//!   past them with [`Keeper::skip`], and they stay marked as not read.
//! - **The user's word wins.** Editing locks a memory. Changes to a locked one
//!   are held back for the user to accept, not applied. While their word cannot be
//!   read, no character is told the memory: see [`Book::set_unreadable`].

mod answer;
mod book;
mod choose;
pub(crate) mod json;
mod keeper;
mod question;
pub(crate) mod recall;
mod refusal;
mod repeat;
mod request;
pub(crate) mod text;
mod view;

#[cfg(test)]
mod tests;

pub use answer::{AnswerError, Outcome};
pub use book::{
    Book, Change, Edit, Fact, Kind, Knowers, Link, LinkKind, LinkState, LinkedBy, MessageRef, Note,
    Record, Run, Touched, Wording,
};
pub use choose::{Chosen, Moment, Viewer};
pub use keeper::{
    Action, AnotherLook, Asked, HeldChange, Keeper, MemoryReader, Remembering, ShownMemory,
    ShownVersion, SkippedRound,
};
pub use question::{Answered, Question, Subject};
pub use recall::{Comparable, Likeness};
pub use request::{Limits, MAX_TRIES, Message, Pending, PieceRef, Request};
pub(crate) use request::{shorten, when_and_where};
pub use view::{Branch, Cue, Remembered, Settings, Version, View};
