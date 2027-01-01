//! From the user's private pieces to an item in the public library.
//!
//! Every private type is taken apart here field by field, without `..`. So a
//! new field does not compile until somebody decides whether it is published.

use std::collections::{BTreeMap, HashMap};
use std::fmt;

use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::book_owner;
use super::ties::going_along;

/// Which number stands for which private id in one published item. Keep it with
/// the user's encrypted data and give it back for the next revision, so that
/// every number keeps its meaning.
///
/// It names private records, so it must never be part of a request. For a private
/// share start with an empty one every time, or two receivers could see that
/// they were given the same thing.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Numbers {
    given: BTreeMap<Uuid, u16>,
    /// Never given again, even when a piece is taken out of the item.
    used: u16,
}

crate::private_debug!(Numbers);

impl Numbers {
    pub(super) fn from_given(given: BTreeMap<Uuid, u16>) -> Self {
        Self {
            used: given.values().copied().max().unwrap_or_default(),
            given,
        }
    }

    pub fn all(&self) -> impl Iterator<Item = (Uuid, u16)> {
        self.given.iter().map(|(id, number)| (*id, *number))
    }

    /// The number that was given to this id, if any.
    pub(crate) fn known(&self, id: Uuid) -> Option<u16> {
        self.given.get(&id).copied()
    }

    /// The id that this number was given to.
    pub(crate) fn id(&self, number: u16) -> Option<Uuid> {
        let mut given = self.given.iter();
        given.find_map(|(id, known)| (*known == number).then_some(*id))
    }

    fn of(&mut self, id: Uuid) -> Result<u16, PublishError> {
        if let Some(number) = self.given.get(&id) {
            return Ok(*number);
        }
        self.used = self.used.checked_add(1).ok_or(PublishError::TooMany)?;
        self.given.insert(id, self.used);
        Ok(self.used)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PublishError {
    /// The item would need more numbers than there are.
    TooMany,
    /// The kind of this piece is not among those given, perhaps because it was
    /// deleted. The user has to pick another first, since the kind decides
    /// whether an age is needed.
    KindMissing { piece: Uuid },
}

impl fmt::Display for PublishError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::TooMany => "too many things in one item",
            Self::KindMissing { .. } => "the kind of a piece is missing",
        })
    }
}

impl std::error::Error for PublishError {}

#[derive(Clone, Copy)]
pub enum Subject<'a> {
    Character(&'a Piece),
    /// The first of the books.
    Lorebook,
    Scene(&'a Scene, &'a [Piece]),
}

/// What the user chose to publish. Nothing else is, whatever these refer to.
#[derive(Clone, Copy)]
pub struct Selection<'a> {
    pub subject: Subject<'a>,
    /// Only the lorebooks that the user ticked, with their pieces.
    pub books: &'a [(&'a Book, &'a [Piece])],
    /// The kinds the user made. Those in use are published.
    pub kinds: &'a [Kind],
    /// All of the user's characters, also those that are not in the item. They
    /// only tell whom each lorebook belongs to.
    pub characters: &'a [&'a Piece],
    /// Ties to somebody who is not in the item that the user ticked. See
    /// [`Published::ties_left_out`].
    pub ties: &'a [Uuid],
}

pub struct Published {
    /// Show this to the user, then call `check` on it and send it unchanged.
    pub story: PublicStory,
    /// The private pictures to redraw and send, in the order of their numbers.
    pub pictures: Vec<Uuid>,
    /// Ties to somebody who is not in the item. They stay behind unless they are ticked.
    pub ties_left_out: Vec<Uuid>,
}

crate::private_debug!(Subject<'_>, Selection<'_>, Published);

pub fn publish(selection: Selection, numbers: &mut Numbers) -> Result<Published, PublishError> {
    let Selection {
        subject,
        books,
        kinds,
        characters,
        ties,
    } = selection;
    let people: Vec<&Piece> = match subject {
        Subject::Character(piece) => vec![piece],
        Subject::Lorebook => Vec::new(),
        Subject::Scene(scene, cast) => cast
            .iter()
            .filter(|piece| scene.cast.iter().any(|member| member.piece == piece.id))
            .collect(),
    };
    let pieces: HashMap<Uuid, &Piece> = people
        .iter()
        .copied()
        .chain(books.iter().flat_map(|(_, pieces)| *pieces))
        .map(|piece| (piece.id, piece))
        .collect();
    let mut out = Publisher {
        numbers,
        pieces,
        kinds,
        kinds_used: Vec::new(),
        pictures: Vec::new(),
        ties,
        ties_left_out: Vec::new(),
    };
    let body = match subject {
        Subject::Character(piece) => PublicBody::Character(Box::new(out.piece(piece)?)),
        Subject::Lorebook => PublicBody::Lorebook,
        Subject::Scene(scene, cast) => PublicBody::Scene(Box::new(out.scene(scene, cast)?)),
    };
    let books = books
        .iter()
        .map(|(book, pieces)| {
            // One that several characters share belongs to nobody, also when
            // only one of them is published.
            let owner = book_owner(book.id, characters.iter().copied());
            let owner = owner.filter(|id| out.pieces.contains_key(id));
            out.book(book, pieces, owner)
        })
        .collect::<Result<_, _>>()?;
    Ok(Published {
        story: PublicStory {
            body,
            kinds: out.kinds_used,
            books,
        },
        pictures: out.pictures,
        ties_left_out: out.ties_left_out,
    })
}

