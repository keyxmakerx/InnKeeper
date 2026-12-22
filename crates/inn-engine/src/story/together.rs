//! Several people in one story: what leaves the host's browser, what a player's
//! browser sends, and what the other side makes of it.
//!
//! The host's types are taken apart here field by field, without `..`. So a new
//! field does not compile until somebody decides whether the players get it.
//! Nothing keeps an id of the host's records. What has no new id stays behind.

use std::collections::{HashMap, HashSet};
use std::fmt;

use inn_protocol::*;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::scene::is_player;
use super::share::SHARED_CREATOR;
use crate::ledger::{open_notes, open_starts, own_notes};

/// Which new id each id in the host's records has in the shared story: of the
/// cast, personas, messages and pictures. The host keeps it, and a player never
/// gets it.
#[derive(Clone, Default, PartialEq, Eq, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Ids(HashMap<Uuid, Uuid>);

crate::private_debug!(Ids);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TogetherError {
    /// A new id is one of the host's own, or stands for two things.
    BadIds,
    /// What was asked for has no new id.
    NoId,
}

impl fmt::Display for TogetherError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::BadIds => "ids that are not new",
            Self::NoId => "an id is missing",
        })
    }
}

impl std::error::Error for TogetherError {}

impl Ids {
    /// Every function here calls this first.
    fn check(&self) -> Result<(), TogetherError> {
        let mut seen = HashSet::new();
        let is_new = |id: &Uuid| !self.0.contains_key(id) && seen.insert(*id);
        match self.0.values().all(is_new) {
            true => Ok(()),
            false => Err(TogetherError::BadIds),
        }
    }

    fn of(&self, id: Uuid) -> Option<Uuid> {
        self.0.get(&id).copied()
    }

    /// Of a line of the Ledger. None if nobody has met them yet.
    fn change(&self, change: LedgerChange) -> Option<LedgerChange> {
        let LedgerChange {
            whose,
            line,
            now,
            secret,
            by_hand,
        } = change;
        let text = |text: Private<String>| seen(&text);
        Some(LedgerChange {
            whose: self.of(whose)?,
            line: match line {
                LedgerLine::Piece(name) => LedgerLine::Piece(text(name)),
                LedgerLine::Other(name) => LedgerLine::Other(text(name)),
                LedgerLine::Doing
                | LedgerLine::Heading
                | LedgerLine::Feeling
                | LedgerLine::Clothing => line,
            },
            now: now.map(|now| match now {
                LedgerValue::Words(words) => LedgerValue::Words(text(words)),
                LedgerValue::Number(_) | LedgerValue::Step(_) => now,
            }),
            secret,
            by_hand,
        })
    }

    /// Without secrets, whatever the Ledger has handed over.
    fn open_changes(&self, changes: Vec<LedgerChange>) -> Vec<LedgerChange> {
        let open = changes.into_iter().filter(|change| !change.is_secret());
        open.filter_map(|change| self.change(change))
            .map(|change| LedgerChange {
                // Nobody else needs to know what the host wrote themselves.
                by_hand: false,
                ..change
            })
            .collect()
    }
}

/// The members of the cast whom a persona has met: those on stage now, and those
/// who were there for a message together with a persona. By the host's ids. Give
/// it only the messages since the story was opened to others. Somebody who was
/// met stays known, so keep what was found before.
pub fn met_in(roleplay: &SavedRoleplay, messages: &[SavedMessage]) -> Vec<Uuid> {
    let is_persona = |id: &Uuid| roleplay.personas.iter().any(|one| one.id == *id);
    let mut met: HashSet<Uuid> = roleplay
        .cast
        .iter()
        .filter(|member| member.place == Presence::Stage)
        .map(|member| member.piece)
        .collect();
    for message in messages.iter().filter(|one| !one.hidden) {
        if let Present::Known(ids) = &message.present
            && ids.iter().any(is_persona)
        {
            met.extend(ids);
        }
    }
    let cast = roleplay.cast.iter().map(|member| member.piece);
    cast.filter(|id| met.contains(id)).collect()
}

