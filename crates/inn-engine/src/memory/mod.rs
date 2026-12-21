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
//!    nothing and says why.
//! 5. [`View::choose`] picks what the next speaker is told.
//!
//! What an event led to comes in through [`Book::add_outcome`], without an AI.
//!
//! Three rules keep memory honest:
//!
//! - **Nothing is overwritten.** A run holds its own wording of each memory it
//!   changed. The newest wording from a run on the current branch counts, so
//!   rewinding or switching branch brings the older one back.
//! - **Nothing is marked as read until an answer was usable.** A bad answer
//!   leaves the messages waiting.
//! - **The user's word wins.** Editing locks a memory. Changes to a locked one
//!   are held back for the user to accept, not applied.

mod answer;
mod book;
mod choose;
mod json;
mod request;
mod text;
mod view;

#[cfg(test)]
mod tests;

pub use answer::{AnswerError, Outcome};
pub use book::{
    Book, Change, Edit, Fact, Kind, Knowers, MessageRef, Note, Record, Run, Touched, Wording,
};
pub use choose::{Chosen, Moment, Viewer};
pub use request::{Importance, Limits, MAX_TRIES, Message, Pending, PieceRef, Request};
pub use view::{Branch, Remembered, Settings, Version, View};
