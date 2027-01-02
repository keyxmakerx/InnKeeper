//! From an item in the public library to pieces of the user's own.

use std::collections::{BTreeMap, HashMap};

use inn_protocol::*;
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use super::ImportedBook;
use super::kept::switch_off_requests;
use super::publish::{Numbers, block};

/// A user's own copy of a published item. Each piece, book, scene and kind
/// becomes a record of its own.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Copied {
    pub subject: CopiedSubject,
    pub books: Vec<ImportedBook>,
    /// Kinds the user did not have yet.
    pub kinds: Vec<Kind>,
    pub pictures: Vec<CopiedPicture>,
    /// Matches the copy with the item, for taking an update later.
    pub numbers: Numbers,
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum CopiedSubject {
    Character(Box<Piece>),
    Lorebook,
    /// The scene, and its cast in the order of the item.
    Scene(Box<Scene>, Vec<Piece>),
    /// They go into a story, by [`take_maps`](crate::map::take_maps).
    Map,
}

/// A picture belongs to one record, so one that is used twice is saved twice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct CopiedPicture {
    /// Its number in the item.
    pub number: u16,
    /// What to save it as.
    pub id: Uuid,
    pub record: Uuid,
}

crate::private_debug!(Copied, CopiedSubject);

/// Copies an item that has passed `check`. `creator` is the pen name, and
/// `kinds` are the user's own. Nothing in the copy makes AI requests by itself
/// until the user switches that on.
pub fn copy_story(
    story: &PublicStory,
    creator: &str,
    kinds: &[Kind],
    new_id: &mut dyn FnMut() -> Uuid,
) -> Copied {
    let mut out = Copier {
        creator: creator.to_owned().into(),
        ids: HashMap::new(),
        outcomes: HashMap::new(),
        kinds: HashMap::new(),
        pictures: Vec::new(),
        new_id,
    };
    // Every piece needs its id before anything can refer to it.
    for piece in story.pieces() {
        let id = (out.new_id)();
        out.ids.insert(piece.number, id);
        for outcome in piece.plan.iter().flat_map(|plan| &plan.outcomes) {
            let id = (out.new_id)();
            out.outcomes.insert((piece.number, outcome.id), id);
        }
    }
    let mut new_kinds = Vec::new();
    for kind in &story.kinds {
        let PublicKind {
            number,
            name,
            accent,
            icon,
            people,
        } = kind;
        let same = |own: &&Kind| {
            own.name == *name && own.accent == *accent && own.icon == *icon && own.people == *people
        };
        let id = kinds.iter().find(same).map_or_else(
            || {
                let id = (out.new_id)();
                new_kinds.push(Kind {
                    id,
                    name: name.clone(),
                    accent: *accent,
                    icon: *icon,
                    people: *people,
                    starts_with: KindStart::default(),
                });
                id
            },
            |own| own.id,
        );
        out.kinds.insert(*number, id);
    }

    let books: Vec<(ImportedBook, Option<u16>)> = story
        .books
        .iter()
        .map(|book| (out.book(book), book.owner))
        .collect();
    let mut subject = match &story.body {
        PublicBody::Character(piece) => CopiedSubject::Character(Box::new(out.piece(piece))),
        PublicBody::Lorebook => CopiedSubject::Lorebook,
        PublicBody::Map(_) => CopiedSubject::Map,
        PublicBody::Scene(scene) => {
            let (mut scene, cast) = out.scene(scene);
            scene.books = books.iter().map(|(book, _)| book.book.id).collect();
            CopiedSubject::Scene(Box::new(scene), cast)
        }
    };
    let mut books_out: Vec<ImportedBook> = Vec::new();
    let mut owned = Vec::new();
    for (book, owner) in books {
        if let Some(owner) = owner.and_then(|number| out.ids.get(&number)) {
            owned.push((book.book.id, *owner));
        }
        books_out.push(book);
    }
    let people = match &mut subject {
        CopiedSubject::Character(piece) => std::slice::from_mut(&mut **piece),
        CopiedSubject::Lorebook | CopiedSubject::Map => &mut [],
        CopiedSubject::Scene(_, cast) => cast,
    };
    let everyone = people
        .iter_mut()
        .chain(books_out.iter_mut().flat_map(|book| &mut book.pieces));
    let mut parts: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for piece in everyone {
        let sections = piece.sections.iter().map(|section| section.id);
        parts.insert(piece.id, sections.collect());
        if let Some(voice) = &mut piece.voice {
            let own = owned.iter().filter(|(_, owner)| *owner == piece.id);
            voice.books = own.map(|(book, _)| *book).collect();
        }
    }

    // What a secret belongs to can come after the event.
    for piece in story.pieces() {
        let Some(reveals) = piece.plan.as_ref().and_then(|plan| plan.reveals) else {
            continue;
        };
        let reveals = out.ids.get(&reveals.piece).and_then(|id| {
            let section = parts.get(id)?.get(usize::from(reveals.section))?;
            Some(Reveals {
                piece: *id,
                section: *section,
            })
        });
        let id = out.ids[&piece.number];
        let mut copies = books_out.iter_mut().flat_map(|book| &mut book.pieces);
        let copy = copies.find(|copy| copy.id == id);
        if let Some(plan) = copy.and_then(|copy| copy.plan.as_mut()) {
            plan.reveals = reveals;
        }
    }

    let given: BTreeMap<Uuid, u16> = out.ids.iter().map(|(number, id)| (*id, *number)).collect();
    Copied {
        subject,
        books: books_out,
        kinds: new_kinds,
        pictures: out.pictures,
        numbers: Numbers::from_given(given),
    }
}