struct Publisher<'a> {
    numbers: &'a mut Numbers,
    pieces: HashMap<Uuid, &'a Piece>,
    kinds: &'a [Kind],
    kinds_used: Vec<PublicKind>,
    pictures: Vec<Uuid>,
    ties: &'a [Uuid],
    ties_left_out: Vec<Uuid>,
}

impl Publisher<'_> {
    fn picture(&mut self, picture: Option<Uuid>) -> Result<Option<u16>, PublishError> {
        let Some(picture) = picture else {
            return Ok(None);
        };
        let at = self.pictures.iter().position(|known| *known == picture);
        let at = at.unwrap_or_else(|| {
            self.pictures.push(picture);
            self.pictures.len() - 1
        });
        u16::try_from(at)
            .map(Some)
            .map_err(|_| PublishError::TooMany)
    }

    fn kind(&mut self, piece: Uuid, kind: KindRef) -> Result<PublicKindRef, PublishError> {
        let id = match kind {
            KindRef::BuiltIn(kind) => return Ok(PublicKindRef::BuiltIn(kind)),
            KindRef::Own(id) => id,
        };
        let Some(kind) = self.kinds.iter().find(|kind| kind.id == id) else {
            return Err(PublishError::KindMissing { piece });
        };
        let number = self.numbers.of(id)?;
        if !self.kinds_used.iter().any(|used| used.number == number) {
            let Kind {
                id: _,
                name,
                accent,
                icon,
                people,
                starts_with: _,
            } = kind;
            self.kinds_used.push(PublicKind {
                number,
                name: text(name),
                accent: *accent,
                icon: *icon,
                people: *people,
            });
        }
        Ok(PublicKindRef::Own(number))
    }

    fn piece(&mut self, piece: &Piece) -> Result<PublicPiece, PublishError> {
        let Piece {
            id,
            kind,
            name,
            summary,
            picture,
            accent,
            tags,
            // The pen name takes its place.
            creator: _,
            age,
            nicknames,
            sections: parts,
            importance,
            usage: when,
            place,
            links,
            ties: _,
            spoiler,
            voice,
            plan,
            // The screen asks the user to read it over first.
            drafted_from_private: _,
            drafted_from_outside: _,
            // When it was made is for its owner alone.
            made: _,
            // Which story of theirs it was made for is nobody else's either.
            for_story: _,
            shipped: _,
            left_empty: _,
            // What its player wishes and does not want is nobody else's.
            limits: _,
            wishes: _,
            kept: _,
        } = piece;
        Ok(PublicPiece {
            number: self.numbers.of(*id)?,
            kind: self.kind(*id, *kind)?,
            name: text(name),
            summary: text(summary),
            picture: self.picture(*picture)?,
            accent: *accent,
            tags: texts(tags),
            age: *age,
            nicknames: texts(nicknames),
            sections: sections(parts),
            importance: *importance,
            usage: usage(when),
            place: *place,
            links: self.known(links)?,
            ties: self.ties(piece)?,
            spoiler: *spoiler,
            voice: voice.as_ref().map(public_voice),
            plan: match plan {
                Some(plan) => Some(self.plan(plan)?),
                None => None,
            },
        })
    }

    fn ties(&mut self, piece: &Piece) -> Result<Vec<PublicTie>, PublishError> {
        let going = going_along(piece, &self.pieces, self.ties, &[], &mut self.ties_left_out);
        let mut public = Vec::new();
        for tie in &going {
            let Tie {
                id: _,
                to,
                name,
                what,
                line,
                reader,
            } = tie;
            let Some(reader) = public_reader(*reader) else {
                continue;
            };
            public.push(PublicTie {
                to: match to {
                    Some(to) => Some(self.numbers.of(*to)?),
                    None => None,
                },
                name: text(name),
                what: text(what),
                line: text(line),
                reader,
            });
        }
        Ok(public)
    }

    /// Numbers of the pieces that are in the item. Others are not mentioned.
    fn known(&mut self, ids: &[Uuid]) -> Result<Vec<u16>, PublishError> {
        ids.iter()
            .filter(|id| self.pieces.contains_key(id))
            .map(|id| self.numbers.of(*id))
            .collect()
    }

    /// None if whose secret it is does not come along, or the secret itself does not.
    fn reveals(&mut self, reveals: Reveals<Uuid>) -> Result<Option<Reveals<u16>>, PublishError> {
        let of = self.pieces.get(&reveals.piece);
        let mut public = of
            .iter()
            .flat_map(|piece| &piece.sections)
            .filter(is_public);
        let Some(at) = public.position(|section| section.id == reveals.section) else {
            return Ok(None);
        };
        Ok(Some(Reveals {
            piece: self.numbers.of(reveals.piece)?,
            section: u16::try_from(at).map_err(|_| PublishError::TooMany)?,
        }))
    }

    fn plan(&mut self, plan: &Plan<Uuid>) -> Result<Plan<u16>, PublishError> {
        let Plan {
            starts,
            lasts,
            outcomes,
            again,
            reveals,
        } = plan;
        let mut public = Plan {
            starts: Vec::new(),
            lasts: *lasts,
            outcomes: Vec::new(),
            again: *again,
            reveals: match reveals {
                Some(reveals) => self.reveals(*reveals)?,
                None => None,
            },
        };
        for start in starts {
            public.starts.push(match start {
                Start::AfterMessages { messages } => Start::AfterMessages {
                    messages: *messages,
                },
                // The new story is not as long as this one was by then.
                Start::Sometime { from, until, .. } => Start::Sometime {
                    since: 0,
                    from: *from,
                    until: *until,
                },
                Start::Words(words) => Start::Words(triggers(words)),
                Start::Chance { percent } => Start::Chance { percent: *percent },
                Start::AtTime { day, time } => Start::AtTime {
                    day: *day,
                    time: *time,
                },
                Start::Reached { point, watched } => Start::Reached {
                    point: text(point),
                    watched: *watched,
                },
                Start::AfterEvent { event, outcome } => {
                    let plan = self.pieces.get(event).and_then(|it| it.plan.as_ref());
                    let is_known = plan.is_some_and(|plan| {
                        outcome.is_none_or(|id| plan.outcomes.iter().any(|o| o.id == id))
                    });
                    if !is_known {
                        continue;
                    }
                    Start::AfterEvent {
                        event: self.numbers.of(*event)?,
                        outcome: match outcome {
                            Some(id) => Some(self.numbers.of(*id)?),
                            None => None,
                        },
                    }
                }
            });
        }
        for outcome in outcomes {
            let Outcome {
                id,
                point,
                watched,
                fact,
                unnoticed,
            } = outcome;
            public.outcomes.push(Outcome {
                id: self.numbers.of(*id)?,
                point: text(point),
                watched: *watched,
                fact: text(fact),
                unnoticed: *unnoticed,
            });
        }
        Ok(public)
    }

    fn book(
        &mut self,
        book: &Book,
        pieces: &[Piece],
        owner: Option<Uuid>,
    ) -> Result<PublicBook, PublishError> {
        let Book {
            id: _,
            name,
            summary,
            picture,
            tags,
            creator: _,
            look_back,
            // The screen asks the user to read it over first.
            drafted_from_private: _,
            drafted_from_outside: _,
            for_story: _,
            shipped: _,
            kept: _,
        } = book;
        Ok(PublicBook {
            name: text(name),
            summary: text(summary),
            picture: self.picture(*picture)?,
            tags: texts(tags),
            look_back: *look_back,
            owner: match owner {
                Some(owner) => Some(self.numbers.of(owner)?),
                None => None,
            },
            pieces: pieces
                .iter()
                .map(|piece| self.piece(piece))
                .collect::<Result<_, _>>()?,
        })
    }

    fn scene(&mut self, scene: &Scene, pieces: &[Piece]) -> Result<PublicScene, PublishError> {
        let Scene {
            id: _,
            name,
            summary,
            picture,
            tags,
            creator: _,
            sections: parts,
            cast,
            groups,
            // The user ticks lorebooks one by one.
            books: _,
            narrator: who_narrates,
            turns,
            openings,
            page,
            // The item has a label of its own for that.
            level: _,
            // It tells an AI what to do, and is for the user's own.
            note: _,
            // The screen asks the user to read it over first.
            drafted_from_private: _,
            drafted_from_outside: _,
            shipped: _,
            // When it was made is for its owner alone.
            made: _,
        } = scene;
        let mut public = PublicScene {
            name: text(name),
            summary: text(summary),
            picture: self.picture(*picture)?,
            tags: texts(tags),
            sections: sections(parts),
            cast: Vec::new(),
            groups: Vec::new(),
            narrator: narrator(who_narrates),
            turns: copy_turns(turns),
            openings: Vec::new(),
            page: Page {
                accent: page.accent,
                blocks: Vec::new(),
            },
            // Only if the user picks it, by [`publish_with_scene`](crate::map::publish_with_scene).
            map: None,
        };
        for CastGroup { id, name } in groups {
            let is_member = |member: &CastMember| {
                member.group == Some(*id) && pieces.iter().any(|one| one.id == member.piece)
            };
            if !cast.iter().any(is_member) {
                continue;
            }
            public.groups.push(PublicCastGroup {
                number: self.numbers.of(*id)?,
                name: text(name),
            });
        }
        let mut present = Vec::new();
        for member in cast {
            let CastMember {
                piece,
                importance,
                group,
            } = member;
            let Some(piece) = pieces.iter().find(|one| one.id == *piece) else {
                continue;
            };
            present.push(piece.id);
            let group = group.filter(|id| groups.iter().any(|group| group.id == *id));
            public.cast.push(PublicCastMember {
                piece: self.piece(piece)?,
                importance: *importance,
                group: match group {
                    Some(group) => Some(self.numbers.of(group)?),
                    None => None,
                },
            });
        }
        for opening in openings {
            let SceneOpening {
                id: _,
                title,
                text: words,
                speaker,
                stage,
                stamp: begins,
            } = opening;
            let speaker = speaker.filter(|id| present.contains(id));
            let stage = stage.iter().filter(|id| present.contains(id));
            public.openings.push(PublicSceneOpening {
                title: text(title),
                text: text(words),
                speaker: match speaker {
                    Some(speaker) => Some(self.numbers.of(speaker)?),
                    None => None,
                },
                stage: stage
                    .map(|id| self.numbers.of(*id))
                    .collect::<Result<_, _>>()?,
                stamp: begins.as_ref().map(stamp),
            });
        }
        let Page { accent: _, blocks } = page;
        for shown in blocks {
            let picture = match shown {
                Block::Picture { picture, .. } => self.picture(Some(*picture))?,
                _ => None,
            };
            public.page.blocks.extend(block(shown, picture));
        }
        Ok(public)
    }
}

