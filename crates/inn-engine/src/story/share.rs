//! Private shares: from the user's own story to a copy for one other person, and
//! from that copy to a story of the receiver's own.

use std::collections::HashMap;

use inn_protocol::text::only_what_shows;
use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::copy::{Copied, CopiedSubject, copy_story};
use super::names::{Names, names_of};
use super::publish::{Numbers, PublishError, Selection, Subject, publish};
use super::ties::to_whoever_plays;
use crate::library::Prepared;
use crate::map::{MapPick, WholeMaps, publish_with_scene};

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
    /// See [`Selection::ties`].
    pub ties: &'a [Uuid],
    /// The branch on screen, oldest first. Empty unless the user ticked it.
    pub messages: &'a [SavedMessage],
    /// Its maps, and what the user picked of them. None unless they ticked it.
    pub maps: Option<(WholeMaps<'a>, &'a MapPick)>,
}

#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Shared {
    /// Without its pictures. Add them, then call `check` and show all of it to
    /// the user before it is locked.
    pub share: Share,
    /// The private pictures to redraw and add, in the order of their numbers.
    pub pictures: Vec<Uuid>,
    /// Sections and ties that stay behind because no AI may read them. The screen says so.
    pub left_out: Vec<Uuid>,
    /// See [`Published::ties_left_out`](super::Published::ties_left_out).
    pub ties_left_out: Vec<Uuid>,
    /// What the persona who is played now is called, in their record and on
    /// their messages. If it is empty, `without_my_name` does nothing, and the
    /// screen says so: no name is known, or a member of the cast is played.
    pub my_names: Vec<String>,
    /// With `without_my_name`: where a part of those names still stands, as
    /// JSON pointers into the share. The screen shows each place.
    pub name_left: Vec<String>,
}

crate::private_debug!(WholeStory<'_>, Shared);

/// A share of a character, a lorebook or a scene.
pub fn share_item(selection: Selection, explicit: bool) -> Result<Shared, PublishError> {
    let of_subject: Vec<Uuid> = match selection.subject {
        Subject::Character(piece) => for_no_ai([piece]).collect(),
        Subject::Lorebook => Vec::new(),
        Subject::Scene(scene, cast) => hidden(&scene.sections).chain(for_no_ai(cast)).collect(),
    };
    let lore = selection.books.iter().flat_map(|(_, pieces)| *pieces);
    let left_out = of_subject.into_iter().chain(for_no_ai(lore)).collect();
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
        left_out,
        ties_left_out: published.ties_left_out,
        my_names: Vec::new(),
        name_left: Vec::new(),
    })
}

pub(crate) fn hidden(sections: &[Section]) -> impl Iterator<Item = Uuid> {
    let nobodys = sections.iter().filter(|one| one.reader == Reader::Nobody);
    nobodys.map(|section| section.id)
}

pub(super) fn hidden_ties(piece: &Piece) -> impl Iterator<Item = Uuid> {
    let nobodys = piece.ties.iter().filter(|tie| tie.reader == Reader::Nobody);
    nobodys.map(|tie| tie.id)
}