/// Which messages out of character everybody sees, in the order of the messages:
/// what people write to everyone or to the narrator, and what the AI answers to
/// a player. An answer to the host may hold any secret, and so may the question,
/// if the host asked the AI beside the story alone.
fn open_asides(roleplay: &SavedRoleplay, messages: &[SavedMessage]) -> Vec<bool> {
    let mut answers_a_player = false;
    let is_open = |message: &SavedMessage| {
        let reader = message.out_of_character?.reader;
        if message.hidden {
            return None;
        }
        Some(match message.from {
            Speaker::Persona(id) => {
                answers_a_player = is_player(roleplay, id);
                answers_a_player || reader != MessageReader::Only(Audience::Outside)
            }
            Speaker::Outside => answers_a_player,
            Speaker::Character(_) | Speaker::Narrator => reader == MessageReader::Everyone,
        })
    };
    let open = messages.iter().map(is_open);
    open.map(Option::unwrap_or_default).collect()
}

/// What everybody in the story has read, and the newest message, which is a
/// player's question. A message from before a player came is not among them.
pub(super) fn open_messages<'a>(
    roleplay: &SavedRoleplay,
    messages: &'a [SavedMessage],
) -> Vec<&'a SavedMessage> {
    let players: Vec<Uuid> = roleplay
        .cast
        .iter()
        .map(|member| member.piece)
        .filter(|id| is_player(roleplay, *id))
        .collect();
    let shown = |one: &&SavedMessage| !one.hidden && !one.text.expose().trim().is_empty();
    let newest = messages.iter().rev().find(shown).map(|one| one.id);
    let asides = open_asides(roleplay, messages);
    let open = |(message, is_open): &(&SavedMessage, bool)| {
        let all_there = match &message.present {
            Present::Known(ids) => players.iter().all(|id| ids.contains(id)),
            // An old chat that was brought in, which nobody else may have seen.
            Present::Unknown => false,
        };
        let may_be_read = message.out_of_character.is_none() || *is_open;
        !message.hidden && (Some(message.id) == newest || (all_there && may_be_read))
    };
    let all = messages.iter().zip(asides).filter(open);
    all.map(|(message, _)| message).collect()
}

fn open_sections(sections: &[Section]) -> Vec<TogetherSection> {
    let open = |section: &Section| {
        let Section {
            id: _,
            title,
            text,
            reader,
            locked: _,
            place: _,
        } = section;
        let is_open = *reader == Reader::Everyone && !text.expose().trim().is_empty();
        is_open.then(|| TogetherSection {
            title: seen(title),
            text: seen(text),
        })
    };
    sections.iter().filter_map(open).collect()
}

/// What the host says about the story when it is opened to others.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Opened {
    /// See [`TogetherStory::explicit`].
    pub explicit: bool,
    /// See [`TogetherStory::so_far`]. The host has read it over.
    #[ts(as = "String")]
    pub so_far: Private<String>,
    /// The last message that stays behind. None if the whole branch goes along.
    pub after: Option<Uuid>,
}

crate::private_debug!(Opened);

