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

use super::apart::heard_by;
use super::scene::is_player;
use super::share::SHARED_CREATOR;
use crate::Macros;
use crate::ledger::{open_notes, open_starts, own_notes};
use crate::stamp::is_valid;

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

/// What the host keeps back of a story that others are in.
#[derive(Clone, Default, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Behind {
    /// The last message from before the story was opened, also when the past goes
    /// along. None only if there was no message yet. What was said out of character
    /// up to there stays in any case.
    pub after: Option<Uuid>,
    /// The messages from before go along too. Those with a new id are sent.
    pub past: bool,
    /// Those of the cast whom the host has marked as not shown yet, by the host's
    /// ids. It wins over the stage and over who was there for a message.
    pub unseen: Vec<Uuid>,
}

crate::private_debug!(Behind);

impl Behind {
    /// How many messages are from before the story was opened.
    fn before(&self, messages: &[SavedMessage]) -> usize {
        self.after.map_or(0, |after| {
            let at = messages.iter().position(|one| one.id == after);
            // Without that message nobody knows where to begin, so all stay behind.
            at.map_or(messages.len(), |at| at + 1)
        })
    }

    /// How many messages the players get nothing of.
    fn kept(&self, messages: &[SavedMessage]) -> usize {
        match self.past {
            true => 0,
            false => self.before(messages),
        }
    }

    fn hides(&self, id: Uuid) -> bool {
        self.unseen.contains(&id)
    }

    /// Without those who are not shown yet.
    fn seen(&self, ids: &Ids) -> Ids {
        let seen = ids.0.iter().filter(|(id, _)| !self.hides(**id));
        Ids(seen.map(|(id, new)| (*id, *new)).collect())
    }
}

/// Whether one of the people was there. False if nobody knows.
fn persona_was_there(roleplay: &SavedRoleplay, message: &SavedMessage) -> bool {
    let is_persona = |id: &Uuid| roleplay.personas.iter().any(|one| one.id == *id);
    let known = matches!(&message.present, Present::Known(ids) if ids.iter().any(is_persona));
    known || matches!(message.from, Speaker::Persona(_))
}

/// Those whom a persona has met, by the host's ids: who is on stage now, and who
/// was there for a message of the story together with a persona. `messages` are the
/// whole branch. Whoever is not shown yet is among them only after speaking in
/// front of a persona, and that ends the host's mark. Somebody who was met stays
/// known, so keep what was found before.
pub fn met_in(roleplay: &SavedRoleplay, messages: &[SavedMessage], behind: &Behind) -> Vec<Uuid> {
    let mut met: Vec<Uuid> = Vec::new();
    let mut add = |id: Uuid| {
        if !met.contains(&id) {
            met.push(id);
        }
    };
    let apart = roleplay.elsewhere.iter().flat_map(|group| &group.people);
    let stage = roleplay.cast.iter();
    let stage = stage.filter(|member| member.place == Presence::Stage);
    stage
        .map(|member| member.piece)
        .chain(apart.copied())
        .filter(|id| !behind.hides(*id))
        .for_each(&mut add);
    for message in &messages[behind.kept(messages)..] {
        let is_story = !message.hidden && message.out_of_character.is_none();
        if !is_story || !persona_was_there(roleplay, message) {
            continue;
        }
        if let Speaker::Character(id) = message.from {
            add(id);
        }
        if let Present::Known(ids) = &message.present {
            let ids = ids.iter().copied();
            ids.filter(|id| !behind.hides(*id)).for_each(&mut add);
        }
    }
    let own = |id: &Uuid| {
        let mut personas = roleplay.personas.iter();
        personas.any(|one| one.id == *id && one.kind != PersonaKind::Player)
    };
    // The user's own need no meeting, unless they are on stage beside the one played.
    met.retain(|id| !own(id) || roleplay.cast.iter().any(|one| one.piece == *id));
    met
}