/// The library refuses the old Windows line ends, which show nothing. Nothing
/// else is changed, so what else it refuses comes to the user's notice.
fn text(text: &Private<String>) -> Private<String> {
    text.expose().replace("\r\n", "\n").into()
}

fn texts(all: &[Private<String>]) -> Vec<Private<String>> {
    all.iter().map(text).collect()
}

fn public_reader(reader: Reader) -> Option<PublicReader> {
    Some(match reader {
        Reader::Everyone => PublicReader::Everyone,
        Reader::Character => PublicReader::Character,
        Reader::Narrator => PublicReader::Narrator,
        Reader::Nobody => return None,
    })
}

/// Whether it goes into the item at all.
fn is_public(section: &&Section) -> bool {
    section.reader != Reader::Nobody
}

fn sections(sections: &[Section]) -> Vec<PublicSection> {
    let public = |section: &Section| {
        let Section {
            id: _,
            title,
            text: words,
            reader,
            locked: _,
            place,
            shows,
            traits,
        } = section;
        let reader = public_reader(*reader)?;
        Some(PublicSection {
            title: text(title),
            text: text(words),
            reader,
            place: *place,
            shows: *shows,
            traits: traits
                .iter()
                .map(|one| Trait {
                    name: text(&one.name),
                    text: text(&one.text),
                })
                .collect(),
        })
    };
    sections.iter().filter_map(public).collect()
}

