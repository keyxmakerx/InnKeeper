//! The contract between the server and the browser.
//!
//! Running `cargo test -p inn-protocol` rewrites the matching TypeScript in
//! `web/src/protocol`. CI fails if the committed copy is out of date.

mod accounts;
mod admin_accounts;
mod admin_backups;
mod admin_director;
mod admin_people;
mod admin_reports;
mod admin_services;
mod decide;
mod email;
mod error;
mod jobs;
mod joining;
mod ledger;
mod library;
mod map;
mod own;
mod passkeys;
mod pictures;
mod private;
mod records;
mod relay;
mod roleplay;
mod server;
mod service_usage;
mod settings;
mod setup;
mod shares;
mod speech;
mod story;
pub mod text;
mod together;
mod tuning;

pub use accounts::*;
pub use admin_accounts::*;
pub use admin_backups::*;
pub use admin_director::*;
pub use admin_people::*;
pub use admin_reports::*;
pub use admin_services::*;
pub use decide::*;
pub use email::*;
pub use error::*;
pub use jobs::*;
pub use joining::*;
pub use ledger::*;
pub use library::*;
pub use map::*;
pub use own::*;
pub use passkeys::*;
pub use pictures::*;
pub use private::*;
pub use records::*;
pub use relay::*;
pub use roleplay::*;
pub use server::*;
pub use service_usage::*;
pub use settings::*;
pub use setup::*;
pub use shares::*;
pub use speech::*;
pub use story::*;
pub use together::*;
pub use tuning::*;
