//! What an imported file held that a piece has no field for, so that exporting
//! an unchanged piece gives back the same file.

use std::collections::{BTreeMap, HashMap};

use inn_protocol::{
    BuiltInKind, KindRef, LedgerStart, Piece, Plan, PromptPlace, Reader, Section, Start, Voice,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

use super::headings::{Layout, Part, join, known_layout, split};

/// Where a file for other programs carries what only InnKeeper understands,
/// inside its `extensions`.
pub const EXTENSION: &str = "innkeeper";

/// The text fields of a card, by what they become.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    Description,
    Personality,
    Scenario,
    Instructions,
    End,
    Note,
    CreatorNotes,
}

/// Lives in [`Piece::kept`].
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Kept {
    /// The card or entry as it was read, without the texts that became
    /// sections. Anything the user has not changed is written from here.
    pub source: Map<String, Value>,
    /// Sections that were one whole field. They are written without a heading.
    pub whole: BTreeMap<Field, Uuid>,
    /// How the description marked its headings.
    #[serde(deserialize_with = "known_layout")]
    pub layout: Option<Layout>,
    /// The `@@` lines a lorebook entry began with.
    pub decorators: String,
    /// The place of an entry in its lorebook.
    pub at: Option<usize>,
    /// The card had no first message, but this many others.
    pub without_first: Option<usize>,
}

crate::private_debug!(Kept);

impl Kept {
    pub fn of(piece: &Piece) -> Self {
        serde_json::from_value(Value::Object(piece.kept.expose().clone())).unwrap_or_default()
    }

    pub fn store(&self, piece: &mut Piece) {
        piece.kept = to_map(self).into();
    }

    pub fn source<T: DeserializeOwned + Default>(&self) -> T {
        serde_json::from_value(Value::Object(self.source.clone())).unwrap_or_default()
    }

    pub fn rename_parts(piece: &mut Piece, sections: &HashMap<Uuid, Uuid>) {
        if piece.kept.expose().is_empty() {
            return;
        }
        let mut kept = Self::of(piece);
        kept.whole = kept
            .whole
            .iter()
            .filter_map(|(field, id)| Some((*field, *sections.get(id)?)))
            .collect();
        kept.store(piece);
    }

    /// Turns the text of a field into sections. A blank text gives none.
    pub fn read(
        &mut self,
        field: Field,
        title: &str,
        text: &str,
        (reader, place): (Reader, Option<PromptPlace>),
        split_headings: bool,
        new_id: &mut dyn FnMut() -> Uuid,
    ) -> Vec<Section> {
        if text.trim().is_empty() {
            return Vec::new();
        }
        let mut section = |Part { title, text }| Section {
            id: new_id(),
            title: title.into(),
            text: text.into(),
            reader,
            shows: None,
            traits: Vec::new(),
            locked: false,
            place,
        };
        if let Some((layout, parts)) = split_headings.then(|| split(text)).flatten() {
            self.layout = Some(layout);
            return parts.into_iter().map(section).collect();
        }
        let whole = section(Part {
            title: title.to_owned(),
            text: text.to_owned(),
        });
        self.whole.insert(field, whole.id);
        vec![whole]
    }

    /// The opposite of [`Self::read`]. `before` is the field in the source,
    /// which still holds the text if that was blank.
    pub fn write(&self, field: Field, sections: &[&Section], before: &str) -> String {
        if sections.is_empty() {
            return before.to_owned();
        }
        let whole = self.whole.get(&field);
        let parts: Vec<Part> = sections
            .iter()
            .enumerate()
            .map(|(index, section)| Part {
                title: if index == 0 && whole == Some(&section.id) {
                    String::new()
                } else {
                    section.title.expose().clone()
                },
                text: section.whole().into_owned(),
            })
            .collect();
        join(&self.layout.clone().unwrap_or_default(), &parts)
    }
}

/// Takes the text out of a source, unless it is blank and so has no section.
pub fn take_text(text: &mut String) {
    if !text.trim().is_empty() {
        text.clear();
    }
}