/// Which messages out of character everybody sees, in the order of the messages:
/// what people write to everyone or to the narrator, and what the AI answers to
/// a player. An answer to the host may hold any secret, and so may what the host
/// tells any other AI alone.
fn open_asides(roleplay: &SavedRoleplay, messages: &[SavedMessage]) -> Vec<bool> {
    let mut answers_a_player = false;
    let is_open = |message: &SavedMessage| {
        let reader = message.out_of_character.map(|mark| mark.reader);
        if let Speaker::Persona(id) = message.from {
            // Of a hidden or deleted question too, or its answer would count as
            // one to whoever asked before.
            answers_a_player = is_player(roleplay, id) && reader.is_some();
        }
        // One answer for each question.
        let answers = message.from == Speaker::Outside && std::mem::take(&mut answers_a_player);
        let Some(reader) = reader.filter(|_| !message.hidden) else {
            return false;
        };
        let to_all = reader == MessageReader::Everyone;
        match message.from {
            Speaker::Persona(id) if is_player(roleplay, id) => true,
            Speaker::Persona(_) => to_all || reader == MessageReader::Only(Audience::Narrator),
            Speaker::Outside => answers,
            Speaker::Character(_) | Speaker::Narrator => to_all,
        }
    };
    messages.iter().map(is_open).collect()
}

/// What everybody in the story has read, and the newest message, which is the
/// question of the player `asker`. A message from before a player came is not
/// among them.
pub(super) fn open_messages<'a>(
    roleplay: &SavedRoleplay,
    messages: &'a [SavedMessage],
    asker: Uuid,
) -> Vec<&'a SavedMessage> {
    let players = roleplay.cast.iter().map(|member| member.piece);
    let players = players.filter(|id| is_player(roleplay, *id));
    // Also once they have left, or nobody would have to have been there.
    let players: Vec<Uuid> = players.chain([asker]).collect();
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

/// Fills in `{{user}}` and the like before a text leaves for other people. They would
/// see it as it stands, also a note in `{{// }}` that is for nobody. What is left to
/// chance comes out the same each time, or the text would change on their screens.
pub(crate) fn filled(macros: &Macros, text: &Private<String>, most: u32) -> Private<String> {
    let whole = macros.expand(seen(text).expose());
    // With names in it, it can have become longer than a text may be.
    match whole.char_indices().nth(most as usize) {
        Some((end, _)) => whole[..end].to_owned().into(),
        None => whole.into(),
    }
}

/// What stands for `{{user}}` where nobody has a name.
const NOBODY: &str = "someone";

/// As the AI reads the texts of the story: `{{user}}` is whom the host plays, but in
/// the text of a persona it is that one.
fn macros_for(roleplay: &SavedRoleplay, names: &Names, user: Uuid, char: String) -> Macros {
    let user = names.get(&user).map(seen);
    Macros {
        char,
        user: user.map_or_else(|| NOBODY.to_owned(), |name| name.expose().clone()),
        turn_seed: roleplay.seed,
        chat_seed: roleplay.seed,
    }
}

/// What stands for `{{char}}` in a text that is about no single character: the only one
/// that the others have met, or all of them.
fn characters(roleplay: &SavedRoleplay, ids: &Ids, names: &Names) -> String {
    let is_person = |id: &Uuid| roleplay.personas.iter().any(|one| one.id == *id);
    let cast = roleplay.cast.iter().map(|one| one.piece);
    let mut met = cast.filter(|id| ids.of(*id).is_some() && !is_person(id));
    let only = match (met.next(), met.next()) {
        (Some(only), None) => names.get(&only),
        _ => None,
    };
    only.map_or_else(
        || "the characters".to_owned(),
        |name| seen(name).expose().clone(),
    )
}

/// Names by the host's ids, of the cast and the personas.
type Names = HashMap<Uuid, Private<String>>;

