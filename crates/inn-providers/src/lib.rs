//! Builds requests for AI services and parses what comes back.
//!
//! Used by the server's relay and, for a user's own services, in the browser.
//! No network in this crate: the caller sends the [`HttpCall`] and feeds what
//! comes back to a [`ReplyParser`]. See section 7 of `docs/architecture.md`.
//!
//! Formats follow each service's public documentation as of December 2026.
//! `docs/ai-services.md` lists the pages and the differences handled here.

mod choices;
mod comfy;
mod decide;
mod failure;
mod models;
mod pictures;
mod reply;
mod request;
mod service;
mod service_usage;
mod settings;
mod speech;
mod tools;

pub use choices::{choices_fit, read_choices};
pub use comfy::{Chance, ComfyJob, Heard, check_version, read_workflow, workflow_writes};
pub use decide::{Decisions, decide_call, decision_fits, read_decisions};
pub use failure::failure;
pub use models::{ModelInfo, models_call, parse_models};
pub use pictures::{
    keeps_record, picture_call, picture_fits, picture_words, read_picture, record_call, setup_fits,
};
pub use reply::ReplyParser;
pub use request::{Chat, chat_call};
pub use service::{Caller, HttpCall, Method, Service};
pub use service_usage::{read_usage, usage_call};
pub use speech::{is_sound, read_voices, speech_call, speech_fits, voices_call};
