//! The Ledger as one group sees it, while the story is at several places.

use std::collections::{BTreeSet, HashMap, HashSet};

use inn_protocol::{LedgerChange, LedgerNotes, LedgerValue};
use uuid::Uuid;

use super::Ledger;
use super::form::{HIDDEN, Thing, things};
use super::page::Key;
use crate::memory::recall::terms;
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
                // One that no longer counts tells the group nothing.
                let mut notes = std::mem::take(&mut message.notes.changes);
                for change in notes.iter_mut().filter(|change| message.counts(change)) {
                    hidden.here(change, &message.text);
                }
                message.notes.changes = notes;
                continue;
            }
            // Also from one that no longer counts, because a later list may repeat it.
            let theirs = &message.notes.changes;
            theirs.iter().for_each(|change| hidden.elsewhere(change));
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

/// What each of them has hidden, as the group heard it and as it was told elsewhere.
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
        let list = Self::list(change).into_iter().flatten();
        self.elsewhere.entry(change.whose).or_default().extend(list);
    }

    /// Takes off what is only repeated from such a message: a thing, or what became of
    /// it there, such as where it lies now. What the text names is new here too.
    fn here(&mut self, change: &mut LedgerChange, text: &str) {
        let Some(list) = Self::list(change) else {
            return;
        };
        let known = self.here.entry(change.whose).or_default();
        if let Some(elsewhere) = self.elsewhere.get(&change.whose) {
            let as_heard = |thing: &Thing| Self::as_heard(thing, known, elsewhere, text);
            let mut left: Vec<String> = Vec::new();
            for thing in list.iter().filter_map(as_heard) {
                let thing = thing.written();
                if !left.contains(&thing) {
                    left.push(thing);
                }
            }
            if left != list.iter().map(Thing::written).collect::<Vec<_>>() {
                change.now = (!left.is_empty()).then(|| LedgerValue::Words(left.join(", ").into()));
            }
        }
        known.extend(Self::list(change).into_iter().flatten());
    }

    /// The thing without what only the others heard. None if that is all of it.
    fn as_heard(thing: &Thing, known: &[Thing], elsewhere: &[Thing], text: &str) -> Option<Thing> {
        let same = |all: &[Thing]| -> BTreeSet<String> {
            let all = all.iter().filter(|other| other.is(thing));
            all.flat_map(Thing::all_terms).collect()
        };
        let mut heard = same(known);
        heard.extend(terms([text]));
        let theirs = same(elsewhere);
        let is_told = |term: &String| theirs.contains(term) && !heard.contains(term);
        if !thing.all_terms().iter().any(is_told) {
            return Some(thing.clone());
        }
        let before = known.iter().rev().find(|other| other.is(thing));
        let before = before.cloned();
        before.or_else(|| thing.is_in(text).then(|| thing.without_state()))
    }
}
