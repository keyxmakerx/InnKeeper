//! Which lines the players of a shared story get. Until the rules are here, none.

use inn_protocol::{LedgerChange, LedgerNotes, LedgerSettings, SavedMessage};
use uuid::Uuid;

/// The open lines of each message, in the order of the messages, which are the
/// whole branch.
pub(crate) fn open_notes(messages: &[SavedMessage], _: &LedgerSettings) -> Vec<LedgerNotes> {
    vec![LedgerNotes::default(); messages.len()]
}

/// The secret lines of one persona at each message.
pub(crate) fn own_notes(
    messages: &[SavedMessage],
    _: &LedgerSettings,
    _: Uuid,
) -> Vec<LedgerNotes> {
    vec![LedgerNotes::default(); messages.len()]
}

/// Everyone's open lines after these messages, each with its value.
pub(crate) fn open_starts(_: &[SavedMessage], _: &LedgerSettings) -> Vec<LedgerChange> {
    Vec::new()
}