/// Sections and ties that stay behind because no AI may read them.
pub(crate) fn for_no_ai<'a>(
    pieces: impl IntoIterator<Item = &'a Piece>,
) -> impl Iterator<Item = Uuid> {
    pieces
        .into_iter()
        .flat_map(|piece| hidden(&piece.sections).chain(hidden_ties(piece)))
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
        ties,
        messages,
        maps,
    } = whole;
    let adjust = |piece: &Piece| adjusted(piece, story);
    let mut cast: Vec<Piece> = cast.iter().map(adjust).collect();
    for member in &mut cast {
        // Whom somebody played before is in the cast without one.
        member.voice.get_or_insert_default();
    }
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
            ties,
        },
        &mut numbers,
    )?;
    let mut prepared = Prepared {
        story: published.story,
        pictures: published.pictures,
        numbers,
        left_out: Vec::new(),
        tags_left_out: Vec::new(),
        ties_left_out: published.ties_left_out,
    };
    if let Some((maps, pick)) = maps {
        publish_with_scene(maps, pick, kinds, &mut prepared)?;
    }
    let numbers = &prepared.numbers;
    let in_cast = |id: Uuid| {
        let is_there = cast.iter().any(|piece| piece.id == id)
            && story.cast.iter().any(|member| member.piece == id);
        is_there.then(|| numbers.known(id)).flatten()
    };

    let left_out = hidden(&story.sections)
        .chain(for_no_ai(
            cast.iter().filter(|piece| in_cast(piece.id).is_some()),
        ))
        .chain(for_no_ai(books.iter().flat_map(|(_, pieces)| *pieces)))
        .collect();
    // A member of the cast keeps their name, whoever plays them.
    let names = if in_cast(story.playing).is_some() {
        Names::default()
    } else {
        Names::of(story.playing, personas, messages)
    };
    let mut out = Sharer {
        story,
        personas,
        written: messages,
        in_cast: &in_cast,
        names: &names,
        without: choice.without_my_name,
        people: Vec::new(),
        ids: Vec::new(),
    };
    let messages: Vec<SharedMessage> = messages.iter().filter_map(|one| out.message(one)).collect();
    let words = |text: &Private<String>, ticked: bool| {
        if ticked {
            out.words(text, STORY_LIMITS.text)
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
        lore_fits: story.lore_fits,
        messages,
        note: story.note.as_ref().filter(|_| choice.note).map(|note| {
            let AuthorNote { text, below } = note;
            AuthorNote {
                text: out.words(text, STORY_LIMITS.text),
                below: *below,
            }
        }),
        instructions: words(&story.instructions, choice.instructions),
        closing: words(&story.closing, choice.instructions),
        people: out.people,
    };
    let share = Share {
        explicit: choice.explicit,
        adults_in_messages: choice.adults_in_messages,
        story: prepared.story,
        play: Some(play),
        pictures: Vec::new(),
    };
    Ok(Shared {
        name_left: if choice.without_my_name {
            names.left_in(&share)
        } else {
            Vec::new()
        },
        share,
        pictures: prepared.pictures,
        left_out,
        ties_left_out: prepared.ties_left_out,
        my_names: names.whole,
    })
}

/// The piece with what the story sets for it as its own, and without the persona who is
/// played now.
pub(crate) fn adjusted(piece: &Piece, story: &SavedRoleplay) -> Piece {
    let mut piece = piece.clone();
    let mut adjusted = story.adjusted.iter();
    if let Some(own) = adjusted.find(|own| own.piece == piece.id) {
        piece.importance = own.importance.unwrap_or(piece.importance);
        piece.usage = own.usage.clone().unwrap_or(piece.usage);
    }
    // One of the cast goes along, whoever plays them.
    if !story
        .cast
        .iter()
        .any(|member| member.piece == story.playing)
    {
        to_whoever_plays(&mut piece, story.playing);
    }
    piece
}

/// What a story would be as a scene. Taken apart without `..`, so that a new
/// field does not compile until somebody decides whether it is shared.
pub(crate) fn scene_of(story: &SavedRoleplay) -> Scene {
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
        // With the messages, apart from the scene.
        lore_fits: _,
        // It costs whoever plays, so they decide.
        think_first: _,
        // Already in the pieces.
        adjusted: _,
        // Those that messages name go along by themselves.
        personas: _,
        playing: _,
        // Only a scene, before anybody has gone anywhere.
        elsewhere: _,
        may_split: _,
        narrator,
        // They name the user's models and AI services.
        director: _,
        narrator_voice: _,
        outside_voice: _,
        voice: _,
        background_model: _,
        readers: _,
        turns,
        // The receiver's own choice.
        talk: _,
        ledger: _,
        memory: _,
        tidying: _,
        stamps: _,
        nudges: _,
        wishes: _,
        level: _,
        taste: _,
        short_lines: _,
        skip_dull: _,
        traits: _,
        moods: _,
        clothes_left: _,
        // How somebody wants close moments is theirs alone.
        close: _,
        colours: _,
        // It can show places that the receiver does not get.
        map: _,
        // Only if they are ticked, apart from the scene.
        instructions: _,
        closing: _,
        note: _,
        seed: _,
        newest: _,
        // The screen asks the user to read it over first.
        drafted_from_private: _,
        drafted_from_outside: _,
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
        level: None,
        note: None,
        drafted_from_private: false,
        drafted_from_outside: false,
        shipped: false,
        made: None,
    }
}

