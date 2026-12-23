//! The Ledger as one group sees it, while the story is at several places.

use std::collections::{HashMap, HashSet};

use inn_protocol::{LedgerChange, LedgerNotes, LedgerValue};
use uuid::Uuid;

use super::Ledger;
use super::form::{HIDDEN, Thing, things};
use super::page::Key;
use crate::memory::text::words;

impl Ledger {
    /// Without what comes from these messages, which nobody in the group heard:
    /// [`crate::story::left_out`]. They keep their place, so that positions still fit.
    ///
    /// One thing stays: where the user made a line secret there, everybody loses it
    /// here too. Otherwise what they took back would be told again. None if nothing is
    /// left out.
    ///
    /// What somebody has hidden is one list, which is written anew as a whole. After the
    /// groups have met it repeats things from messages that are left out, so those are
    /// taken off it here.
    pub(crate) fn of_group(&self, left_out: &[Uuid]) -> Option<Self> {
        if left_out.is_empty() {
            return None;
        }
        let left_out: HashSet<&Uuid> = left_out.iter().collect();
        let mut taken = Vec::new();
        let mut messages = self.messages.clone();
        let mut hidden = Hidden::default();
        for start in &self.settings.starts {
            hidden.here(&mut start.clone(), "");
        }
        for (at, message) in messages.iter_mut().enumerate() {
            if !left_out.contains(&message.id) {
                for change in &mut message.notes.changes {
                    hidden.here(change, &message.text);
                }
                continue;
            }
            message
                .changes()
                .for_each(|change| hidden.elsewhere(change));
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

/// What each of them has hidden, by where the group could know it from.
#[derive(Default)]
struct Hidden {
    here: HashMap<Uuid, Vec<Thing>>,
    elsewhere: HashMap<Uuid, Vec<Thing>>,
}

impl Hidden {
    fn list(change: &LedgerChange) -> Option<Vec<Thing>> {
        let is_list = matches!(Key::from(&change.line), Key::Other(name) if name == words(HIDDEN));
        match &change.now {
            Some(LedgerValue::Words(now)) if is_list => Some(things(now.expose())),
            _ => None,
        }
    }

    /// Notes what a message says that is left out.
    fn elsewhere(&mut self, change: &LedgerChange) {
        let here = self.here.entry(change.whose).or_default();
        let new = Self::list(change).into_iter().flatten();
        let new = new.filter(|thing| !thing.is_among(here));
        self.elsewhere.entry(change.whose).or_default().extend(new);
    }

    /// Takes off what is only repeated from such a message. What the text names is new
    /// here too.
    fn here(&mut self, change: &mut LedgerChange, text: &str) {
        let Some(mut list) = Self::list(change) else {
            return;
        };
        let before = list.len();
        if let Some(elsewhere) = self.elsewhere.get_mut(&change.whose) {
            elsewhere.retain(|thing| !thing.is_in(text));
            list.retain(|thing| !thing.is_among(elsewhere));
        }
        if list.len() < before {
            let left: Vec<String> = list.iter().map(Thing::written).collect();
            change.now = (!left.is_empty()).then(|| LedgerValue::Words(left.join(", ").into()));
        }
        self.here.entry(change.whose).or_default().extend(list);
    }
}