pub fn to_map(value: &impl Serialize) -> Map<String, Value> {
    match serde_json::to_value(value) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

/// A piece as a file carries it, for InnKeeper only.
#[derive(Clone, Serialize, Deserialize)]
pub struct Carried {
    pub piece: Piece,
    #[serde(default)]
    pub whole: BTreeMap<Field, Uuid>,
    #[serde(default, deserialize_with = "known_layout")]
    pub layout: Option<Layout>,
}

crate::private_debug!(Carried);

impl Carried {
    /// `piece` has fresh ids already, so that a file never holds the ids of
    /// private records.
    pub fn new(piece: &Piece) -> Self {
        let Kept { whole, layout, .. } = Kept::of(piece);
        Self {
            piece: bare(piece),
            whole,
            layout,
        }
    }

    /// Takes one out of a file. Files come from anywhere, so one that is
    /// damaged or too large counts as absent, and it cannot switch on anything
    /// that spends the user's money.
    pub fn take(extensions: &mut Map<String, Value>) -> Option<Self> {
        let mut carried: Self = serde_json::from_value(extensions.remove(EXTENSION)?).ok()?;
        carried.piece = bare(&carried.piece);
        switch_off_requests(&mut carried.piece);
        count_from_the_beginning(&mut carried.piece.plan);
        carried.piece.check().ok()?;
        Some(carried)
    }

    /// The piece, with what the rest of the file says it was made from.
    pub fn restore(&self, read: &Kept) -> Piece {
        let mut piece = self.piece.clone();
        Kept {
            whole: self.whole.clone(),
            layout: self.layout.clone(),
            ..read.clone()
        }
        .store(&mut piece);
        piece
    }
}

/// Everything that would make AI requests of its own. For anything that comes
/// from outside, only the user may switch it on.
pub fn switch_off_requests(piece: &mut Piece) {
    piece.usage.when_it_fits = false;
    if let Some(plan) = &mut piece.plan {
        for start in &mut plan.starts {
            if let Start::Reached { watched, .. } = start {
                *watched = false;
            }
        }
        for outcome in &mut plan.outcomes {
            outcome.watched = false;
        }
    }
}

/// For an event that leaves its story, whose length means nothing in another one.
fn count_from_the_beginning<Id>(plan: &mut Option<Plan<Id>>) {
    if let Some(plan) = plan {
        // A file has no people in it whose secret could come out.
        plan.reveals = None;
    }
    for start in plan.iter_mut().flat_map(|plan| &mut plan.starts) {
        if let Start::Sometime { since, .. } = start {
            *since = 0;
        }
    }
}

/// Without what only means something in the user's own records. A kind the user
/// made is a record too, and its id would be the same in all their files. Taken apart
/// without `..`, so that a new field does not compile until somebody decides whether
/// files hold it.
fn bare(piece: &Piece) -> Piece {
    let Piece {
        id,
        kind,
        name,
        summary,
        picture: _,
        accent,
        tags,
        creator,
        age,
        nicknames,
        sections,
        importance,
        usage,
        place,
        links,
        ties,
        spoiler,
        voice,
        drafted_from_private: _,
        drafted_from_outside: _,
        for_story: _,
        shipped: _,
        left_empty: _,
        // When it was made is for its owner alone.
        made: _,
        plan,
        // What a player wishes and does not want is nobody else's, and no file brings
        // any in.
        limits: _,
        wishes: _,
        kept: _,
    } = piece;
    let mut plan = plan.clone();
    count_from_the_beginning(&mut plan);
    Piece {
        id: *id,
        kind: match kind {
            KindRef::Own(_) => KindRef::BuiltIn(BuiltInKind::Other),
            built_in => *built_in,
        },
        name: name.clone(),
        summary: summary.clone(),
        picture: None,
        accent: *accent,
        tags: tags.clone(),
        creator: creator.clone(),
        age: *age,
        nicknames: nicknames.clone(),
        sections: sections.clone(),
        importance: *importance,
        usage: usage.clone(),
        place: *place,
        links: links.clone(),
        ties: ties.clone(),
        spoiler: *spoiler,
        voice: voice.clone().map(|voice| Voice {
            books: Vec::new(),
            // The export dialog does not show it, and some of it can be secret.
            ledger: LedgerStart::default(),
            ..voice
        }),
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        left_empty: Vec::new(),
        made: None,
        plan,
        limits: Vec::new(),
        wishes: Vec::new(),
        kept: Default::default(),
    }
}

/// Whether two pieces say the same, whatever their ids.
pub fn same(a: &Piece, b: &Piece) -> bool {
    let plain = |piece: &Piece| {
        let mut piece = [bare(piece)];
        let mut next = 0;
        super::renew_ids(&mut piece, &mut || {
            next += 1;
            Uuid::from_u128(next)
        });
        piece
    };
    // Renewed ids would hide whom these lead to.
    let leads_nowhere = |piece: &Piece| piece.links.is_empty() && piece.ties.is_empty();
    leads_nowhere(a) && leads_nowhere(b) && plain(a) == plain(b)
}