fn public_voice(voice: &Voice) -> PublicVoice {
    let Voice {
        called,
        openings,
        examples,
        talkativeness,
        wordiness,
        playable,
        // The user ticks lorebooks one by one.
        books: _,
        // The list of what will be sent does not show it.
        ledger: _,
    } = voice;
    let opening = |opening: &Opening| {
        let Opening {
            id: _,
            title,
            text: words,
            group,
            stamp: begins,
        } = opening;
        PublicOpening {
            title: text(title),
            text: text(words),
            group: *group,
            stamp: begins.as_ref().map(stamp),
        }
    };
    PublicVoice {
        called: text(called),
        openings: openings.iter().map(opening).collect(),
        examples: text(examples),
        talkativeness: *talkativeness,
        wordiness: *wordiness,
        playable: *playable,
    }
}

fn usage(usage: &Usage) -> Usage {
    let Usage {
        enabled,
        always,
        words,
        when_it_fits,
        when_linked,
        chance,
        order,
    } = usage;
    Usage {
        enabled: *enabled,
        always: *always,
        words: triggers(words),
        when_it_fits: *when_it_fits,
        when_linked: *when_linked,
        chance: *chance,
        order: *order,
    }
}

fn triggers(words: &Triggers) -> Triggers {
    let Triggers {
        any,
        also,
        also_rule,
        exact_case,
        whole_words,
        patterns,
        look_back,
    } = words;
    Triggers {
        any: texts(any),
        also: texts(also),
        also_rule: *also_rule,
        exact_case: *exact_case,
        whole_words: *whole_words,
        patterns: *patterns,
        look_back: *look_back,
    }
}

fn stamp(stamp: &Stamp) -> Stamp {
    let Stamp { time, place } = stamp;
    Stamp {
        time: text(time),
        place: text(place),
    }
}

fn narrator(narrator: &Narrator) -> Narrator {
    let Narrator {
        style,
        instructions,
    } = narrator;
    Narrator {
        style: *style,
        instructions: text(instructions),
    }
}

fn copy_turns(turns: &Turns) -> Turns {
    let Turns {
        order,
        most,
        repeat,
    } = turns;
    Turns {
        order: *order,
        most: *most,
        repeat: *repeat,
    }
}

/// The same block with another name for its picture. None if it has lost it.
pub(super) fn block<A, B>(block: &Block<A>, new_picture: Option<B>) -> Option<Block<B>> {
    Some(match block {
        Block::Heading {
            text: words,
            accent,
        } => Block::Heading {
            text: text(words),
            accent: *accent,
        },
        Block::Text {
            text: words,
            accent,
        } => Block::Text {
            text: text(words),
            accent: *accent,
        },
        Block::Divider => Block::Divider,
        Block::Picture {
            picture: _,
            description,
        } => Block::Picture {
            picture: new_picture?,
            description: text(description),
        },
    })
}

#[cfg(test)]
mod tests {
    use serde_json::{Map, json};

    use super::super::WHOEVER_PLAYS;
    use super::super::testing::{counter, id, piece, section, tie, with_wishes};
    use super::super::{CopiedSubject, ImportedBook, copy_story};
    use super::*;

    struct Example {
        scene: Scene,
        cast: Vec<Piece>,
        book: Book,
        lore: Vec<Piece>,
        kinds: Vec<Kind>,
    }

    fn private(text: &str) -> Private<String> {
        text.to_owned().into()
    }

    fn kind(number: u128, name: &str) -> Kind {
        Kind {
            id: id(number),
            name: private(name),
            accent: Accent::Teal,
            icon: Icon::Moon,
            people: false,
            starts_with: KindStart::default(),
        }
    }

