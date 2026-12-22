//! Private shares: from the user's own story to a copy for one other person, and
//! from that copy to a story of the receiver's own.

use std::collections::HashMap;

use inn_protocol::text::only_what_shows;
use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::copy::{Copied, CopiedSubject, copy_story};
use super::publish::{Numbers, PublishError, Selection, Subject, publish};

/// What the user ticked beside the story itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShareChoice {
    /// See [`Share::explicit`].
    pub explicit: bool,
    /// See [`Share::adults_in_messages`].
    pub adults_in_messages: bool,
    /// Puts `{{user}}` in place of the persona who is played now.
    pub without_my_name: bool,
    /// The author's note.
    pub note: bool,
    /// The user's own instructions, first and last.
    pub instructions: bool,
}

/// A story with everything that it names.
#[derive(Clone, Copy)]
pub struct WholeStory<'a> {
    pub story: &'a SavedRoleplay,
    /// The pieces of the cast.
    pub cast: &'a [Piece],
    /// The pieces of the personas that are records of their own.
    pub personas: &'a [Piece],
    /// Only the lorebooks that the user ticked, with their pieces.
    pub books: &'a [(&'a Book, &'a [Piece])],
    pub kinds: &'a [Kind],
    /// See [`Selection::characters`].
    pub characters: &'a [&'a Piece],
    /// The branch on screen, oldest first. Empty unless the user ticked it.
    pub messages: &'a [SavedMessage],
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Shared {
    /// Without its pictures. Add them, then call `check` and show all of it to
    /// the user before it is locked.
    pub share: Share,
    /// The private pictures to redraw and add, in the order of their numbers.
    pub pictures: Vec<Uuid>,
}