struct Sharer<'a> {
    story: &'a SavedRoleplay,
    personas: &'a [Piece],
    /// The messages, for the name of somebody whose record is gone.
    written: &'a [SavedMessage],
    in_cast: &'a dyn Fn(Uuid) -> Option<u16>,
    names: &'a Names,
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
            hints: _,
            first_move: _,
            ledger: _,
            mark: _,
            model: _,
            ended: _,
            opening: _,
            begins_stretch: _,
            // Its description may tell what the text does not.
            picture: _,
        } = message;
        if *hidden || out_of_character.is_some() {
            return None;
        }
        let speaker = match from {
            Speaker::Persona(id) => self.person(*id),
            Speaker::Character(id) => {
                (self.in_cast)(*id).map_or(SharedSpeaker::Gone, SharedSpeaker::Character)
            }
            Speaker::Narrator => SharedSpeaker::Narrator,
            Speaker::Outside => return None,
        };
        let nameless = matches!(from, Speaker::Persona(id) if self.is_me(*id));
        let present = match present {
            Present::Unknown => None,
            Present::Known(ids) => {
                let mut present = Vec::new();
                for id in ids {
                    let one = if self.story.personas.iter().any(|one| one.id == *id) {
                        Some(self.person(*id))
                    } else {
                        (self.in_cast)(*id).map(SharedSpeaker::Character)
                    };
                    present.extend(one.filter(|one| !present.contains(one)));
                }
                Some(present)
            }
        };
        Some(SharedMessage {
            from: speaker,
            name: if nameless || speaker == SharedSpeaker::Narrator {
                Private::default()
            } else {
                self.words(name, STORY_LIMITS.name)
            },
            text: self.words(text, STORY_LIMITS.text),
            present,
            stamp: stamp
                .as_ref()
                .map(|MessageStamp { stamp, by_hand: _ }| Stamp {
                    time: self.words(&stamp.time, STORY_LIMITS.time),
                    place: self.words(&stamp.place, STORY_LIMITS.name),
                }),
        })
    }

    fn person(&mut self, id: Uuid) -> SharedSpeaker {
        let at = self.ids.iter().position(|known| *known == id);
        let at = at.unwrap_or_else(|| {
            let piece = self.personas.iter().find(|piece| piece.id == id);
            let character = (self.in_cast)(id);
            let name = if character.is_some() || self.is_me(id) {
                Private::default()
            } else {
                // An empty name would give the receiver their place.
                let mut names = names_of(id, self.personas, self.written);
                names.next().unwrap_or("?".to_owned()).into()
            };
            self.people.push(SharedPerson {
                name,
                age: piece
                    .filter(|_| character.is_none())
                    .and_then(|one| one.age),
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

    /// Without what nobody can see, and without the persona's name if ticked. The
    /// name stays where the mark would make the text longer than it may be.
    fn words(&self, text: &Private<String>, most: u32) -> Private<String> {
        let text = only_what_shows(text.expose());
        if self.without {
            let marked = self.names.replaced(&text);
            if marked.chars().count() <= most as usize {
                return marked.into();
            }
        }
        text.into()
    }
}

/// Stands as the creator on all that came with a share: shown after "Made by".
/// It says no name, because a link does not prove one. The assistant tells by a
/// creator what somebody else wrote, so it stays when the user edits the text.
pub const SHARED_CREATOR: &str = "someone who shared it with you";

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
    let item = copy_story(&share.story, SHARED_CREATOR, receiver.kinds, new_id);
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
        lore_fits,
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
            piece.creator = SHARED_CREATOR.to_owned().into();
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
        text.replace(USER_MARK, me.name.expose()).into()
    };
    // These are short, and a long name may not fit.
    let short = |text: &Private<String>, most: u32| -> Private<String> {
        let text: String = words(text).expose().chars().take(most as usize).collect();
        text.into()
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
                name: if is_me {
                    me.name.clone()
                } else {
                    short(name, STORY_LIMITS.name)
                },
                text: words(text),
                revision: 0,
                hidden: false,
                present,
                stamp: stamp.as_ref().map(|Stamp { time, place }| MessageStamp {
                    stamp: Stamp {
                        time: short(time, STORY_LIMITS.time),
                        place: short(place, STORY_LIMITS.name),
                    },
                    by_hand: false,
                }),
                out_of_character: None,
                events: Vec::new(),
                hints: Vec::new(),
                first_move: false,
                ledger: LedgerNotes::default(),
                mark: None,
                model: None,
                ended: ReplyEnd::Complete,
                opening: None,
                begins_stretch: false,
                picture: None,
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
        lore_fits: *lore_fits,
        think_first: false,
        adjusted: Vec::new(),
        personas: own,
        playing: me.id,
        elsewhere: Vec::new(),
        may_split: true,
        level: None,
        taste: None,
        short_lines: None,
        skip_dull: None,
        traits: None,
        moods: None,
        clothes_left: Vec::new(),
        close: StoryClose::default(),
        colours: None,
        narrator: scene.narrator.clone(),
        narrator_voice: VoiceSettings::default(),
        outside_voice: VoiceSettings::default(),
        voice: VoiceSettings::default(),
        background_model: None,
        readers: Vec::new(),
        turns: scene.turns,
        talk: Talk::default(),
        wishes: WishUse::default(),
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
        director: SceneDirector::default(),
        nudges: Vec::new(),
        memory: MemoryUse::default(),
        tidying: Tidying::default(),
        map: MapSettings {
            seed: receiver.seed,
            ..MapSettings::default()
        },
        drafted_from_private: false,
        drafted_from_outside: false,
    };
    CopiedPlay {
        personas,
        story,
        messages,
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{counter, id, piece, section, tie, with_wishes};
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
        with_wishes(&mut person, "SECRET");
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
                settings: Tuning::default(),
            },
        }
    }

    fn model() -> Option<ModelRef> {
        Some(ModelRef {
            service: ServiceRef::Own(id(900)),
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
            hints: vec![HintNote {
                hint: id(903),
                what: HintStep::Given,
            }],
            first_move: true,
            events: Vec::new(),
            ledger: LedgerNotes::default(),
            mark: Some(MemoryMark::Hurt),
            model: model(),
            ended: ReplyEnd::Broken,
            opening: Some(id(901)),
            begins_stretch: true,
            picture: Some(MessagePicture {
                picture: id(903),
                description: private("SECRET"),
            }),
        }
    }

    fn example() -> Example {
        let voiced = |number, name| {
            let mut one = person(number, name);
            let ledger = serde_json::json!({
                "lines": [{"line": {"other": "SECRET"}, "now": "SECRET", "secret": true}],
                "outfits": [{"id": id(number + 300), "name": "SECRET", "pieces": []}],
            });
            one.voice = Some(Voice {
                ledger: serde_json::from_value(ledger).unwrap(),
                ..Voice::default()
            });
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
            lore_fits: false,
            think_first: true,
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
            elsewhere: Vec::new(),
            may_split: true,
            level: None,
            taste: Some(false),
            short_lines: None,
            skip_dull: None,
            traits: None,
            moods: None,
            clothes_left: Vec::new(),
            close: StoryClose {
                people: vec![ClosePerson {
                    piece: id(WREN),
                    may_begin: Some(true),
                    text: private("SECRET"),
                }],
                themes: vec![ThemeAnswer {
                    id: id(904),
                    yes: true,
                }],
                ..StoryClose::default()
            },
            colours: Some(StoryColours {
                room: 265,
                light: 75,
                strength: 100,
            }),
            narrator: Narrator::default(),
            narrator_voice: VoiceSettings {
                model: model(),
                length: None,
                settings: Tuning::default(),
            },
            outside_voice: VoiceSettings::default(),
            voice: VoiceSettings::default(),
            background_model: model(),
            readers: vec![ServiceRef::Own(id(900))],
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
            director: SceneDirector {
                model: model(),
                ..SceneDirector::default()
            },
            wishes: WishUse {
                on: false,
                dropped: vec![id(904)],
            },
            nudges: vec![private("SECRET")],
            memory: MemoryUse::default(),
            tidying: Tidying::default(),
            map: MapSettings::default(),
            drafted_from_private: false,
            drafted_from_outside: false,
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
        make_all(example, choice).share
    }

    fn make_all(example: &Example, choice: ShareChoice) -> Shared {
        let shared = share_story(
            WholeStory {
                story: &example.story,
                cast: &example.cast,
                personas: &example.personas,
                books: &[(&example.book, &example.lore)],
                kinds: &[],
                characters: &[],
                ties: &[],
                messages: &example.messages,
                maps: None,
            },
            choice,
        );
        let mut shared = shared.unwrap();
        assert_eq!(shared.pictures, [id(70)]);
        shared.share.pictures = vec![private("AAAA")];
        shared
    }

    fn play(share: &Share) -> &SharedPlay {
        share.play.as_ref().unwrap()
    }

    #[test]
    fn whoever_adds_a_published_story_decides_about_thinking_themselves() {
        let story = example().story;
        assert!(story.think_first);
        let scene = serde_json::to_string(&scene_of(&story)).unwrap();
        assert!(!scene.contains("think"), "{scene}");
    }

    #[test]
    fn a_shared_story_holds_what_was_ticked_and_nothing_private() {
        let example = example();
        let share = make(&example, ShareChoice::default());
        share.check().unwrap();
        let json = serde_json::to_string(&share).unwrap();
        for left in [
            "SECRET",
            "Sam",
            "Short.",
            "Slow.",
            "sees it",
            "1234567",
            "\u{200b}",
            "taste",
            "think",
            "may_begin",
            "first_move",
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
        assert!(play.messages[0].name.expose().is_empty());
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

    const WITHOUT: ShareChoice = ShareChoice {
        explicit: false,
        adults_in_messages: false,
        without_my_name: true,
        note: true,
        instructions: true,
    };

    #[test]
    fn a_renamed_or_deleted_persona_is_still_taken_out() {
        let mut example = example();
        example.personas[0].name = private("Al\u{200b}ex");
        example.story.instructions = private("Alex and robin.");
        let made = make_all(&example, WITHOUT);
        // Also what they are called on a message that stays behind.
        assert_eq!(made.my_names, ["Robin Vale", "SECRET", "Alex"]);
        let shared = play(&made.share);
        assert_eq!(shared.messages[2].text.expose(), "{{user}}! At last.");
        assert_eq!(shared.instructions.expose(), "{{user}} and robin.");

        example.personas.clear();
        let made = make_all(&example, WITHOUT);
        assert_eq!(made.my_names, ["Robin Vale", "SECRET"]);
        let shared = play(&made.share);
        assert_eq!(shared.messages[2].text.expose(), "{{user}}! At last.");

        // Nobody knows what they were called, and the screen must say so.
        example.messages.clear();
        assert!(make_all(&example, WITHOUT).my_names.is_empty());
    }

    #[test]
    fn every_place_where_a_part_of_the_name_is_left_is_told() {
        let mut example = example();
        example.story.instructions = private("As robin.");
        example.story.note = Some(AuthorNote {
            text: private("Ms Vale is late."),
            below: 1,
        });
        example.story.sections[0].text = private("Robin waits.");
        example.cast[0].summary = private("Knows ROBIN");
        example.lore[0].name = private("Vale storm");
        let made = make_all(&example, WITHOUT);
        let json = serde_json::to_value(&made.share).unwrap();
        let mut left: Vec<_> = made
            .name_left
            .iter()
            .map(|at| json.pointer(at).unwrap().as_str().unwrap())
            .collect();
        left.sort_unstable();
        let expected = [
            "As robin.",
            "Hi, I'm {{user}}. Robins sing.",
            "Knows ROBIN",
            "Ms Vale is late.",
            "Robin waits.",
            "Vale storm",
        ];
        assert_eq!(left, expected);
        let unticked = ShareChoice {
            without_my_name: false,
            ..WITHOUT
        };
        assert!(make_all(&example, unticked).name_left.is_empty());
    }

    #[test]
    fn a_word_of_the_format_is_not_taken_for_a_name() {
        let mut example = example();
        // A stage, a person, a standard importance, an automatic place.
        example.personas[0].name = private("Stage Person Standard Auto Everyone");
        example.messages.truncate(1);
        let made = make_all(&example, WITHOUT);
        assert_eq!(made.name_left, Vec::<String>::new());
        example.messages[0].stamp = Some(MessageStamp {
            stamp: Stamp {
                time: private(""),
                place: private("The stage"),
            },
            by_hand: false,
        });
        let made = make_all(&example, WITHOUT);
        assert_eq!(made.name_left, ["/play/messages/0/stamp/place"]);
    }

    #[test]
    fn sections_that_stay_behind_are_told() {
        let mut example = example();
        let nobodys = section(52, "SECRET", "SECRET", Reader::Nobody);
        example.story.sections.push(nobodys.clone());
        example.lore[0].sections = vec![Section {
            id: id(53),
            ..nobodys
        }];
        let left = make_all(&example, WITHOUT).left_out;
        assert_eq!(left, [52, WREN + 200, IVO + 200, 53].map(id));
    }

    #[test]
    fn a_text_stays_short_enough_to_be_saved() {
        let mut example = example();
        let most = STORY_LIMITS.text as usize;
        let long = "Robin Vale ".repeat(most / 11);
        example.messages[1].text = private(&long);
        // With a longer name in every place it could not be saved.
        let made = make_all(&example, WITHOUT);
        assert!(made.share.check().is_err());
        example.messages[1].text = private(&"Robin Vale ".repeat(most / 201));
        let share = make(&example, WITHOUT);
        share.check().unwrap();
        let mut long = person(500, &"Q".repeat(STORY_LIMITS.name as usize));
        long.id = id(500);
        let receiver = Receiver {
            persona: &long,
            kinds: &[],
            now: 1,
            seed: 1,
        };
        let copied = copy_share(&share, receiver, &mut counter());
        let play = copied.play.unwrap();
        play.messages.iter().for_each(|one| one.check().unwrap());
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
        assert!(example.story.think_first && !play.story.think_first);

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
        // Everything says that somebody else made it.
        let CopiedSubject::Scene(scene, cast) = &copied.item.subject else {
            panic!("a scene");
        };
        let books = &copied.item.books;
        let lore = books.iter().flat_map(|one| &one.pieces);
        let creators = cast.iter().chain(lore).map(|piece| &piece.creator);
        let creators = creators.chain(books.iter().map(|one| &one.book.creator));
        for creator in creators.chain([&scene.creator]) {
            assert_eq!(creator.expose(), SHARED_CREATOR);
        }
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
    fn a_persona_who_joined_the_cast_goes_along() {
        let mut example = example();
        // A new persona has no voice, and keeps none when they stay in the story.
        let wren = example.cast.iter_mut().find(|one| one.id == id(WREN));
        wren.unwrap().voice = None;
        let share = make(&example, ShareChoice::default());
        share.check().unwrap();
        let play = receive(&share).play.unwrap();
        play.story.check().unwrap();
        let with_voice = make(&self::example(), ShareChoice::default());
        let with_voice = receive(&with_voice).play.unwrap();
        assert_eq!(play.story.cast.len(), with_voice.story.cast.len());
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
        // Their age is on the piece.
        assert_eq!(play(&share).people[0].age, None);
        let play = receive(&share).play.unwrap();
        let wren = play.story.cast[0].piece;
        assert_eq!(play.messages[0].from, Speaker::Persona(wren));
        let kinds: Vec<_> = play.story.personas.iter().map(|one| one.kind).collect();
        assert_eq!(kinds, [PersonaKind::Persona, PersonaKind::Character]);
        play.story.check().unwrap();
    }

    #[test]
    fn a_tie_to_the_persona_leads_to_whoever_plays_it_then() {
        let mut example = example();
        example.cast[0].ties = vec![
            tie(101, Some(ROBIN), "Robin Vale", "Owes her a boat."),
            tie(102, Some(IVO), "Ivo", ""),
            tie(103, Some(OTHER), "Sam", "Never writes back."),
        ];
        let shared = make_all(&example, ShareChoice::default());
        assert_eq!(shared.ties_left_out, [id(103)]);
        let wren = shared.share.story.pieces().next().unwrap();
        let ties: Vec<_> = wren
            .ties
            .iter()
            .map(|tie| (tie.to.is_some(), tie.name.expose().as_str()))
            .collect();
        assert_eq!(ties, [(false, "{{user}}"), (true, "Ivo")]);

        // One of the cast stays who they are, whoever plays them.
        example.story.playing = id(IVO);
        let shared = make_all(&example, ShareChoice::default());
        let wren = shared.share.story.pieces().next().unwrap();
        let names: Vec<_> = wren
            .ties
            .iter()
            .map(|tie| tie.name.expose().as_str())
            .collect();
        assert_eq!(names, ["Ivo"]);
    }

    #[test]
    fn that_the_assistant_read_something_private_stays_behind() {
        let all = ShareChoice {
            note: true,
            instructions: true,
            ..ShareChoice::default()
        };
        let item = |example: &Example| {
            let selection = Selection {
                subject: Subject::Character(&example.cast[0]),
                books: &[(&example.book, &example.lore)],
                kinds: &[],
                characters: &[],
                ties: &[],
            };
            share_item(selection, false).unwrap().share
        };
        let plain = example();
        let mut marked = example();
        marked.story.drafted_from_private = true;
        marked.story.drafted_from_outside = true;
        marked.book.drafted_from_private = true;
        marked.book.drafted_from_outside = true;
        marked.book.for_story = true;
        marked.book.shipped = true;
        let pieces = marked.cast.iter_mut().chain(&mut marked.personas);
        for piece in pieces.chain(&mut marked.lore) {
            piece.drafted_from_private = true;
            piece.drafted_from_outside = true;
            piece.for_story = true;
            piece.shipped = true;
            piece.left_empty = vec![EmptyPart::Age];
            piece.made = Some(77);
        }
        for (plain, marked) in [
            (make(&plain, all), make(&marked, all)),
            (item(&plain), item(&marked)),
        ] {
            let marked = serde_json::to_string(&marked).unwrap();
            assert_eq!(serde_json::to_string(&plain).unwrap(), marked);
            for mark in [
                "drafted_from_private",
                "drafted_from_outside",
                "for_story",
                "shipped",
                "left_empty",
                "\"made\"",
            ] {
                assert!(!marked.contains(mark));
            }
        }
    }

    #[test]
    fn one_character_can_be_shared_too() {
        let example = example();
        let selection = Selection {
            subject: Subject::Character(&example.cast[0]),
            books: &[],
            kinds: &[],
            characters: &[],
            ties: &[],
        };
        let shared = share_item(selection, true).unwrap();
        assert_eq!(shared.share.check().unwrap().ages, [30]);
        let copied = receive(&shared.share);
        assert!(copied.play.is_none());
        assert!(matches!(copied.item.subject, CopiedSubject::Character(_)));
    }
}