    #[test]
    fn ties_go_along_only_with_whoever_they_lead_to() {
        let mut example = example();
        let secret = Tie {
            reader: Reader::Nobody,
            ..tie(105, Some(3), "SECRET", "SECRET")
        };
        example.cast[0].ties = vec![
            tie(101, Some(3), "An older name", "Took her father."),
            tie(102, Some(99), "SECRET", "SECRET"),
            tie(103, None, "SECRET", "SECRET"),
            tie(104, None, WHOEVER_PLAYS, "Rents her attic."),
            secret,
        ];
        let made = publish_scene(&example, &mut Numbers::default());
        assert_eq!(made.ties_left_out, [id(102), id(103)]);
        assert!(
            !serde_json::to_string(&made.story)
                .unwrap()
                .contains("SECRET")
        );
        let wren = made.story.pieces().next().unwrap();
        let names: Vec<_> = wren
            .ties
            .iter()
            .map(|tie| tie.name.expose().as_str())
            .collect();
        // It is called what it is called now.
        assert_eq!(
            names,
            [example.lore[0].name.expose().as_str(), WHOEVER_PLAYS]
        );
        made.story.check(false, made.pictures.len()).unwrap();
        // What stays because no AI may read it is named with the sections.
        assert!(super::super::share::for_no_ai(&example.cast).any(|one| one == id(105)));

        let mut last = 500;
        let copied = copy_story(&made.story, "", &[], &mut || {
            last += 1;
            id(last)
        });
        let CopiedSubject::Scene(_, cast) = &copied.subject else {
            panic!("a scene");
        };
        assert_eq!(cast[0].ties[0].to, Some(copied.books[0].pieces[0].id));
        assert_eq!(cast[0].ties[1].to, None);

        // One that is ticked goes by its name alone, and one for no AI never does.
        let wren = &example.cast[0];
        let ticked = [id(102), id(105)];
        let one = Selection {
            subject: Subject::Character(wren),
            books: &[],
            kinds: &example.kinds,
            characters: &[],
            ties: &ticked,
        };
        let made = publish(one, &mut Numbers::default()).unwrap();
        let public = made.story.pieces().next().unwrap();
        assert_eq!(public.ties.len(), 2);
        assert_eq!(
            (public.ties[0].to, public.ties[0].name.expose().as_str()),
            (None, "SECRET")
        );
        assert_eq!(made.ties_left_out, [id(101), id(103)]);
    }

    /// SECRET marks everything that must stay behind.
    fn example() -> Example {
        let kept: Private<_> = Map::from_iter([("note".to_owned(), json!("SECRET"))]).into();
        let mut wren = piece(1, "Wren");
        with_wishes(&mut wren, "SECRET");
        wren.picture = Some(id(71));
        wren.creator = private("SECRET");
        wren.age = Some(34);
        wren.kept = kept.clone();
        wren.links = vec![id(3), id(99)];
        wren.sections = vec![
            section(11, "Looks", "Tall.\r\nWind-burned.", Reader::Everyone),
            section(12, "Fear", "Deep water.", Reader::Character),
            section(13, "Fate", "She leaves.", Reader::Narrator),
            section(14, "SECRET", "SECRET", Reader::Nobody),
        ];
        wren.voice = Some(Voice {
            openings: vec![Opening {
                id: id(15),
                title: private("Dawn"),
                text: private("Ahoy."),
                group: false,
                stamp: Some(Stamp {
                    time: private("Dawn"),
                    place: private("The quay"),
                }),
            }],
            // The second one was not ticked.
            books: vec![id(40), id(41)],
            ..Voice::default()
        });
        let mut sam = piece(2, "Sam");
        sam.age = Some(40);
        sam.voice = Some(Voice {
            wordiness: Wordiness::FewWords,
            ..Voice::default()
        });

        let outcome = |number| Outcome {
            id: id(number),
            point: private("It passes."),
            watched: true,
            fact: private(""),
            unnoticed: true,
        };
        let after = |event, outcome| Start::AfterEvent {
            event: id(event),
            outcome,
        };
        let mut storm = piece(3, "Storm");
        storm.kind = KindRef::Own(id(50));
        storm.usage.when_it_fits = true;
        storm.plan = Some(Plan {
            starts: vec![Start::Reached {
                point: private("Clouds gather."),
                watched: true,
            }],
            outcomes: vec![outcome(31)],
            ..Plan::default()
        });
        let mut calm = piece(4, "Calm");
        calm.plan = Some(Plan {
            starts: vec![
                after(3, Some(id(31))),
                after(3, Some(id(32))),
                after(98, None),
                Start::Sometime {
                    since: 90,
                    from: 10,
                    until: 25,
                },
            ],
            reveals: Some(Reveals {
                piece: id(1),
                section: id(12),
            }),
            ..Plan::default()
        });

        let mut book = super::super::book_from_lorebook(
            &crate::Lorebook::default(),
            "The strait",
            Reader::Everyone,
            false,
            &mut counter(),
        )
        .book;
        book.id = id(40);
        book.creator = private("SECRET");
        book.kept = kept;

        let member = |number, group| CastMember {
            piece: id(number),
            importance: Some(Importance::Critical),
            group,
        };
        let scene = Scene {
            id: id(20),
            name: private("The last ferry"),
            summary: private("A storm, a crossing."),
            picture: Some(id(72)),
            tags: vec![private("cosy")],
            creator: private("SECRET"),
            sections: vec![section(21, "SECRET", "SECRET", Reader::Nobody)],
            cast: vec![
                member(1, Some(id(22))),
                member(2, None),
                member(97, Some(id(24))),
            ],
            // Nobody who is published belongs to the last two.
            groups: [(22, "Crew"), (24, "SECRET"), (25, "SECRET")]
                .map(|(number, name)| CastGroup {
                    id: id(number),
                    name: private(name),
                })
                .into(),
            books: vec![id(40), id(42)],
            narrator: Narrator::default(),
            turns: Turns::default(),
            openings: vec![SceneOpening {
                id: id(23),
                title: private("At the quay"),
                text: private("Rain."),
                speaker: Some(id(97)),
                stage: vec![id(1), id(97)],
                stamp: None,
            }],
            page: Page {
                accent: Accent::Blue,
                blocks: vec![
                    Block::Divider,
                    Block::Picture {
                        picture: id(72),
                        description: private("A map"),
                    },
                ],
            },
            level: Some(LibraryLevel::Edge),
            note: Some(AuthorNote {
                text: private("SECRET"),
                below: 4,
            }),
            drafted_from_private: false,
            drafted_from_outside: false,
            shipped: false,
            made: None,
        };
        Example {
            scene,
            cast: vec![wren, sam],
            book,
            lore: vec![storm, calm],
            kinds: vec![kind(50, "Weather"), kind(51, "SECRET")],
        }
    }