crate::private_debug!(WholeStory<'_>, Shared);

/// A share of a character, a lorebook or a scene.
pub fn share_item(selection: Selection, explicit: bool) -> Result<Shared, PublishError> {
    // Never the numbers of a published item: see `Numbers`.
    let published = publish(selection, &mut Numbers::default())?;
    Ok(Shared {
        share: Share {
            explicit,
            adults_in_messages: false,
            story: published.story,
            play: None,
            pictures: Vec::new(),
        },
        pictures: published.pictures,
    })
}

/// A share of a whole story. Its settings for characters and lore become their
/// own, because the copy is used in one story only.
pub fn share_story(whole: WholeStory, choice: ShareChoice) -> Result<Shared, PublishError> {
    let WholeStory {
        story,
        cast,
        personas,
        books,
        kinds,
        characters,
        messages,
    } = whole;
    let adjust = |piece: &Piece| {
        let mut piece = piece.clone();
        let mut adjusted = story.adjusted.iter();
        if let Some(own) = adjusted.find(|own| own.piece == piece.id) {
            piece.importance = own.importance.unwrap_or(piece.importance);
            piece.usage = own.usage.clone().unwrap_or(piece.usage);
        }
        piece
    };
    let cast: Vec<Piece> = cast.iter().map(adjust).collect();
    let lore: Vec<(&Book, Vec<Piece>)> = books
        .iter()
        .map(|(book, pieces)| (*book, pieces.iter().map(adjust).collect()))
        .collect();
    let books: Vec<(&Book, &[Piece])> = lore.iter().map(|(book, all)| (*book, &all[..])).collect();
    let scene = scene_of(story);
    let mut numbers = Numbers::default();
    let published = publish(
        Selection {
            subject: Subject::Scene(&scene, &cast),
            books: &books,
            kinds,
            characters,
        },
        &mut numbers,
    )?;
    let in_cast = |id: Uuid| {
        let is_there = cast.iter().any(|piece| piece.id == id)
            && story.cast.iter().any(|member| member.piece == id);
        is_there.then(|| numbers.known(id)).flatten()
    };

    let mut out = Sharer {
        story,
        personas,
        in_cast: &in_cast,
        without: choice.without_my_name,
        people: Vec::new(),
        ids: Vec::new(),
    };
    let messages: Vec<SharedMessage> = messages.iter().filter_map(|one| out.message(one)).collect();
    let words = |text: &Private<String>, ticked: bool| {
        if ticked {
            out.words(text)
        } else {
            Private::default()
        }
    };
    let play = SharedPlay {
        places: story
            .cast
            .iter()
            .filter(|member| member.place != Presence::Away)
            .filter_map(|member| {
                Some(SharedPlace {
                    character: in_cast(member.piece)?,
                    place: member.place,
                })
            })
            .collect(),
        messages,
        note: story.note.as_ref().filter(|_| choice.note).map(|note| {
            let AuthorNote { text, below } = note;
            AuthorNote {
                text: out.words(text),
                below: *below,
            }
        }),
        instructions: words(&story.instructions, choice.instructions),
        closing: words(&story.closing, choice.instructions),
        people: out.people,
    };
    Ok(Shared {
        share: Share {
            explicit: choice.explicit,
            adults_in_messages: choice.adults_in_messages,
            story: published.story,
            play: Some(play),
            pictures: Vec::new(),
        },
        pictures: published.pictures,
    })
}

/// What a story would be as a scene. Taken apart without `..`, so that a new
/// field does not compile until somebody decides whether it is shared.
fn scene_of(story: &SavedRoleplay) -> Scene {
    let SavedRoleplay {
        id,
        name,
        summary,
        picture,
        scene: _,
        sections,
        openings,
        cast,
        groups,
        books,
        // Already in the pieces.
        adjusted: _,
        // Those that messages name go along by themselves.
        personas: _,
        playing: _,
        narrator,
        // They name the user's models and AI services.
        narrator_voice: _,
        outside_voice: _,
        voice: _,
        background_model: _,
        readers: _,
        turns,
        // The receiver's own choice.
        talk: _,
        ledger: _,
        stamps: _,
        // Only if they are ticked, apart from the scene.
        instructions: _,
        closing: _,
        note: _,
        seed: _,
        newest: _,
    } = story;
    let member = |member: &RoleplayMember| CastMember {
        piece: member.piece,
        importance: None,
        group: member.group,
    };
    Scene {
        id: *id,
        name: name.clone(),
        summary: summary.clone(),
        picture: *picture,
        tags: Vec::new(),
        creator: Private::default(),
        sections: sections.clone(),
        cast: cast.iter().map(member).collect(),
        groups: groups
            .iter()
            .map(|RoleplayGroup { id, name, voice: _ }| CastGroup {
                id: *id,
                name: name.clone(),
            })
            .collect(),
        books: books.clone(),
        narrator: narrator.clone(),
        turns: *turns,
        openings: openings.clone(),
        page: Page {
            accent: Accent::default(),
            blocks: Vec::new(),
        },
    }
}

struct Sharer<'a> {
    story: &'a SavedRoleplay,
    personas: &'a [Piece],
    in_cast: &'a dyn Fn(Uuid) -> Option<u16>,
    /// Leaves out the name of the persona who is played now.
    without: bool,
    people: Vec<SharedPerson>,
    /// Which persona each of the people is.
    ids: Vec<Uuid>,
}