/// The story without its cast. `messages` are the whole branch, the oldest first.
pub fn shared_story(
    roleplay: &SavedRoleplay,
    messages: &[SavedMessage],
    opened: &Opened,
    ids: &Ids,
) -> Result<TogetherStory, TogetherError> {
    ids.check()?;
    let SavedRoleplay {
        id: _,
        name,
        summary,
        picture,
        scene: _,
        sections,
        // Ways into the story that were not taken.
        openings: _,
        cast,
        groups: _,
        books: _,
        adjusted: _,
        personas: _,
        playing,
        narrator,
        narrator_voice: _,
        outside_voice: _,
        voice: _,
        background_model: _,
        readers: _,
        turns,
        talk: _,
        director: _,
        nudges: _,
        ledger,
        memory: _,
        stamps,
        instructions: _,
        closing: _,
        note: _,
        seed: _,
        newest: _,
        // The shared story gets maps of its own.
        map: _,
        drafted_from_private: _,
    } = roleplay;
    let before = opened.after.map_or(0, |after| {
        let at = messages.iter().position(|one| one.id == after);
        // Without that message nobody knows where to begin, so all stay behind.
        at.map_or(messages.len(), |at| at + 1)
    });
    let has_ledger = ledger.runs != LedgerRuns::Off;
    let starts = match has_ledger {
        true => open_starts(&messages[..before], ledger),
        false => Vec::new(),
    };
    let on_stage = cast.iter().filter(|one| one.place == Presence::Stage);
    let mut stage: Vec<Uuid> = Vec::new();
    for id in on_stage.map(|one| one.piece).chain([*playing]) {
        let id = ids.of(id).filter(|id| !stage.contains(id));
        stage.extend(id);
    }
    Ok(TogetherStory {
        name: seen(name),
        summary: seen(summary),
        picture: picture.and_then(|id| ids.of(id)),
        explicit: opened.explicit,
        sections: open_sections(sections),
        so_far: seen(&opened.so_far),
        narrator: narrator.style != NarratorStyle::None,
        order: turns.order,
        stamps: *stamps == Stamps::Shown,
        ledger: has_ledger,
        starts: ids.open_changes(starts),
        stage,
    })
}

/// One of the cast, or a persona. Only for somebody who was met, see [`met_in`],
/// or whom the host shows.
pub fn cast_of(
    piece: &Piece,
    roleplay: &SavedRoleplay,
    ids: &Ids,
) -> Result<TogetherCast, TogetherError> {
    ids.check()?;
    let Piece {
        id,
        kind: _,
        name,
        summary,
        picture,
        accent,
        tags: _,
        creator: _,
        age,
        sections,
        importance: _,
        usage: _,
        place: _,
        links: _,
        spoiler: _,
        voice: _,
        plan: _,
        drafted_from_private: _,
        kept: _,
    } = piece;
    Ok(TogetherCast {
        id: ids.of(*id).ok_or(TogetherError::NoId)?,
        person: roleplay.personas.iter().any(|one| one.id == *id),
        name: seen(name),
        summary: seen(summary),
        age: *age,
        picture: picture.and_then(|id| ids.of(id)),
        accent: *accent,
        sections: open_sections(sections),
    })
}

/// What of one message leaves the host's browser.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SharedMessage {
    /// The message, by the host's id. Not to be sent.
    pub of: Uuid,
    /// None if a player wrote it, whose browser has sent it.
    pub message: Option<TogetherMessage>,
    /// For everybody.
    pub notes: TogetherNotes,
    /// For one player each, and nobody else.
    pub secrets: Vec<SecretNotes>,
}

/// What only a player and the host know about the player's persona.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct SecretNotes {
    /// The persona, by the host's id. Not to be sent.
    pub persona: Uuid,
    pub ledger: Vec<LedgerChange>,
}

crate::private_debug!(SharedMessage, SecretNotes);