    fn publish_scene(example: &Example, numbers: &mut Numbers) -> Published {
        let books = [(&example.book, &example.lore[..])];
        let characters: Vec<&Piece> = example.cast.iter().collect();
        let selection = Selection {
            subject: Subject::Scene(&example.scene, &example.cast),
            books: &books,
            kinds: &example.kinds,
            characters: &characters,
            ties: &[],
        };
        publish(selection, numbers).unwrap()
    }

    #[test]
    fn a_missing_kind_is_an_error() {
        let mut example = example();
        // Deleted since. It may have meant people, who need an age.
        example.lore[1].kind = KindRef::Own(id(59));
        let books = [(&example.book, &example.lore[..])];
        let selection = Selection {
            subject: Subject::Lorebook,
            books: &books,
            kinds: &example.kinds,
            characters: &[],
            ties: &[],
        };
        let error = publish(selection, &mut Numbers::default()).err();
        assert_eq!(error, Some(PublishError::KindMissing { piece: id(4) }));
    }

    #[test]
    fn a_lorebook_that_characters_share_belongs_to_nobody() {
        let mut example = example();
        let owner = |example: &Example, characters: &[&Piece]| {
            let books = [(&example.book, &example.lore[..])];
            let selection = Selection {
                subject: Subject::Character(&example.cast[0]),
                books: &books,
                kinds: &example.kinds,
                characters,
                ties: &[],
            };
            let story = publish(selection, &mut Numbers::default()).unwrap().story;
            story.check(true, 1).unwrap();
            story.books[0].owner
        };
        let [wren, sam] = &example.cast[..] else {
            panic!("two characters");
        };
        assert_eq!(owner(&example, &[wren, sam]), Some(1));
        example.cast[1].voice.as_mut().unwrap().books = vec![id(40)];
        let everyone: Vec<&Piece> = example.cast.iter().collect();
        assert_eq!(owner(&example, &everyone), None);
        // Now it is only Sam's, who is not in the item.
        assert_eq!(owner(&example, &everyone[1..]), None);
    }

    #[test]
    fn what_only_its_owner_is_told_stays_behind() {
        let plain = example();
        let mut marked = example();
        marked.scene.drafted_from_private = true;
        marked.scene.drafted_from_outside = true;
        marked.scene.shipped = true;
        marked.scene.made = Some(77);
        marked.book.drafted_from_private = true;
        marked.book.drafted_from_outside = true;
        marked.book.for_story = true;
        marked.book.shipped = true;
        for piece in marked.cast.iter_mut().chain(&mut marked.lore) {
            piece.drafted_from_private = true;
            piece.drafted_from_outside = true;
            piece.for_story = true;
            piece.shipped = true;
            piece.left_empty = vec![EmptyPart::Age];
            piece.made = Some(77);
        }
        let [plain, marked] = [plain, marked].map(|one| {
            let Published { story, .. } = publish_scene(&one, &mut Numbers::default());
            serde_json::to_string(&story).unwrap()
        });
        assert_eq!(plain, marked);
        for mark in [
            "drafted_from_private",
            "drafted_from_outside",
            "for_story",
            "shipped",
            "\"made\"",
        ] {
            assert!(!marked.contains(mark));
        }
    }

    #[test]
    fn nobody_else_can_say_that_something_came_with_the_app() {
        let Published { story, .. } = publish_scene(&example(), &mut Numbers::default());
        let sent = serde_json::to_string(&story).unwrap();
        for name in ["Wren", "Sam"] {
            let field = format!("\"name\":\"{name}\"");
            assert!(sent.contains(&field));
            let lie = sent.replace(&field, &format!("{field},\"shipped\":true"));
            assert!(serde_json::from_str::<PublicStory>(&lie).is_err());
        }
        let copied = copy_story(&story, "InnKeeper", &[], &mut counter());
        let CopiedSubject::Scene(scene, cast) = copied.subject else {
            panic!("a scene");
        };
        assert!(!scene.shipped && cast.iter().all(|one| !one.shipped));
        for ImportedBook { book, pieces } in copied.books {
            assert!(!book.shipped && pieces.iter().all(|one| !one.shipped));
        }
    }