impl Sharer<'_> {
    /// None for what stays behind.
    fn message(&mut self, message: &SavedMessage) -> Option<SharedMessage> {
        let SavedMessage {
            id: _,
            after: _,
            written: _,
            from,
            name,
            text,
            revision: _,
            hidden,
            present,
            stamp,
            out_of_character,
            // They name records of the user, or say what the user thought.
            events: _,
            ledger: _,
            mark: _,
            model: _,
            ended: _,
            opening: _,
            begins_stretch: _,
        } = message;
        if *hidden || out_of_character.is_some() {
            return None;
        }
        let speaker = match from {
            Speaker::Persona(id) => self.person(*id, name),
            Speaker::Character(id) => {
                (self.in_cast)(*id).map_or(SharedSpeaker::Gone, SharedSpeaker::Character)
            }
            Speaker::Narrator => SharedSpeaker::Narrator,
            Speaker::Outside => return None,
        };
        let nameless = matches!(from, Speaker::Persona(id) if self.is_me(*id));
        let present = match present {
            Present::Unknown => None,
            Present::Known(ids) => Some(
                ids.iter()
                    .filter_map(|id| {
                        if self.story.personas.iter().any(|one| one.id == *id) {
                            return Some(self.person(*id, &Private::default()));
                        }
                        (self.in_cast)(*id).map(SharedSpeaker::Character)
                    })
                    .collect(),
            ),
        };
        Some(SharedMessage {
            from: speaker,
            name: if nameless {
                Private::default()
            } else {
                self.words(name)
            },
            text: self.words(text),
            present,
            stamp: stamp
                .as_ref()
                .map(|MessageStamp { stamp, by_hand: _ }| Stamp {
                    time: self.words(&stamp.time),
                    place: self.words(&stamp.place),
                }),
        })
    }

    /// `shown` is the name on a message of theirs.
    fn person(&mut self, id: Uuid, shown: &Private<String>) -> SharedSpeaker {
        let at = self.ids.iter().position(|known| *known == id);
        let at = at.unwrap_or_else(|| {
            let piece = self.personas.iter().find(|piece| piece.id == id);
            let character = (self.in_cast)(id);
            let name = if character.is_some() || self.is_me(id) {
                Private::default()
            } else {
                // An empty name would give the receiver their place.
                let name = piece.map_or(shown, |piece| &piece.name);
                let name = only_what_shows(name.expose());
                let is_empty = name.trim().is_empty();
                if is_empty { "?".to_owned() } else { name }.into()
            };
            self.people.push(SharedPerson {
                name,
                age: piece.and_then(|piece| piece.age),
                character,
            });
            self.ids.push(id);
            self.ids.len() - 1
        });
        // There are at most 50 personas in a story.
        SharedSpeaker::Person(u16::try_from(at).unwrap_or(u16::MAX))
    }

    fn is_me(&self, id: Uuid) -> bool {
        self.without && id == self.story.playing && (self.in_cast)(id).is_none()
    }

    /// Without what nobody can see, and without the persona's name if ticked.
    fn words(&self, text: &Private<String>) -> Private<String> {
        let mut text = only_what_shows(text.expose());
        let me = self.personas.iter().find(|piece| self.is_me(piece.id));
        if let Some(me) = me {
            let name = me.name.expose().trim();
            text = replace_word(&text, name, "{{user}}");
            // "Robin Vale" is mostly called Robin.
            if let Some((first, _)) = name.split_once(char::is_whitespace)
                && first.chars().count() > 2
            {
                text = replace_word(&text, first, "{{user}}");
            }
        }
        text.into()
    }
}