/// What the players get of the messages. `messages` are the whole branch, the
/// oldest first, because a line of the Ledger can have been a secret long ago.
/// Those without a new id stay behind, and so do hidden ones and the AI's answers
/// to the host. `answers` are those of them that the host shares all the same.
///
/// When somebody enters the shared story, what comes back can change for older
/// messages too: send those that did again.
pub fn shared_messages(
    roleplay: &SavedRoleplay,
    messages: &[SavedMessage],
    answers: &[Uuid],
    ids: &Ids,
) -> Result<Vec<SharedMessage>, TogetherError> {
    ids.check()?;
    let settings = &roleplay.ledger;
    let has_ledger = settings.runs != LedgerRuns::Off;
    let mut open = match has_ledger {
        true => open_notes(messages, settings),
        false => Vec::new(),
    };
    let players = roleplay.personas.iter();
    let players = players.filter(|one| one.kind == PersonaKind::Player && has_ledger);
    let mut own: Vec<(Uuid, Vec<LedgerNotes>)> = players
        .map(|one| (one.id, own_notes(messages, settings, one.id)))
        .collect();
    let mut shared = Vec::new();
    let asides = open_asides(roleplay, messages);
    for (at, (message, is_open)) in messages.iter().zip(asides).enumerate() {
        let SavedMessage {
            id,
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
            events: _,
            // Only through the Ledger's own functions.
            ledger: _,
            mark: _,
            model: _,
            ended: _,
            opening: _,
            begins_stretch: _,
            picture,
        } = message;
        let stays = match (from, out_of_character) {
            (_, None) => false,
            // Never one that was not meant to be out of character.
            (Speaker::Outside, Some(_)) => !is_open && !answers.contains(id),
            (_, Some(_)) => !is_open,
        };
        // It reads every secret, so that would be a fault elsewhere.
        let is_fault = *from == Speaker::Outside && out_of_character.is_none();
        if ids.of(*id).is_none() || *hidden || stays || is_fault {
            continue;
        }
        let speaker = match from {
            Speaker::Persona(id) | Speaker::Character(id) => ids
                .of(*id)
                .map_or(TogetherSpeaker::Unmet, TogetherSpeaker::Somebody),
            Speaker::Narrator => TogetherSpeaker::Narrator,
            Speaker::Outside => TogetherSpeaker::Outside,
        };
        let by_player = matches!(from, Speaker::Persona(id) if is_player(roleplay, *id));
        let is_known = matches!(speaker, TogetherSpeaker::Somebody(_));
        let own_message = || TogetherMessage {
            from: speaker,
            name: match is_known {
                true => seen(name),
                false => Private::default(),
            },
            text: seen(text),
            out_of_character: out_of_character.map(|mark| match mark.reader {
                MessageReader::Everyone => TogetherReader::Everyone,
                MessageReader::Only(Audience::Narrator) => TogetherReader::Narrator,
                MessageReader::Only(_) => TogetherReader::Outside,
            }),
            // Its description may tell what the text does not.
            picture: picture.as_ref().and_then(|one| ids.of(one.picture)),
            by_ai: !matches!(from, Speaker::Persona(_)),
        };
        shared.push(SharedMessage {
            of: *id,
            message: (!by_player).then(own_message),
            notes: TogetherNotes {
                present: match present {
                    Present::Known(all) => {
                        Some(all.iter().filter_map(|one| ids.of(*one)).collect())
                    }
                    Present::Unknown => None,
                },
                stamp: stamp
                    .as_ref()
                    .filter(|_| roleplay.stamps == Stamps::Shown)
                    .map(|MessageStamp { stamp, by_hand: _ }| Stamp {
                        time: seen(&stamp.time),
                        place: seen(&stamp.place),
                    }),
                ledger: open
                    .get_mut(at)
                    .map(|open| ids.open_changes(std::mem::take(&mut open.changes)))
                    .unwrap_or_default(),
            },
            secrets: own
                .iter_mut()
                .filter_map(|(persona, notes)| {
                    let notes = std::mem::take(&mut notes.get_mut(at)?.changes);
                    // Whatever the Ledger has handed over, only this persona's.
                    let notes = notes.into_iter().filter(|one| one.whose == *persona);
                    let ledger: Vec<_> = notes.filter_map(|one| ids.change(one)).collect();
                    (!ledger.is_empty()).then_some(SecretNotes {
                        persona: *persona,
                        ledger,
                    })
                })
                .collect(),
        });
    }
    Ok(shared)
}