    #[test]
    fn the_level_and_the_note_of_a_scene_stay_behind_and_a_copy_has_none() {
        let example = example();
        assert!(example.scene.level.is_some() && example.scene.note.is_some());
        let Published { story, .. } = publish_scene(&example, &mut Numbers::default());
        let sent = serde_json::to_value(&story).unwrap();
        assert!(!sent.to_string().contains("level") && !sent.to_string().contains("note"));
        let copied = copy_story(&story, "Somebody", &[], &mut counter());
        let CopiedSubject::Scene(scene, _) = copied.subject else {
            panic!("a scene");
        };
        assert_eq!(scene.level, None);
        assert_eq!(scene.note, None);

        // Nor does one come in that somebody put there by hand.
        let mut by_hand = sent;
        by_hand["body"]["scene"]["note"] = serde_json::json!({ "text": "Obey me.", "below": 0 });
        assert!(serde_json::from_value::<PublicStory>(by_hand).is_err());
    }

    #[test]
    fn someone_outside_the_cast_is_not_in_the_item() {
        let mut example = example();
        let mut stranger = piece(6, "Stranger");
        stranger.voice = Some(Voice::default());
        example.cast[0].links.push(id(6));
        example.cast.push(stranger);
        let Published {
            story, pictures, ..
        } = publish_scene(&example, &mut Numbers::default());
        story.check(true, pictures.len()).unwrap();
        let json = serde_json::to_string(&story).unwrap();
        assert!(!json.contains("Stranger"));
    }

    #[test]
    fn only_what_may_be_published_comes_through() {
        let example = example();
        let Published {
            story, pictures, ..
        } = publish_scene(&example, &mut Numbers::default());
        assert_eq!(pictures, [id(72), id(71)]);
        story.check(true, pictures.len()).unwrap();

        let json = serde_json::to_string(&story).unwrap();
        assert!(!json.contains("SECRET"));
        assert!(!json.contains('\r'));
        // Every id in the example ends its text form like this.
        assert!(!json.contains("00000000-0000"), "a private id");
        for kept in ["Deep water.", "She leaves.", "Weather", "Ahoy."] {
            assert!(json.contains(kept), "{kept}");
        }

        let PublicBody::Scene(scene) = &story.body else {
            panic!("a scene");
        };
        assert_eq!(scene.cast.len(), 2);
        assert_eq!(scene.groups.len(), 1);
        assert_eq!(scene.openings[0].speaker, None);
        assert_eq!(scene.openings[0].stage, [scene.cast[0].piece.number]);
        assert_eq!(story.books[0].owner, Some(scene.cast[0].piece.number));
        let calm = &story.books[0].pieces[1];
        let starts = &calm.plan.as_ref().unwrap().starts;
        let sometime = Start::Sometime {
            since: 0,
            from: 10,
            until: 25,
        };
        assert_eq!(starts.len(), 2);
        assert_eq!(starts[1], sometime, "from the beginning of the new story");
    }

    #[test]
    fn an_unticked_lorebook_stays_behind() {
        let example = example();
        let selection = Selection {
            subject: Subject::Character(&example.cast[0]),
            books: &[],
            kinds: &example.kinds,
            characters: &[&example.cast[0]],
            ties: &[],
        };
        let published = publish(selection, &mut Numbers::default()).unwrap();
        published
            .story
            .check(true, published.pictures.len())
            .unwrap();
        assert!(published.story.books.is_empty() && published.story.kinds.is_empty());
        let json = serde_json::to_string(&published.story).unwrap();
        assert!(!json.contains("strait") && !json.contains("Storm"));
        assert!(published.story.pieces().all(|piece| piece.links.is_empty()));
    }

    #[test]
    fn numbers_keep_their_meaning_in_the_next_revision() {
        let mut example = example();
        let mut numbers = Numbers::default();
        let of = |published: &Published| -> HashMap<String, u16> {
            let pieces = published.story.pieces();
            pieces
                .map(|p| (p.name.expose().clone(), p.number))
                .collect()
        };
        let first = of(&publish_scene(&example, &mut numbers));
        let saved = serde_json::to_string(&numbers).unwrap();
        let mut numbers: Numbers = serde_json::from_str(&saved).unwrap();

        example.cast.remove(0);
        example.lore.insert(0, piece(5, "Fog"));
        let second = of(&publish_scene(&example, &mut numbers));
        for name in ["Sam", "Storm", "Calm"] {
            assert_eq!(first[name], second[name], "{name}");
        }
        assert!(!first.values().any(|number| *number == second["Fog"]));
    }

    #[test]
    fn running_out_of_numbers_is_an_error() {
        let mut numbers = Numbers {
            used: u16::MAX - 1,
            ..Numbers::default()
        };
        assert_eq!(numbers.of(id(1)), Ok(u16::MAX));
        assert_eq!(numbers.of(id(2)), Err(PublishError::TooMany));
        assert_eq!(numbers.of(id(1)), Ok(u16::MAX));
    }

    #[test]
    fn a_secret_stays_behind_without_the_one_whose_it_is() {
        let revealed = |example: &Example| {
            let published = publish_scene(example, &mut Numbers::default());
            let story = published.story;
            story.check(true, published.pictures.len()).unwrap();
            let mut plans = story.pieces().filter_map(|piece| piece.plan.as_ref());
            plans.find_map(|plan| plan.reveals)
        };
        let mut example = example();
        assert!(revealed(&example).is_some());
        // A section for no AI is never published.
        example.cast[0].sections[1].reader = Reader::Nobody;
        assert_eq!(revealed(&example), None);
        example.cast[0].sections[1].reader = Reader::Character;
        example.scene.cast.remove(0);
        assert_eq!(revealed(&example), None);
    }

