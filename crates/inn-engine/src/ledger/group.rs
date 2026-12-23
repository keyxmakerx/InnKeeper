//! The Ledger as one group sees it, while the story is at several places.

use std::collections::HashSet;

use inn_protocol::LedgerNotes;
use uuid::Uuid;

use super::Ledger;

impl Ledger {
    /// Without what comes from these messages, which nobody in the group heard:
    /// [`crate::story::left_out`]. They keep their place, so that positions still fit.
    ///
    /// One thing stays: where the user made a line secret there, everybody loses it
    /// here too. Otherwise what they took back would be told again. None if nothing is
    /// left out.
    pub(crate) fn of_group(&self, left_out: &[Uuid]) -> Option<Self> {
        if left_out.is_empty() {
            return None;
        }
        let left_out: HashSet<&Uuid> = left_out.iter().collect();
        let mut taken = Vec::new();
        let mut messages = self.messages.clone();
        for (at, message) in messages.iter_mut().enumerate() {
            if !left_out.contains(&message.id) {
                continue;
            }
            let hushed = message
                .changes()
                .filter(|one| one.by_hand && one.is_secret());
            taken.extend(hushed.map(|one| (at, one.clone())));
            message.hidden = true;
            message.text.clear();
            message.stamp = None;
            message.notes = LedgerNotes::default();
        }
        Some(Self {
            settings: self.settings.clone(),
            map: self.map.clone(),
            messages,
            taken,
            waiting: None,
        })
    }
}