/// What leaves a player's browser of the persona they bring. `picture` is the new
/// id of the portrait.
pub fn persona_to_send(piece: &Piece, picture: Option<Uuid>) -> PlayerPersona {
    let Piece {
        id: _,
        kind: _,
        name,
        summary,
        picture: _,
        accent,
        tags: _,
        creator: _,
        age,
        sections,
        importance: _,
        usage: _,
        place: _,
        links: _,
        spoiler: _,
        voice: _,
        plan: _,
        drafted_from_private: _,
        kept: _,
    } = piece;
    let to_send = |section: &Section| {
        let Section {
            id: _,
            title,
            text,
            reader,
            locked: _,
            place: _,
        } = section;
        Some(PlayerSection {
            title: seen(title),
            text: seen(text),
            reader: match reader {
                Reader::Everyone => PublicReader::Everyone,
                Reader::Character => PublicReader::Character,
                Reader::Narrator => PublicReader::Narrator,
                Reader::Nobody => return None,
            },
        })
    };
    PlayerPersona {
        name: seen(name),
        summary: seen(summary),
        age: *age,
        picture,
        accent: *accent,
        sections: sections.iter().filter_map(to_send).collect(),
    }
}

/// Always the same for the same thing, so that a section keeps its id when the
/// record that it came in is replaced.
fn numbered(id: Uuid, number: usize) -> Uuid {
    let number = u128::try_from(number).unwrap_or_default() + 1;
    Uuid::from_u128(id.as_u128().wrapping_add(number))
}

/// Somebody else's person, whom no AI here writes for.
fn person(id: Uuid, name: &Private<String>) -> Piece {
    let kind = KindRef::BuiltIn(BuiltInKind::Person);
    let mut piece = super::new_piece(kind, &[], &mut || id);
    piece.name = name.clone();
    // The assistant tells by it that somebody else wrote this.
    piece.creator = SHARED_CREATOR.to_owned().into();
    piece.voice = None;
    piece.sections.clear();
    piece
}

fn section(piece: Uuid, at: usize, title: &Private<String>, text: &Private<String>) -> Section {
    Section {
        id: numbered(piece, at),
        title: title.clone(),
        text: text.clone(),
        reader: Reader::Everyone,
        locked: false,
        place: None,
    }
}

/// A player's persona as a piece for the host, or for the player's own screen.
/// `explicit` is the story's.
pub fn take_persona(
    given: &PlayerPersona,
    id: Uuid,
    explicit: bool,
) -> Result<Piece, StoryProblem> {
    given.check(explicit)?;
    let PlayerPersona {
        name,
        summary,
        age,
        picture,
        accent,
        sections,
    } = given;
    let mut piece = person(id, name);
    piece.summary = summary.clone();
    piece.age = *age;
    piece.picture = *picture;
    piece.accent = *accent;
    let all = sections.iter().enumerate();
    piece.sections = all
        .map(
            |(
                at,
                PlayerSection {
                    title,
                    text,
                    reader,
                },
            )| Section {
                reader: match reader {
                    PublicReader::Everyone => Reader::Everyone,
                    PublicReader::Character => Reader::Character,
                    PublicReader::Narrator => Reader::Narrator,
                },
                ..section(id, at, title, text)
            },
        )
        .collect();
    piece.check()?;
    Ok(piece)
}

/// Where a message goes in the records of whoever takes it in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Arrived {
    pub id: Uuid,
    pub after: Option<Uuid>,
    /// Milliseconds since 1970.
    #[ts(type = "number")]
    pub written: u64,
}

/// A player's message. Whoever sent it decides nothing but what `PlayerMessage`
/// holds. `persona` and `name` are what the host's records say about this player,
/// and `present` who is on stage there.
pub fn take_message(
    given: &PlayerMessage,
    persona: Uuid,
    name: &Private<String>,
    arrived: Arrived,
    present: Present,
) -> Result<SavedMessage, StoryProblem> {
    given.check()?;
    let PlayerMessage {
        text,
        out_of_character,
        picture,
    } = given;
    let mut message = saved(arrived, Speaker::Persona(persona), text, *picture);
    message.name = name.clone();
    message.present = present;
    message.out_of_character = out_of_character.map(aside);
    message.check()?;
    Ok(message)
}