/// Replaces a word or name where it stands by itself.
fn replace_word(text: &str, word: &str, by: &str) -> String {
    if word.is_empty() {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(word) {
        let (before, found) = rest.split_at(at);
        let after = &found[word.len()..];
        let last = before.chars().last().or_else(|| out.chars().last());
        let stands_alone = !last.is_some_and(char::is_alphanumeric)
            && !after.chars().next().is_some_and(char::is_alphanumeric);
        out.push_str(before);
        out.push_str(if stands_alone { by } else { word });
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Who takes the copy, and when.
#[derive(Clone, Copy)]
pub struct Receiver<'a> {
    /// The receiver's own persona, a record of theirs.
    pub persona: &'a Piece,
    pub kinds: &'a [Kind],
    /// Milliseconds since 1970.
    pub now: u64,
    /// Random. See [`SavedRoleplay::seed`].
    pub seed: u32,
}

crate::private_debug!(Receiver<'_>);

/// A user's own copy of what was shared with them.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct CopiedShare {
    pub item: Copied,
    /// For a whole story.
    pub play: Option<CopiedPlay>,
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct CopiedPlay {
    /// The other personas in it, which the receiver did not have.
    pub personas: Vec<Piece>,
    pub story: SavedRoleplay,
    /// Oldest first.
    pub messages: Vec<SavedMessage>,
}

crate::private_debug!(CopiedShare, CopiedPlay);

/// Copies a share that has passed `check`. Nothing in the copy asks an AI by
/// itself, no AI service may read it yet, and it names no model.
pub fn copy_share(
    share: &Share,
    receiver: Receiver,
    new_id: &mut dyn FnMut() -> Uuid,
) -> CopiedShare {
    let item = copy_story(&share.story, "", receiver.kinds, new_id);
    let play = share.play.as_ref().and_then(|play| {
        let CopiedSubject::Scene(scene, cast) = &item.subject else {
            return None;
        };
        Some(copy_play(
            play,
            scene,
            cast,
            &item.numbers,
            receiver,
            new_id,
        ))
    });
    CopiedShare { item, play }
}

fn copy_play(
    play: &SharedPlay,
    scene: &Scene,
    cast: &[Piece],
    numbers: &Numbers,
    receiver: Receiver,
    new_id: &mut dyn FnMut() -> Uuid,
) -> CopiedPlay {
    let SharedPlay {
        people,
        places,
        messages,
        note,
        instructions,
        closing,
    } = play;
    let me = receiver.persona;
    let mut own = vec![RoleplayPersona {
        id: me.id,
        kind: PersonaKind::Persona,
    }];
    let mut personas = Vec::new();
    let mut ids = Vec::new();
    for person in people {
        let SharedPerson {
            name,
            age,
            character,
        } = person;
        let character = character.and_then(|number| numbers.id(number));
        let (id, kind) = if let Some(id) = character {
            (id, PersonaKind::Character)
        } else if name.expose().trim().is_empty() {
            ids.push(me.id);
            continue;
        } else {
            let kind = KindRef::BuiltIn(BuiltInKind::Person);
            let mut piece = super::new_piece(kind, &[], new_id);
            piece.name = name.clone();
            piece.age = *age;
            // A persona is a person whom no AI speaks for.
            piece.voice = None;
            piece.sections.clear();
            let id = piece.id;
            personas.push(piece);
            (id, PersonaKind::Persona)
        };
        own.push(RoleplayPersona { id, kind });
        ids.push(id);
    }
    let words = |text: &Private<String>| -> Private<String> {
        let text = text.expose();
        text.replace("{{user}}", me.name.expose()).into()
    };
    let speaker = |speaker: &SharedSpeaker| match speaker {
        SharedSpeaker::Person(at) => ids.get(usize::from(*at)).copied().map(Speaker::Persona),
        SharedSpeaker::Character(number) => numbers.id(*number).map(Speaker::Character),
        SharedSpeaker::Narrator => Some(Speaker::Narrator),
        SharedSpeaker::Gone => None,
    };
    let mut gone: HashMap<&str, Uuid> = HashMap::new();
    let mut after = None;
    let messages: Vec<SavedMessage> = messages
        .iter()
        .zip(receiver.now..)
        .map(|(message, written)| {
            let SharedMessage {
                from,
                name,
                text,
                present,
                stamp,
            } = message;
            let id = new_id();
            let from = speaker(from).unwrap_or_else(|| {
                let id = gone.entry(name.expose()).or_insert_with(&mut *new_id);
                Speaker::Character(*id)
            });
            let present = present.as_ref().map_or(Present::Unknown, |present| {
                let ids = present.iter().filter_map(|one| match speaker(one)? {
                    Speaker::Persona(id) | Speaker::Character(id) => Some(id),
                    _ => None,
                });
                Present::Known(ids.collect())
            });
            let is_me = from == Speaker::Persona(me.id);
            SavedMessage {
                id,
                after: after.replace(id),
                written,
                from,
                name: if is_me { me.name.clone() } else { words(name) },
                text: words(text),
                revision: 0,
                hidden: false,
                present,
                stamp: stamp.as_ref().map(|Stamp { time, place }| MessageStamp {
                    stamp: Stamp {
                        time: words(time),
                        place: words(place),
                    },
                    by_hand: false,
                }),
                out_of_character: None,
                events: Vec::new(),
                ledger: LedgerNotes::default(),
                mark: None,
                model: None,
                ended: ReplyEnd::Complete,
                opening: None,
                begins_stretch: false,
            }
        })
        .collect();
    let place = |piece: &Piece| {
        let number = numbers.known(piece.id);
        let mut places = places.iter();
        let found = places.find(|one| Some(one.character) == number);
        found.map_or(Presence::Away, |one| one.place)
    };
    let group = |piece: &Piece| {
        let mut cast = scene.cast.iter();
        cast.find(|member| member.piece == piece.id)?.group
    };
    let story = SavedRoleplay {
        id: new_id(),
        name: scene.name.clone(),
        summary: scene.summary.clone(),
        // The scene's picture belongs to the scene. The browser saves another.
        picture: None,
        scene: Some(scene.id),
        sections: scene.sections.clone(),
        openings: scene.openings.clone(),
        cast: cast
            .iter()
            .map(|piece| RoleplayMember {
                piece: piece.id,
                place: place(piece),
                muted: false,
                group: group(piece),
                voice: VoiceSettings::default(),
            })
            .collect(),
        groups: scene
            .groups
            .iter()
            .map(|CastGroup { id, name }| RoleplayGroup {
                id: *id,
                name: name.clone(),
                voice: VoiceSettings::default(),
            })
            .collect(),
        books: scene.books.clone(),
        adjusted: Vec::new(),
        personas: own,
        playing: me.id,
        narrator: scene.narrator.clone(),
        narrator_voice: VoiceSettings::default(),
        outside_voice: VoiceSettings::default(),
        voice: VoiceSettings::default(),
        background_model: None,
        readers: Vec::new(),
        turns: scene.turns,
        talk: Talk::default(),
        ledger: LedgerSettings::default(),
        stamps: Stamps::default(),
        instructions: words(instructions),
        closing: words(closing),
        note: note.as_ref().map(|AuthorNote { text, below }| AuthorNote {
            text: words(text),
            below: *below,
        }),
        seed: receiver.seed,
        newest: messages.last().map(|message| message.id),
    };
    CopiedPlay {
        personas,
        story,
        messages,
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{counter, id, piece, section};
    use super::*;

    const WREN: u128 = 1;
    const IVO: u128 = 2;
    const ROBIN: u128 = 3;
    const OTHER: u128 = 4;
    const GONE: u128 = 5;

    fn private(text: &str) -> Private<String> {
        text.to_owned().into()
    }

    fn person(number: u128, name: &str) -> Piece {
        let mut person = piece(number, name);
        person.kind = KindRef::BuiltIn(BuiltInKind::Person);
        person.age = Some(30);
        person.creator = private("SECRET");
        person.sections = vec![
            section(number + 100, "Looks", "Tall.", Reader::Everyone),
            section(number + 200, "SECRET", "SECRET", Reader::Nobody),
        ];
        person
    }

    fn member(number: u128, place: Presence) -> RoleplayMember {
        RoleplayMember {
            piece: id(number),
            place,
            muted: true,
            group: None,
            voice: VoiceSettings {
                model: model(),
                length: None,
            },
        }
    }

    fn model() -> Option<ModelRef> {
        Some(ModelRef {
            service: id(900),
            model: private("SECRET"),
        })
    }

    /// SECRET marks everything that must stay behind.
    struct Example {
        story: SavedRoleplay,
        cast: Vec<Piece>,
        personas: Vec<Piece>,
        messages: Vec<SavedMessage>,
        book: Book,
        lore: Vec<Piece>,
    }

    fn message(number: u128, from: Speaker, name: &str, text: &str) -> SavedMessage {
        SavedMessage {
            id: id(number),
            after: None,
            written: 1_234_567,
            from,
            name: private(name),
            text: private(text),
            revision: 7,
            hidden: false,
            present: Present::Known(vec![id(ROBIN), id(WREN), id(GONE)]),
            stamp: None,
            out_of_character: None,
            events: Vec::new(),
            ledger: LedgerNotes::default(),
            mark: Some(MemoryMark::Hurt),
            model: model(),
            ended: ReplyEnd::Broken,
            opening: Some(id(901)),
            begins_stretch: true,
        }
    }

    fn example() -> Example {
        let voiced = |number, name| {
            let mut one = person(number, name);
            one.voice = Some(Voice::default());
            one
        };
        let robin = person(ROBIN, "Robin Vale");
        let other = person(OTHER, "Sam");
        let mut book = super::super::book_from_lorebook(
            &crate::Lorebook::default(),
            "The strait",
            Reader::Everyone,
            false,
            &mut counter(),
        )
        .book;
        book.id = id(40);
        let mut storm = piece(41, "Storm");
        storm.usage.when_it_fits = true;

        let messages = vec![
            message(60, Speaker::Narrator, "", "Rain on the quay."),
            message(
                61,
                Speaker::Persona(id(ROBIN)),
                "Robin Vale",
                "Hi, I'm Robin. Robins sing.",
            ),
            SavedMessage {
                stamp: Some(MessageStamp {
                    stamp: Stamp {
                        time: private("Dusk"),
                        place: private("The quay"),
                    },
                    by_hand: true,
                }),
                ..message(
                    62,
                    Speaker::Character(id(WREN)),
                    "Wren",
                    "Robin Vale!\u{200b} At last.",
                )
            },
            SavedMessage {
                hidden: true,
                ..message(63, Speaker::Character(id(WREN)), "SECRET", "SECRET")
            },
            SavedMessage {
                out_of_character: Some(OutOfCharacter {
                    reader: MessageReader::Everyone,
                    standing: true,
                }),
                ..message(64, Speaker::Persona(id(ROBIN)), "SECRET", "SECRET")
            },
            SavedMessage {
                out_of_character: Some(OutOfCharacter {
                    reader: MessageReader::Everyone,
                    standing: false,
                }),
                ..message(65, Speaker::Outside, "", "SECRET")
            },
            SavedMessage {
                present: Present::Unknown,
                ..message(66, Speaker::Character(id(GONE)), "Old Tom", "Bye.")
            },
        ];
        let story = SavedRoleplay {
            id: id(50),
            name: private("The last ferry"),
            summary: private("A crossing"),
            picture: Some(id(70)),
            scene: Some(id(902)),
            sections: vec![section(51, "Now", "It rains.", Reader::Everyone)],
            openings: Vec::new(),
            cast: vec![
                member(WREN, Presence::Stage),
                member(IVO, Presence::Away),
                member(GONE, Presence::Stage),
            ],
            groups: Vec::new(),
            books: vec![id(40)],
            adjusted: vec![
                AdjustedPiece {
                    piece: id(WREN),
                    importance: Some(Importance::Critical),
                    usage: None,
                },
                AdjustedPiece {
                    piece: id(41),
                    importance: None,
                    usage: Some(Usage {
                        enabled: false,
                        when_it_fits: true,
                        ..Usage::default()
                    }),
                },
            ],
            personas: [ROBIN, OTHER]
                .map(|number| RoleplayPersona {
                    id: id(number),
                    kind: PersonaKind::Persona,
                })
                .into(),
            playing: id(ROBIN),
            narrator: Narrator::default(),
            narrator_voice: VoiceSettings {
                model: model(),
                length: None,
            },
            outside_voice: VoiceSettings::default(),
            voice: VoiceSettings::default(),
            background_model: model(),
            readers: vec![id(900)],
            turns: Turns::default(),
            talk: Talk::default(),
            ledger: LedgerSettings::default(),
            stamps: Stamps::Off,
            instructions: private("Write as Robin sees it."),
            closing: private("Short."),
            note: Some(AuthorNote {
                text: private("Slow."),
                below: 4,
            }),
            seed: 77,
            newest: Some(id(66)),
        };
        Example {
            story,
            cast: vec![voiced(WREN, "Wren"), voiced(IVO, "Ivo")],
            personas: vec![robin, other],
            messages,
            book,
            lore: vec![storm],
        }
    }

    fn make(example: &Example, choice: ShareChoice) -> Share {
        let shared = share_story(
            WholeStory {
                story: &example.story,
                cast: &example.cast,
                personas: &example.personas,
                books: &[(&example.book, &example.lore)],
                kinds: &[],
                characters: &[],
                messages: &example.messages,
            },
            choice,
        );
        let mut shared = shared.unwrap();
        assert_eq!(shared.pictures, [id(70)]);
        shared.share.pictures = vec![private("AAAA")];
        shared.share
    }

    fn play(share: &Share) -> &SharedPlay {
        share.play.as_ref().unwrap()
    }

    #[test]
    fn a_shared_story_holds_what_was_ticked_and_nothing_private() {
        let example = example();
        let share = make(&example, ShareChoice::default());
        share.check().unwrap();
        let json = serde_json::to_string(&share).unwrap();
        for left in [
            "SECRET", "Sam", "Short.", "Slow.", "sees it", "1234567", "\u{200b}",
        ] {
            assert!(!json.contains(left), "{left} in {json}");
        }
        // No private id, whatever it belongs to.
        assert!(!json.contains("00000000-0000"), "{json}");

        let play = play(&share);
        let from: Vec<_> = play.messages.iter().map(|one| one.from).collect();
        let wren = SharedSpeaker::Character(play.places[0].character);
        assert_eq!(
            from,
            [
                SharedSpeaker::Narrator,
                SharedSpeaker::Person(0),
                wren,
                SharedSpeaker::Gone
            ]
        );
        let present = Some(vec![SharedSpeaker::Person(0), wren]);
        assert_eq!(play.messages[0].present, present);
        assert_eq!(play.messages[3].present, None);
        assert_eq!(play.people.len(), 1);
        // The settings of this story are the pieces' own now.
        let pieces: Vec<_> = share.story.pieces().collect();
        assert_eq!(pieces[0].importance, Importance::Critical);
        assert!(!pieces[2].usage.enabled);
    }

    #[test]
    fn notes_instructions_and_the_name_follow_the_ticks() {
        let example = example();
        let choice = ShareChoice {
            without_my_name: true,
            note: true,
            instructions: true,
            ..ShareChoice::default()
        };
        let share = make(&example, choice);
        share.check().unwrap();
        let play = play(&share);
        let texts: Vec<_> = play
            .messages
            .iter()
            .map(|one| &**one.text.expose())
            .collect();
        assert_eq!(texts[1], "Hi, I'm {{user}}. Robins sing.");
        assert_eq!(texts[2], "{{user}}! At last.");
        assert_eq!(play.instructions.expose(), "Write as {{user}} sees it.");
        assert_eq!(play.note.as_ref().unwrap().text.expose(), "Slow.");
        assert_eq!(play.closing.expose(), "Short.");
        assert!(!serde_json::to_string(&share).unwrap().contains("Vale"));
    }

    #[test]
    fn a_name_is_replaced_only_where_it_stands_alone() {
        for (text, replaced) in [
            ("Ann, Anna and Ann's Joann", "X, Anna and X's Joann"),
            ("AnnAnn Ann", "AnnAnn X"),
            ("Ännchen", "Ännchen"),
            ("", ""),
        ] {
            assert_eq!(replace_word(text, "Ann", "X"), replaced);
        }
        assert_eq!(replace_word("a", "", "X"), "a");
    }

    fn receive(share: &Share) -> CopiedShare {
        let mut quinn = person(500, "Quinn");
        quinn.id = id(500);
        let receiver = Receiver {
            persona: &quinn,
            kinds: &[],
            now: 1000,
            seed: 9,
        };
        copy_share(share, receiver, &mut counter())
    }

    #[test]
    fn the_receiver_goes_on_in_a_story_of_their_own() {
        let example = example();
        let choice = ShareChoice {
            without_my_name: true,
            ..ShareChoice::default()
        };
        let copied = receive(&make(&example, choice));
        let play = copied.play.unwrap();
        play.story.check().unwrap();
        assert!(play.personas.is_empty());
        assert_eq!(play.story.playing, id(500));
        assert!(play.story.readers.is_empty() && play.story.background_model.is_none());
        assert_eq!(play.story.newest, Some(play.messages[3].id));

        let mut before = None;
        for (message, written) in play.messages.iter().zip(1000..) {
            message.check().unwrap();
            assert_eq!((message.after, message.written), (before, written));
            assert!(message.model.is_none() && message.mark.is_none());
            before = Some(message.id);
        }
        let mine = &play.messages[1];
        assert_eq!(mine.from, Speaker::Persona(id(500)));
        assert_eq!(mine.name.expose(), "Quinn");
        assert_eq!(mine.text.expose(), "Hi, I'm Quinn. Robins sing.");
        let wren = play.story.cast[0].piece;
        assert_eq!(play.messages[2].from, Speaker::Character(wren));
        assert_eq!(mine.present, Present::Known(vec![id(500), wren]));
        assert_eq!(play.messages[3].present, Present::Unknown);
        assert_eq!(play.story.cast[0].place, Presence::Stage);
        assert_eq!(play.story.cast[1].place, Presence::Away);
        // Nothing asks an AI by itself.
        assert!(!copied.item.books[0].pieces[0].usage.when_it_fits);
    }

    #[test]
    fn a_name_that_stays_becomes_a_persona_beside_the_receivers() {
        let copied = receive(&make(&example(), ShareChoice::default()));
        let play = copied.play.unwrap();
        let [robin] = &play.personas[..] else {
            panic!("one persona")
        };
        robin.check().unwrap();
        assert_eq!(robin.name.expose(), "Robin Vale");
        assert!(robin.voice.is_none());
        assert_eq!(play.messages[1].from, Speaker::Persona(robin.id));
        assert_eq!(play.story.personas.len(), 2);
        assert_eq!(play.story.playing, id(500));
    }

    #[test]
    fn a_played_member_of_the_cast_stays_one() {
        let mut example = example();
        example.story.playing = id(WREN);
        example.story.personas = vec![RoleplayPersona {
            id: id(WREN),
            kind: PersonaKind::Character,
        }];
        example.messages = vec![message(61, Speaker::Persona(id(WREN)), "Wren", "Hello.")];
        let share = make(
            &example,
            ShareChoice {
                without_my_name: true,
                ..ShareChoice::default()
            },
        );
        share.check().unwrap();
        assert_eq!(play(&share).messages[0].name.expose(), "Wren");
        let play = receive(&share).play.unwrap();
        let wren = play.story.cast[0].piece;
        assert_eq!(play.messages[0].from, Speaker::Persona(wren));
        let kinds: Vec<_> = play.story.personas.iter().map(|one| one.kind).collect();
        assert_eq!(kinds, [PersonaKind::Persona, PersonaKind::Character]);
        play.story.check().unwrap();
    }

    #[test]
    fn one_character_can_be_shared_too() {
        let example = example();
        let selection = Selection {
            subject: Subject::Character(&example.cast[0]),
            books: &[],
            kinds: &[],
            characters: &[],
        };
        let shared = share_item(selection, true).unwrap();
        assert_eq!(shared.share.check().unwrap().ages, [30]);
        let copied = receive(&shared.share);
        assert!(copied.play.is_none());
        assert!(matches!(copied.item.subject, CopiedSubject::Character(_)));
    }
}
