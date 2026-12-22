//! Builds requests for AI services and parses their streamed replies.
//!
//! Used by the server's relay and, for a user's own services, in the browser.
//! No network in this crate: the caller sends the [`HttpCall`] and feeds what
//! comes back to a [`ReplyParser`]. See section 7 of `docs/architecture.md`.
//!
//! Formats follow each service's public documentation as of December 2026.
//! `docs/ai-services.md` lists the pages and the differences handled here.

mod choices;
mod decide;
mod failure;
mod models;
mod reply;
mod request;
mod service;
mod settings;
mod tools;

pub use choices::{choices_fit, read_choices};
pub use decide::{Decisions, decide_call, decision_fits, read_decisions};
pub use failure::failure;
pub use models::{ModelInfo, models_call, parse_models};
pub use reply::ReplyParser;
pub use request::{Chat, chat_call};
pub use service::{Caller, HttpCall, Method, Service};