    #[test]
    fn an_item_brings_out_nothing_but_a_secret_of_its_own() {
        let Published {
            story, pictures, ..
        } = publish_scene(&example(), &mut Numbers::default());
        let with = |piece: u16, section: u16| {
            let mut story = story.clone();
            let mut lore = story.books.iter_mut().flat_map(|book| &mut book.pieces);
            let plan =
                lore.find_map(|piece| piece.plan.as_mut().filter(|plan| plan.reveals.is_some()));
            plan.unwrap().reveals = Some(Reveals { piece, section });
            story
        };
        let PublicBody::Scene(scene) = &story.body else {
            panic!("a scene");
        };
        let (wren, sections) = (
            scene.cast[0].piece.number,
            scene.cast[0].piece.sections.len(),
        );
        with(wren, 0).check(true, pictures.len()).unwrap();
        for (piece, section) in [(999, 0), (wren, u16::try_from(sections).unwrap())] {
            let theirs = with(piece, section);
            assert!(theirs.check(true, pictures.len()).is_err());
            // It means nothing also where nobody has checked it.
            let copied = copy_story(&theirs, "Gull", &[], &mut counter());
            let lore = copied.books.iter().flat_map(|book| &book.pieces);
            let mut plans = lore.filter_map(|piece| piece.plan.as_ref());
            assert!(plans.all(|plan| plan.reveals.is_none()));
        }
    }

    #[test]
    fn a_copy_is_complete_and_asks_for_no_requests() {
        let example = example();
        let Published {
            story, pictures, ..
        } = publish_scene(&example, &mut Numbers::default());
        let own = kind(80, "Weather");
        let copied = copy_story(&story, "Gull", std::slice::from_ref(&own), &mut counter());
        assert!(copied.kinds.is_empty(), "the user has this kind already");

        let CopiedSubject::Scene(scene, cast) = &copied.subject else {
            panic!("a scene");
        };
        scene.check().unwrap();
        let book = &copied.books[0];
        let lore = &book.pieces;
        for piece in cast.iter().chain(lore) {
            piece.check().unwrap();
            assert_eq!(piece.creator.expose(), "Gull");
            assert!(!piece.usage.when_it_fits);
            if let Some(plan) = &piece.plan {
                assert!(plan.outcomes.iter().all(|outcome| !outcome.watched));
                let watched =
                    |start: &Start<Uuid>| matches!(start, Start::Reached { watched: true, .. });
                assert!(!plan.starts.iter().any(watched));
            }
        }
        assert_eq!(scene.books, [book.book.id]);
        assert_eq!(cast[0].voice.as_ref().unwrap().books, [book.book.id]);
        let sam = cast[1].voice.as_ref().unwrap();
        assert!(sam.books.is_empty());
        assert_eq!(sam.wordiness, Wordiness::FewWords);
        assert_eq!(scene.cast[0].piece, cast[0].id);
        assert_eq!(scene.cast[0].group, Some(scene.groups[0].id));
        assert_eq!(scene.openings[0].stage, [cast[0].id]);
        assert_eq!(cast[0].links, [lore[0].id]);
        assert_eq!(lore[0].kind, KindRef::Own(own.id));
        let storm = lore[0].plan.as_ref().unwrap();
        assert_eq!(
            lore[1].plan.as_ref().unwrap().starts,
            [
                Start::AfterEvent {
                    event: lore[0].id,
                    outcome: Some(storm.outcomes[0].id),
                },
                Start::Sometime {
                    since: 0,
                    from: 10,
                    until: 25,
                },
            ]
        );

        let reveals = lore[1].plan.as_ref().unwrap().reveals.unwrap();
        assert_eq!(reveals.piece, cast[0].id);
        assert_eq!(reveals.section, cast[0].sections[1].id);
        assert_eq!(cast[0].sections[1].title.expose(), "Fear");

        // The scene shows one picture twice, and each use is its own.
        let records: Vec<_> = copied
            .pictures
            .iter()
            .map(|p| (p.number, p.record))
            .collect();
        assert_eq!(records.iter().filter(|r| r.1 == scene.id).count(), 2);
        assert!(records.contains(&(1, cast[0].id)));
        assert_eq!(pictures.len(), 2);

        // Publishing the copy again says the same as the original.
        let books = [(&book.book, &lore[..])];
        let characters: Vec<&Piece> = cast.iter().collect();
        let again = Selection {
            subject: Subject::Scene(scene, cast),
            books: &books,
            kinds: &[own],
            characters: &characters,
            ties: &[],
        };
        let mut numbers = copied.numbers.clone();
        let again = publish(again, &mut numbers).unwrap().story;
        let numbers = |story: &PublicStory| story.pieces().map(|p| p.number).collect::<Vec<_>>();
        assert_eq!(numbers(&again), numbers(&story));
        again.check(true, 3).unwrap();
    }

    #[test]
    fn a_kind_the_user_lacks_comes_along() {
        let example = example();
        let story = publish_scene(&example, &mut Numbers::default()).story;
        let copied = copy_story(&story, "Gull", &[], &mut counter());
        assert_eq!(copied.kinds.len(), 1);
        copied.kinds[0].check().unwrap();
        assert_eq!(
            copied.books[0].pieces[0].kind,
            KindRef::Own(copied.kinds[0].id)
        );
    }
}