fn private_reader(reader: PublicReader) -> Reader {
    match reader {
        PublicReader::Everyone => Reader::Everyone,
        PublicReader::Character => Reader::Character,
        PublicReader::Narrator => Reader::Narrator,
    }
}

struct Copier<'a> {
    creator: Private<String>,
    ids: HashMap<u16, Uuid>,
    outcomes: HashMap<(u16, u16), Uuid>,
    kinds: HashMap<u16, Uuid>,
    pictures: Vec<CopiedPicture>,
    new_id: &'a mut dyn FnMut() -> Uuid,
}

impl Copier<'_> {
    fn picture(&mut self, number: Option<u16>, record: Uuid) -> Option<Uuid> {
        let number = number?;
        let id = (self.new_id)();
        self.pictures.push(CopiedPicture { number, id, record });
        Some(id)
    }

    fn known(&self, numbers: &[u16]) -> Vec<Uuid> {
        let ids = numbers.iter().filter_map(|number| self.ids.get(number));
        ids.copied().collect()
    }

    fn ties(&mut self, ties: &[PublicTie]) -> Vec<Tie> {
        let mut private = |tie: &PublicTie| {
            let PublicTie {
                to,
                name,
                what,
                line,
                reader,
            } = tie;
            Tie {
                id: (self.new_id)(),
                to: to.and_then(|number| self.ids.get(&number).copied()),
                name: name.clone(),
                what: what.clone(),
                line: line.clone(),
                reader: private_reader(*reader),
            }
        };
        ties.iter().map(&mut private).collect()
    }

    fn sections(&mut self, sections: &[PublicSection]) -> Vec<Section> {
        let mut private = |section: &PublicSection| {
            let PublicSection {
                title,
                text,
                reader,
                place,
                shows,
                traits,
            } = section;
            Section {
                id: (self.new_id)(),
                title: title.clone(),
                text: text.clone(),
                reader: private_reader(*reader),
                locked: false,
                place: *place,
                shows: *shows,
                traits: traits.clone(),
            }
        };
        sections.iter().map(&mut private).collect()
    }

    fn piece(&mut self, piece: &PublicPiece) -> Piece {
        let PublicPiece {
            number,
            kind,
            name,
            summary,
            picture,
            accent,
            tags,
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
            plan,
        } = piece;
        let id = self.ids[number];
        let mut piece = Piece {
            id,
            kind: match kind {
                PublicKindRef::BuiltIn(kind) => KindRef::BuiltIn(*kind),
                PublicKindRef::Own(number) => self
                    .kinds
                    .get(number)
                    .map_or(KindRef::BuiltIn(BuiltInKind::Other), |id| KindRef::Own(*id)),
            },
            name: name.clone(),
            summary: summary.clone(),
            picture: self.picture(*picture, id),
            accent: *accent,
            tags: tags.clone(),
            creator: self.creator.clone(),
            age: *age,
            nicknames: nicknames.clone(),
            sections: self.sections(sections),
            importance: *importance,
            usage: usage.clone(),
            place: *place,
            links: self.known(links),
            ties: self.ties(ties),
            spoiler: *spoiler,
            voice: voice.as_ref().map(|voice| self.voice(voice)),
            plan: plan.as_ref().map(|plan| self.plan(plan, *number)),
            limits: Vec::new(),
            wishes: Vec::new(),
            kept: Private::default(),
            drafted_from_private: false,
            drafted_from_outside: false,
            for_story: false,
            shipped: false,
            left_empty: Vec::new(),
            made: None,
        };
        switch_off_requests(&mut piece);
        piece
    }

    fn voice(&mut self, voice: &PublicVoice) -> Voice {
        let PublicVoice {
            called,
            openings,
            examples,
            talkativeness,
            wordiness,
            playable,
        } = voice;
        let mut opening = |opening: &PublicOpening| {
            let PublicOpening {
                title,
                text,
                group,
                stamp,
            } = opening;
            Opening {
                id: (self.new_id)(),
                title: title.clone(),
                text: text.clone(),
                group: *group,
                stamp: stamp.clone(),
            }
        };
        Voice {
            called: called.clone(),
            openings: openings.iter().map(&mut opening).collect(),
            examples: examples.clone(),
            talkativeness: *talkativeness,
            wordiness: *wordiness,
            playable: *playable,
            books: Vec::new(),
            ledger: LedgerStart::default(),
        }
    }

    fn plan(&self, plan: &Plan<u16>, number: u16) -> Plan<Uuid> {
        let Plan {
            starts,
            lasts,
            outcomes,
            again,
            // Set once every section has its id.
            reveals: _,
        } = plan;
        let start = |start: &Start<u16>| {
            Some(match start {
                Start::AfterMessages { messages } => Start::AfterMessages {
                    messages: *messages,
                },
                Start::Sometime { from, until, .. } => Start::Sometime {
                    since: 0,
                    from: *from,
                    until: *until,
                },
                Start::Words(words) => Start::Words(words.clone()),
                Start::Chance { percent } => Start::Chance { percent: *percent },
                Start::AtTime { day, time } => Start::AtTime {
                    day: *day,
                    time: *time,
                },
                Start::Reached { point, watched } => Start::Reached {
                    point: point.clone(),
                    watched: *watched,
                },
                Start::AfterEvent { event, outcome } => Start::AfterEvent {
                    event: *self.ids.get(event)?,
                    outcome: match outcome {
                        Some(outcome) => Some(*self.outcomes.get(&(*event, *outcome))?),
                        None => None,
                    },
                },
            })
        };
        let outcome = |outcome: &Outcome<u16>| {
            let Outcome {
                id,
                point,
                watched,
                fact,
                unnoticed,
            } = outcome;
            Outcome {
                id: self.outcomes[&(number, *id)],
                point: point.clone(),
                watched: *watched,
                fact: fact.clone(),
                unnoticed: *unnoticed,
            }
        };
        Plan {
            starts: starts.iter().filter_map(start).collect(),
            lasts: *lasts,
            outcomes: outcomes.iter().map(outcome).collect(),
            again: *again,
            reveals: None,
        }
    }

    fn book(&mut self, book: &PublicBook) -> ImportedBook {
        let PublicBook {
            name,
            summary,
            picture,
            tags,
            look_back,
            // Goes with the character's voice.
            owner: _,
            pieces,
        } = book;
        let id = (self.new_id)();
        ImportedBook {
            book: Book {
                id,
                name: name.clone(),
                summary: summary.clone(),
                picture: self.picture(*picture, id),
                tags: tags.clone(),
                creator: self.creator.clone(),
                look_back: *look_back,
                kept: Private::default(),
                drafted_from_private: false,
                drafted_from_outside: false,
                for_story: false,
                shipped: false,
            },
            pieces: pieces.iter().map(|piece| self.piece(piece)).collect(),
        }
    }

    /// Without its lorebooks, which the caller adds.
    fn scene(&mut self, scene: &PublicScene) -> (Scene, Vec<Piece>) {
        let PublicScene {
            name,
            summary,
            picture,
            tags,
            sections,
            cast,
            groups,
            narrator,
            turns,
            openings,
            page,
            // It goes below the copy, by [`take_maps`](crate::map::take_maps).
            map: _,
        } = scene;
        let id = (self.new_id)();
        let group_ids: HashMap<u16, Uuid> = groups
            .iter()
            .map(|group| (group.number, (self.new_id)()))
            .collect();
        let mut pieces = Vec::new();
        let mut members = Vec::new();
        for member in cast {
            let PublicCastMember {
                piece,
                importance,
                group,
            } = member;
            let piece = self.piece(piece);
            members.push(CastMember {
                piece: piece.id,
                importance: *importance,
                group: group.and_then(|number| group_ids.get(&number).copied()),
            });
            pieces.push(piece);
        }
        let mut blocks = Vec::new();
        for shown in &page.blocks {
            let picture = match shown {
                Block::Picture { picture, .. } => self.picture(Some(*picture), id),
                _ => None,
            };
            blocks.extend(block(shown, picture));
        }
        let scene = Scene {
            id,
            name: name.clone(),
            summary: summary.clone(),
            picture: self.picture(*picture, id),
            tags: tags.clone(),
            creator: self.creator.clone(),
            sections: self.sections(sections),
            cast: members,
            groups: groups
                .iter()
                .map(|PublicCastGroup { number, name }| CastGroup {
                    id: group_ids[number],
                    name: name.clone(),
                })
                .collect(),
            books: Vec::new(),
            narrator: narrator.clone(),
            turns: *turns,
            openings: openings
                .iter()
                .map(|opening| {
                    let PublicSceneOpening {
                        title,
                        text,
                        speaker,
                        stage,
                        stamp,
                    } = opening;
                    SceneOpening {
                        id: (self.new_id)(),
                        title: title.clone(),
                        text: text.clone(),
                        speaker: speaker.and_then(|number| self.ids.get(&number).copied()),
                        stage: self.known(stage),
                        stamp: stamp.clone(),
                    }
                })
                .collect(),
            page: Page {
                accent: page.accent,
                blocks,
            },
            // The receiver's own choice.
            level: None,
            // A stranger's words are no instructions of the user's.
            note: None,
            drafted_from_private: false,
            drafted_from_outside: false,
            shipped: false,
            made: None,
        };
        (scene, pieces)
    }
}