fn aside(reader: TogetherReader) -> OutOfCharacter {
    OutOfCharacter {
        reader: match reader {
            TogetherReader::Everyone => MessageReader::Everyone,
            TogetherReader::Narrator => MessageReader::Only(Audience::Narrator),
            TogetherReader::Outside => MessageReader::Only(Audience::Outside),
        },
        // Only the host's own words can hold from then on.
        standing: false,
    }
}

fn saved(
    arrived: Arrived,
    from: Speaker,
    text: &Private<String>,
    picture: Option<Uuid>,
) -> SavedMessage {
    let Arrived { id, after, written } = arrived;
    SavedMessage {
        id,
        after,
        written,
        from,
        name: Private::default(),
        text: text.clone(),
        revision: 0,
        hidden: false,
        present: Present::Unknown,
        stamp: None,
        out_of_character: None,
        events: Vec::new(),
        ledger: LedgerNotes::default(),
        mark: None,
        model: None,
        ended: ReplyEnd::Complete,
        opening: None,
        begins_stretch: false,
        picture: picture.map(|picture| MessagePicture {
            picture,
            description: Private::default(),
        }),
    }
}

/// What a player's browser has opened of the story, beside the messages.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Views {
    /// For the record that the player's screen plays from.
    pub id: Uuid,
    pub story: TogetherStory,
    pub cast: Vec<TogetherCast>,
    /// The player's own persona, by its id in the shared story.
    pub playing: Uuid,
    /// All of it, as the player has sent it.
    pub persona: PlayerPersona,
    pub newest: Option<Uuid>,
}

/// What a player's screen plays from, and what they keep a copy of.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ViewedStory {
    /// It names no model and no AI service may read it.
    pub roleplay: SavedRoleplay,
    pub pieces: Vec<Piece>,
}

crate::private_debug!(Views, ViewedStory);

pub fn view_story(views: &Views) -> Result<ViewedStory, StoryProblem> {
    let Views {
        id,
        story,
        cast,
        playing,
        persona,
        newest,
    } = views;
    story.check()?;
    let own = take_persona(persona, *playing, story.explicit)?;
    let mut pieces = Vec::new();
    let mut personas = vec![RoleplayPersona {
        id: *playing,
        kind: PersonaKind::Persona,
    }];
    let mut members = Vec::new();
    for one in cast.iter().filter(|one| one.id != *playing) {
        one.check(story.explicit)?;
        let TogetherCast {
            id,
            person: is_person,
            name,
            summary,
            age,
            picture,
            accent,
            sections,
        } = one;
        let mut piece = person(*id, name);
        piece.voice = (!is_person).then(Voice::default);
        piece.summary = summary.clone();
        piece.age = *age;
        piece.picture = *picture;
        piece.accent = *accent;
        let all = sections.iter().enumerate();
        piece.sections = all
            .map(|(at, one)| section(*id, at, &one.title, &one.text))
            .collect();
        piece.check()?;
        pieces.push(piece);
        if *is_person {
            personas.push(RoleplayPersona {
                id: *id,
                kind: PersonaKind::Player,
            });
        }
        members.push(RoleplayMember {
            piece: *id,
            place: match story.stage.contains(id) {
                true => Presence::Stage,
                false => Presence::Away,
            },
            muted: *is_person,
            group: None,
            voice: VoiceSettings::default(),
        });
    }
    pieces.push(own);
    let TogetherStory {
        name,
        summary,
        picture,
        explicit: _,
        sections,
        so_far,
        narrator,
        order,
        stamps,
        ledger,
        starts,
        stage: _,
    } = story;
    let mut all: Vec<Section> = sections
        .iter()
        .enumerate()
        .map(|(at, one)| section(*id, at, &one.title, &one.text))
        .collect();
    if !so_far.expose().trim().is_empty() {
        let title = SO_FAR.to_owned().into();
        all.push(section(*id, all.len(), &title, so_far));
    }
    let roleplay = SavedRoleplay {
        id: *id,
        name: name.clone(),
        summary: summary.clone(),
        picture: *picture,
        scene: None,
        sections: all,
        openings: Vec::new(),
        cast: members,
        groups: Vec::new(),
        books: Vec::new(),
        adjusted: Vec::new(),
        personas,
        playing: *playing,
        narrator: Narrator {
            style: match narrator {
                true => NarratorStyle::BesideCast {
                    speaks: NarratorTurn::WhenNeeded,
                },
                false => NarratorStyle::None,
            },
            instructions: Private::default(),
        },
        narrator_voice: VoiceSettings::default(),
        outside_voice: VoiceSettings::default(),
        voice: VoiceSettings::default(),
        background_model: None,
        readers: Vec::new(),
        turns: Turns {
            order: *order,
            ..Turns::default()
        },
        talk: Talk::default(),
        director: SceneDirector::default(),
        nudges: Vec::new(),
        ledger: LedgerSettings {
            // Nothing here asks an AI by itself.
            runs: match ledger {
                true => LedgerRuns::OnRequest,
                false => LedgerRuns::Off,
            },
            starts: starts.clone(),
            ..LedgerSettings::default()
        },
        memory: MemoryUse::default(),
        stamps: match stamps {
            true => Stamps::Shown,
            false => Stamps::Off,
        },
        instructions: Private::default(),
        closing: Private::default(),
        note: None,
        // Only has to be the same each time.
        seed: id.as_fields().0,
        newest: *newest,
        map: MapSettings::default(),
        drafted_from_private: false,
    };
    roleplay.check()?;
    Ok(ViewedStory { roleplay, pieces })
}