pub(crate) fn open_sections(sections: &[Section], macros: &Macros) -> Vec<TogetherSection> {
    let open = |section: &Section| {
        let Section {
            id: _,
            title,
            text,
            reader,
            locked: _,
            place: _,
            // No AI of theirs writes for anybody.
            shows: _,
            traits,
        } = section;
        let text = with_traits(text.expose(), traits).into_owned().into();
        let text = filled(macros, &text, STORY_LIMITS.text);
        let is_open = *reader == Reader::Everyone && !text.expose().trim().is_empty();
        is_open.then(|| TogetherSection {
            title: filled(macros, title, STORY_LIMITS.title),
            text,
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
}

crate::private_debug!(Opened);

/// The story without its cast. `messages` are the whole branch, the oldest first, and
/// `names` those of the cast and the personas by the host's ids.
pub fn shared_story(
    roleplay: &SavedRoleplay,
    messages: &[SavedMessage],
    opened: &Opened,
    behind: &Behind,
    ids: &Ids,
    names: &HashMap<Uuid, Private<String>>,
) -> Result<TogetherStory, TogetherError> {
    ids.check()?;
    let ids = &behind.seen(ids);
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
        lore_fits: _,
        think_first: _,
        adjusted: _,
        personas: _,
        playing,
        elsewhere,
        may_split,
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
        wishes: _,
        ledger,
        memory: _,
        tidying: _,
        stamps,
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
        instructions: _,
        closing: _,
        note: _,
        seed: _,
        newest: _,
        // The shared story gets maps of its own.
        map: _,
        drafted_from_private: _,
        drafted_from_outside: _,
    } = roleplay;
    let before = behind.kept(messages);
    let has_ledger = ledger.runs != LedgerRuns::Off;
    let starts = match has_ledger {
        true => open_starts(&messages[..before], ledger),
        false => Vec::new(),
    };
    let is_apart = |id: Uuid| elsewhere.iter().any(|group| group.people.contains(&id));
    let on_stage = cast
        .iter()
        .filter(|one| one.place == Presence::Stage && !is_apart(one.piece));
    let mut stage: Vec<Uuid> = Vec::new();
    for id in on_stage.map(|one| one.piece).chain([*playing]) {
        let id = ids.of(id).filter(|id| !stage.contains(id));
        stage.extend(id);
    }
    let is_person = |id: &&Uuid| roleplay.personas.iter().any(|one| one.id == **id);
    let char = characters(roleplay, ids, names);
    let macros = macros_for(roleplay, names, *playing, char);
    let elsewhere = elsewhere.iter().filter_map(|group| {
        let met: Vec<&Uuid> = group
            .people
            .iter()
            .filter(|id| ids.of(**id).is_some())
            .collect();
        let has_person = met.iter().any(is_person);
        has_person.then(|| met.into_iter().filter_map(|id| ids.of(*id)).collect())
    });
    Ok(TogetherStory {
        name: seen(name),
        summary: filled(&macros, summary, STORY_LIMITS.summary),
        picture: picture.and_then(|id| ids.of(id)),
        explicit: opened.explicit,
        sections: open_sections(sections, &macros),
        so_far: filled(&macros, &opened.so_far, STORY_LIMITS.text),
        narrator: narrator.style != NarratorStyle::None,
        order: turns.order,
        stamps: *stamps == Stamps::Shown,
        ledger: has_ledger,
        starts: ids.open_changes(starts),
        stage,
        elsewhere: elsewhere.collect(),
        may_split: *may_split,
    })
}

/// One of the cast, or a persona. Only for somebody who was met, see [`met_in`],
/// or whom the host shows. `names` as for [`shared_story`].
pub fn cast_of(
    piece: &Piece,
    roleplay: &SavedRoleplay,
    ids: &Ids,
    names: &HashMap<Uuid, Private<String>>,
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
        // Only for the user's own AI. No screen of another player shows them.
        nicknames: _,
        sections,
        importance: _,
        usage: _,
        place: _,
        links: _,
        // Told to no other player yet.
        ties: _,
        spoiler: _,
        voice: _,
        plan: _,
        drafted_from_private: _,
        drafted_from_outside: _,
        for_story: _,
        shipped: _,
        left_empty: _,
        // When it was made is for its owner alone.
        made: _,
        // Not even that there are any.
        limits: _,
        wishes: _,
        kept: _,
    } = piece;
    let person = roleplay.personas.iter().any(|one| one.id == *id);
    let (user, char) = match person {
        true => (*id, characters(roleplay, ids, names)),
        false => (roleplay.playing, seen(name).expose().clone()),
    };
    let macros = macros_for(roleplay, names, user, char);
    Ok(TogetherCast {
        id: ids.of(*id).ok_or(TogetherError::NoId)?,
        person,
        name: seen(name),
        summary: filled(&macros, summary, STORY_LIMITS.summary),
        age: *age,
        picture: picture.and_then(|id| ids.of(id)),
        accent: *accent,
        sections: open_sections(sections, &macros),
    })
}

/// The time and the place that somebody has heard last, each with the position of the
/// message that said it.
#[derive(Clone, Copy, Default)]
struct Heard<'a> {
    time: Option<(usize, &'a str)>,
    place: Option<(usize, &'a str)>,
}

impl<'a> Heard<'a> {
    fn at(position: usize, message: &'a SavedMessage) -> Self {
        let stamp = message.stamp.as_ref().map(|one| &one.stamp);
        let stamp = stamp.filter(|stamp| is_valid(stamp));
        let said = |text: Option<&'a Private<String>>| {
            let text = text?.expose().as_str();
            (!text.is_empty()).then_some((position, text))
        };
        Self {
            time: said(stamp.map(|one| &one.time)),
            place: said(stamp.map(|one| &one.place)),
        }
    }

    /// What was said last of each.
    fn newest(self, other: Self) -> Self {
        Self {
            time: self.time.max(other.time),
            place: self.place.max(other.place),
        }
    }

    /// What only the other one can say.
    fn or(self, other: Self) -> Self {
        Self {
            time: self.time.or(other.time),
            place: self.place.or(other.place),
        }
    }

    fn words(self) -> [&'a str; 2] {
        [self.time, self.place].map(|one| one.map_or("", |(_, text)| text))
    }
}

/// The whole time and place of each message in which somebody would miss some of it.
/// Whoever hears a message knows when and where it is, also if that was said before they
/// came, and learns nothing else of before. It is what holds for those who are there:
/// what their personas heard last, or else what the characters did. `messages` are the
/// whole branch, the oldest first.
pub fn stamps_to_hear(roleplay: &SavedRoleplay, messages: &[SavedMessage]) -> HashMap<Uuid, Stamp> {
    let mut whole = HashMap::new();
    if roleplay.stamps != Stamps::Shown {
        return whole;
    }
    let mut heard: HashMap<Uuid, Heard> = HashMap::new();
    // An old chat that was brought in does not say who was there.
    let mut by_all = Heard::default();
    let is_story = |one: &SavedMessage| {
        let is_aside = one.out_of_character.is_some() || one.from == Speaker::Outside;
        !one.hidden && !is_aside && !one.text.expose().trim().is_empty()
    };
    for (at, message) in messages.iter().enumerate().filter(|(_, one)| is_story(one)) {
        let said = Heard::at(at, message);
        let Present::Known(there) = &message.present else {
            by_all = by_all.newest(said);
            continue;
        };
        let personas = heard_by(roleplay, message);
        let of = |ids: &[Uuid]| {
            let known = ids.iter().filter_map(|id| heard.get(id).copied());
            known.fold(Heard::default(), Heard::newest)
        };
        let before = of(&personas).newest(by_all).or(of(there));
        let now = said.or(before);
        let lacks = |id: &Uuid| {
            let known = heard.get(id).copied().unwrap_or_default();
            said.or(known).words() != now.words()
        };
        if personas.iter().any(lacks) {
            let [time, place] = now.words().map(|text| text.to_owned().into());
            whole.insert(message.id, Stamp { time, place });
        }
        for id in there.iter().chain(&personas) {
            heard.insert(*id, now);
        }
    }
    whole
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
/// Those without a new id stay behind, and so do hidden ones, the AI's answers to
/// the host, and a scene without any persona if somebody in it has not been met.
/// `by_hand` are those that the host shares all the same.
///
/// Whoever speaks in front of a persona needs a new id first, see [`met_in`].
///
/// Send each message once. If the host edits it, make it again with the ids and
/// the `behind` of when it left, or it would tell who was there unseen.
pub fn shared_messages(
    roleplay: &SavedRoleplay,
    messages: &[SavedMessage],
    behind: &Behind,
    by_hand: &[Uuid],
    ids: &Ids,
) -> Result<Vec<SharedMessage>, TogetherError> {
    ids.check()?;
    let seen_ids = &behind.seen(ids);
    let kept = behind.kept(messages);
    let before = behind.before(messages);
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
            revision,
            hidden,
            present,
            stamp,
            out_of_character,
            events: _,
            hints: _,
            first_move: _,
            // Only through the Ledger's own functions.
            ledger: _,
            mark: _,
            model,
            ended: _,
            opening: _,
            begins_stretch: _,
            picture,
        } = message;
        let is_shared = by_hand.contains(id);
        let has_unmet = || {
            let met = |id: &Uuid| seen_ids.of(*id).is_some();
            let speaker_met = !matches!(from, Speaker::Character(id) if !met(id));
            let all_met = !matches!(present, Present::Known(all) if !all.iter().all(met));
            !speaker_met || !all_met
        };
        let stays = match (from, out_of_character) {
            // The others would learn that there is such a scene.
            (_, None) => !persona_was_there(roleplay, message) && has_unmet() && !is_shared,
            (_, Some(_)) if at < before => true,
            // The AI that writes somebody unmet would tell of them.
            (Speaker::Character(one), Some(_)) => !is_open || seen_ids.of(*one).is_none(),
            // Never one that was not meant to be out of character.
            (Speaker::Outside, Some(_)) => !is_open && !is_shared,
            (_, Some(_)) => !is_open,
        };
        // It reads every secret, so that would be a fault elsewhere.
        let is_fault = *from == Speaker::Outside && out_of_character.is_none();
        let is_past = at < kept;
        if ids.of(*id).is_none() || *hidden || stays || is_fault || is_past {
            continue;
        }
        let speaker = match from {
            Speaker::Persona(id) => {
                TogetherSpeaker::Persona(ids.of(*id).ok_or(TogetherError::NoId)?)
            }
            Speaker::Character(id) => {
                TogetherSpeaker::Character(ids.of(*id).ok_or(TogetherError::NoId)?)
            }
            Speaker::Narrator => TogetherSpeaker::Narrator,
            Speaker::Outside => TogetherSpeaker::Outside,
        };
        let by_player = matches!(from, Speaker::Persona(id) if is_player(roleplay, *id));
        let is_known = matches!(from, Speaker::Persona(_) | Speaker::Character(_));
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
                MessageReader::Only(Audience::Outside | Audience::Character(_)) => {
                    TogetherReader::Outside
                }
            }),
            // Its description may tell what the text does not.
            picture: picture.as_ref().and_then(|one| ids.of(one.picture)),
            written_by: match (model, revision) {
                (None, _) => TogetherAuthor::Person,
                (Some(_), 0) => TogetherAuthor::Ai,
                (Some(_), _) => TogetherAuthor::AiChanged,
            },
        };
        shared.push(SharedMessage {
            of: *id,
            message: (!by_player).then(own_message),
            notes: TogetherNotes {
                present: match present {
                    Present::Known(all) => {
                        // Whoever speaks is seen by it.
                        let there = |one: &Uuid| match *from {
                            Speaker::Character(id) if id == *one => ids.of(id),
                            _ => seen_ids.of(*one),
                        };
                        Some(all.iter().filter_map(there).collect())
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
                    .map(|open| seen_ids.open_changes(std::mem::take(&mut open.changes)))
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
        // Only for the user's own AI. No screen of another player shows them.
        nicknames: _,
        sections,
        importance: _,
        usage: _,
        place: _,
        links: _,
        // Told to no other player yet.
        ties: _,
        spoiler: _,
        voice: _,
        plan: _,
        drafted_from_private: _,
        drafted_from_outside: _,
        for_story: _,
        shipped: _,
        left_empty: _,
        // When it was made is for its owner alone.
        made: _,
        // Not even that there are any.
        limits: _,
        wishes: _,
        kept: _,
    } = piece;
    let own = seen(name).expose().clone();
    let macros = Macros {
        // For the host's side, where it is known who reads it.
        char: "{{char}}".to_owned(),
        user: own,
        turn_seed: 0,
        chat_seed: 0,
    };
    let to_send = |section: &Section| {
        let Section {
            id: _,
            title,
            text,
            reader,
            locked: _,
            place: _,
            // No AI of theirs writes for anybody.
            shows: _,
            traits,
        } = section;
        let text = with_traits(text.expose(), traits).into_owned().into();
        Some(PlayerSection {
            title: filled(&macros, title, STORY_LIMITS.title),
            text: filled(&macros, &text, STORY_LIMITS.text),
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
        summary: filled(&macros, summary, STORY_LIMITS.summary),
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

pub(crate) fn section(
    piece: Uuid,
    at: usize,
    title: &Private<String>,
    text: &Private<String>,
) -> Section {
    Section {
        id: numbered(piece, at),
        title: title.clone(),
        text: text.clone(),
        reader: Reader::Everyone,
        locked: false,
        place: None,
        shows: None,
        traits: Vec::new(),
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
        // For [`take_going`].
        going: _,
    } = given;
    let mut message = saved(arrived, Speaker::Persona(persona), text, *picture);
    message.name = name.clone();
    message.present = present;
    message.out_of_character = out_of_character.map(aside);
    message.check()?;
    Ok(message)
}

/// Who goes where, by the host's ids.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Went {
    #[ts(as = "String")]
    pub place: Private<String>,
    /// The player's persona and those who come along, all of one group. For
    /// [`super::split`], and for `present` of the message.
    pub people: Vec<Uuid>,
}

crate::private_debug!(Went);

/// What the "Go there" of a player's message does. `persona` is what the host's
/// records say about this player, and `known` holds the places that this persona may
/// know, by their ids on the player's map.
///
/// None if anything of it does not fit. Then the message stays where the group was,
/// and nothing says why. Any typed name works, also that of a place that the persona
/// does not know, because a refusal would tell that it is there.
pub fn take_going(
    going: &Going,
    persona: Uuid,
    roleplay: &SavedRoleplay,
    known: &HashMap<Uuid, Private<String>>,
    ids: &Ids,
) -> Option<Went> {
    let place = match &going.to {
        // An imported name can go over two lines, which a stamp cannot.
        Destination::Place(id) => match known.get(id)?.expose() {
            name if name.contains(['\n', '\r']) => {
                name.split_whitespace().collect::<Vec<_>>().join(" ").into()
            }
            name => name.clone().into(),
        },
        // It comes to stand in the time and place that every AI reads.
        Destination::Named(name) => match crate::players::plain_name(name.expose()) {
            name if seen(&name.clone().into()).expose().trim().is_empty() => return None,
            name => name.into(),
        },
    };
    let group = super::apart::group_of(roleplay, persona)?;
    let people = if roleplay.may_split {
        let with = |new: &Uuid| {
            let mut group = group.iter();
            group.find(|id| ids.of(**id) == Some(*new)).copied()
        };
        let with: Option<Vec<Uuid>> = going.with.iter().map(with).collect();
        let with = with?.into_iter().filter(|id| *id != persona);
        std::iter::once(persona).chain(with).collect()
    } else {
        group
    };
    Some(Went { place, people })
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
        hints: Vec::new(),
        first_move: false,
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
    // The player's own group goes on stage.
    let mut groups: Vec<&Vec<Uuid>> = std::iter::once(&story.stage)
        .chain(&story.elsewhere)
        .collect();
    let own_group = groups.iter().position(|group| group.contains(playing));
    let stage = groups.remove(own_group.unwrap_or_default());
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
            place: match stage.contains(id) {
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
        elsewhere: _,
        may_split,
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
        lore_fits: true,
        think_first: false,
        level: None,
        taste: None,
        short_lines: None,
        skip_dull: None,
        traits: None,
        moods: None,
        clothes_left: Vec::new(),
        close: StoryClose::default(),
        colours: None,
        adjusted: Vec::new(),
        personas,
        playing: *playing,
        elsewhere: groups
            .into_iter()
            .enumerate()
            .filter(|(_, people)| !people.is_empty())
            .map(|(at, people)| Elsewhere {
                // Behind the numbers of the sections.
                id: numbered(*id, STORY_LIMITS.sections as usize + 1 + at),
                people: people.clone(),
            })
            .collect(),
        may_split: *may_split,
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
        // Nothing of it is given where several people play.
        wishes: WishUse {
            on: false,
            dropped: Vec::new(),
        },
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
        tidying: Tidying::default(),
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
        drafted_from_outside: false,
    };
    roleplay.check()?;
    Ok(ViewedStory { roleplay, pieces })
}

/// The title of the section with what happened before the story was opened.
const SO_FAR: &str = "What happened so far";

/// A message of the host's for a player's screen. Its notes come with
/// [`with_notes`]. A persona as the speaker must be the host's own, which is for
/// the caller to see to.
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
        // For the screen, and for a report.
        written_by: _,
    } = message;
    let from = match from {
        TogetherSpeaker::Persona(id) => Speaker::Persona(*id),
        TogetherSpeaker::Character(id) => Speaker::Character(*id),
        TogetherSpeaker::Narrator => Speaker::Narrator,
        TogetherSpeaker::Outside => Speaker::Outside,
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