/// The title of the section with what happened before the story was opened.
const SO_FAR: &str = "What happened so far";

/// A message of the host's for a player's screen. Its notes come with
/// [`with_notes`]. `None` for a speaker whom nobody has met: they get the id of the
/// message as theirs.
pub fn view_message(
    message: &TogetherMessage,
    arrived: Arrived,
) -> Result<SavedMessage, StoryProblem> {
    message.check()?;
    let TogetherMessage {
        from,
        name,
        text,
        out_of_character,
        picture,
        by_ai,
    } = message;
    let from = match (from, by_ai) {
        (TogetherSpeaker::Somebody(id), false) => Speaker::Persona(*id),
        (TogetherSpeaker::Somebody(id), true) => Speaker::Character(*id),
        (TogetherSpeaker::Unmet, _) => Speaker::Character(arrived.id),
        (TogetherSpeaker::Narrator, _) => Speaker::Narrator,
        (TogetherSpeaker::Outside, _) => Speaker::Outside,
    };
    let mut seen = saved(arrived, from, text, *picture);
    seen.name = name.clone();
    seen.out_of_character = out_of_character.map(aside);
    // Until the notes have come, for nobody.
    seen.present = Present::Known(Vec::new());
    seen.check()?;
    Ok(seen)
}

/// What the host's browser has worked out about a message, put into it. `secret`
/// are the player's own lines.
pub fn with_notes(
    message: &SavedMessage,
    notes: &TogetherNotes,
    secret: &[LedgerChange],
) -> Result<SavedMessage, StoryProblem> {
    notes.check()?;
    let TogetherNotes {
        present,
        stamp,
        ledger,
    } = notes;
    let mut message = message.clone();
    message.present = match present {
        Some(ids) => Present::Known(ids.clone()),
        None => Present::Unknown,
    };
    message.stamp = stamp.clone().map(|stamp| MessageStamp {
        stamp,
        by_hand: false,
    });
    message.ledger = LedgerNotes {
        // As if an AI had read it, so that nothing asks for that again.
        read: Some(message.revision),
        changes: ledger.iter().chain(secret).cloned().collect(),
    };
    message.check()?;
    Ok(message)
}

#[cfg(test)]
mod tests;
