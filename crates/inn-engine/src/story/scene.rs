//! Turns a stored roleplay and its pieces into what one voice may be told.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use inn_protocol::{
    Book, BuiltInKind, CloseMenus, EventState, EventStep, Importance, KindRef, LedgerRuns,
    LibraryLevel, NarratorStyle, NarratorTurn, PersonaKind, Piece, Private, PromptPlace, Reader,
    RoleplayMember, SavedMessage, SavedRoleplay, Section, Shows, Tie, Triggers, Usage,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::about::{About, Open, about};
use super::apart::{as_seen, on_stage};
use super::close::{close_here, is_ended_by_word, stop_word};
use super::kinds::is_the_apps;
use super::near::{Now, OLDER, that_fit};
use super::own::{ShortHere, has_no_secret};
use super::shorter::in_short;
use super::ties::{LIVES_HERE, home_of, leads_to_whoever_plays};
use super::together::open_messages;
use super::wishes::limits_in;
use super::{
    Audience, book_owner, event_states, may_read, owner_of, readable_sections, readable_summary,
};
use crate::macros::without_notes;
use crate::map::{DrawnWay, WayEnd};
use crate::memory::recall::NEWEST;
use crate::memory::text::words;
use crate::nickname::has_one_of;
use crate::players::{plain_piece, told_apart, without_macros};
use crate::roleplay::listed;
use crate::talk::is_told_no;
use crate::text::{estimate_tokens, find_word};
use crate::tuning::voices;
use crate::turns::{name_words, named_in};
use crate::{
    Card, DepthNote, Line, LorePiece, Macros, Member, ModelRef, ModelSettings, ModelSource,
    NoteRole, Persona, PlacedText, Presence, Roleplay, Speaker, Spot, private_debug,
};

/// It comes in for a voice that may read it, like what is found without an AI, and
/// that has heard everything the choice was made from. For anybody else the choice
/// itself could tell of what they missed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct ChosenLore {
    /// The best first.
    pub pieces: Vec<Uuid>,
    /// All the messages that the question went with.
    pub from: Vec<Uuid>,
}

/// A stored roleplay with everything it names. Pieces and books that are gone are
/// left out.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Story {
    pub roleplay: SavedRoleplay,
    /// The messages of the current branch, the oldest first, hidden ones too.
    pub branch: Vec<SavedMessage>,
    /// The cast, and all of the user's personas in the story, whichever kind of record
    /// they are. What a missing one does not want is not told to the AI.
    pub characters: Vec<Piece>,
    /// The lorebooks of the roleplay and those of the characters.
    #[serde(default)]
    pub books: Vec<StoryBook>,
    /// Lore that the scene director chose, from [`crate::read_which_lore`].
    #[serde(default)]
    #[ts(optional = nullable)]
    pub chosen: Option<ChosenLore>,
    /// Shorter texts for some sections, from [`super::pieces_here`]. An AI is sent them
    /// in place of the long ones.
    #[serde(default)]
    #[ts(as = "Option<Vec<ShortHere>>", optional)]
    pub short: Vec<ShortHere>,
    /// Only with other people in the story: whom they have met, without those who
    /// are not shown yet. When one of them asks the AI beside the story something,
    /// it is told of nobody else.
    #[serde(default)]
    #[ts(as = "Option<Vec<Uuid>>", optional)]
    pub met: Vec<Uuid>,
    /// From [`crate::story::as_group`]: whose name `{{user}}` stands for in the texts of
    /// the story while only other people play in this group.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub user: Option<Uuid>,
    /// Whom the user has described anew since most of the messages were written. Those go
    /// on telling the AI how they were before.
    #[serde(default)]
    #[ts(as = "Option<Vec<Uuid>>", optional)]
    pub changed: Vec<Uuid>,
    /// The ways on the story's maps, from [`crate::map::drawn_ways`]. Each voice is told
    /// only of those places that it may know.
    #[serde(default)]
    #[ts(as = "Option<Vec<DrawnWay>>", optional)]
    pub ways: Vec<DrawnWay>,
    /// What ties lead to and is not in the story, if its name may be told: it was looked
    /// for and is no surprise, or was deleted. A tie to anything else that is missing here
    /// is told to nobody.
    #[serde(default)]
    #[ts(as = "Option<Vec<Uuid>>", optional)]
    pub beyond: Vec<Uuid>,
    /// What the user wants in all their stories of a level. Only one of them is ever sent,
    /// and none where other people play.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub levels: Option<LevelNotes>,
    /// The user's menus for close moments, empty ones where nothing was ever set. None where
    /// other people play, and if they could not be read: then nothing of it counts.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub close: Option<CloseMenus>,
    /// New for every turn and every regeneration.
    pub turn_seed: u32,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct StoryBook {
    pub book: Book,
    pub pieces: Vec<Piece>,
}

/// The user's own words for each level, for all their stories.
#[derive(Clone, PartialEq, Eq, Default, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct LevelNotes {
    pub sfw: String,
    pub nsfw: String,
    pub edge: String,
}

private_debug!(Story, StoryBook, KeptBack, LevelNotes);

/// What happens in a story whose user never touched the switches. The page shows the
/// same. Short lines have more speech in them, but
/// readers did not like them better, and with moods they liked the talk less.
const SHORT_LINES: bool = false;
const TRAITS: bool = true;
const MOODS: bool = false;
const SKIP_DULL: bool = true;
/// So long is what happens in an event at most to be said in the closing words. Whoever
/// writes more has said what the narrator needs.
const LONGEST_LINE: usize = 200;

/// The one text for the level that counts. With somebody under 18 that is SFW, whatever
/// was chosen, so what the user wrote for the others stays out.
fn level_note(story: &Story, minors: bool) -> Option<String> {
    let notes = story.levels.as_ref()?;
    let level = match minors {
        true => LibraryLevel::Sfw,
        false => story.roleplay.level?,
    };
    let note = match level {
        LibraryLevel::Sfw => &notes.sfw,
        LibraryLevel::Nsfw => &notes.nsfw,
        LibraryLevel::Edge => &notes.edge,
    };
    (!note.trim().is_empty()).then(|| note.clone())
}

/// What the engine needs for a turn in which a model writes as `voice`. Of pieces
/// and the scene it holds only what this voice may read, and no prompt can be
/// built from it for another. The branch still holds messages that they did not
/// hear: [`crate::build_prompt`] leaves those out, and any other request must
/// choose with [`Roleplay::messages_for`]. For
/// [`crate::next_turn`], make the narrator's, which has all of the cast.
///
/// Set `memories`, `ledger`, `passages`, `chosen`, `more_to_come` and `left` on
/// the result. A spoiler off stage is not in it for a character who has not heard
/// of them.
/// None if whom the user plays is missing.
pub fn scene_for(story: &Story, voice: Audience) -> Option<Roleplay> {
    let scene = scene_with(story, voice, &HashMap::new())?;
    // How it stands with a secret depends on what was said, which only the scene can tell.
    let secrets = secrets_begun(story, &scene);
    if secrets.is_empty() {
        return Some(scene);
    }
    scene_with(story, voice, &secrets)
}

/// The message that told each secret whose event has begun, or none while it waits to be
/// told. See [`told_so_far`].
pub fn secrets_told(story: &Story) -> HashMap<Uuid, Option<Uuid>> {
    let Some(scene) = scene_with(story, Audience::Narrator, &HashMap::new()) else {
        return HashMap::new();
    };
    let begun = secrets_begun(story, &scene).into_iter();
    begun
        .map(|(event, stands)| match stands {
            Begun::ToldWith(message) => (event, Some(message)),
            Begun::Next | Begun::Later => (event, None),
        })
        .collect()
}

/// The events that run and wait to be told. None where nobody narrates by themselves.
pub(super) fn untold(story: &Story) -> Vec<Uuid> {
    if owners_tell(story) || states(story).is_empty() {
        return Vec::new();
    }
    let scene = scene_with(story, Audience::Narrator, &HashMap::new());
    scene.map_or_else(Vec::new, |scene| told_so_far(story, &scene).wait)
}

/// How it stands with a secret whose event has begun.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Begun {
    /// The next one who may tell it does.
    Next,
    /// Not now: something else is told first, the person has just said no or stop, or the
    /// event was over before anybody told it.
    Later,
    ToldWith(Uuid),
}

fn secrets_begun(story: &Story, scene: &Roleplay) -> HashMap<Uuid, Begun> {
    let mut states = states(story);
    let secrets = secrets(story);
    states.retain(|event, _| secrets.contains_key(event));
    if states.is_empty() {
        return HashMap::new();
    }
    let events = told_so_far(story, scene);
    let refused = is_told_no(scene);
    let stands = |event: Uuid| match events.told.get(&event) {
        Some(message) => Begun::ToldWith(*message),
        None if refused || !events.wait.contains(&event) => Begun::Later,
        None if owners_tell(story) || events.wait.first() == Some(&event) => Begun::Next,
        None => Begun::Later,
    };
    let begun = states.into_keys();
    begun.map(|event| (event, stands(event))).collect()
}

/// Whose secret each event brings out.
fn secrets(story: &Story) -> HashMap<Uuid, Uuid> {
    let pieces = story.books.iter().flat_map(|from| &from.pieces);
    pieces
        .filter_map(|one| Some((one.id, one.plan.as_ref()?.reveals?.piece)))
        .collect()
}

/// Whether nobody narrates by themselves, so that whoever has a secret tells it.
fn owners_tell(story: &Story) -> bool {
    matches!(
        story.roleplay.narrator.style,
        NarratorStyle::None
            | NarratorStyle::BesideCast {
                speaks: NarratorTurn::WhenAsked
            }
    )
}

/// The events that have begun, as far as they were told.
#[derive(Default)]
struct ToldSoFar {
    /// Those that run and wait to be told, the next one first.
    wait: Vec<Uuid>,
    /// The message that told each of the others.
    told: HashMap<Uuid, Uuid>,
}

/// Each passage of the narrator's tells the one that has waited longest. Where nobody
/// narrates by themselves, whoever has a secret tells it with what they say next. What
/// comes right after a no or a stop was only about that, so it tells nothing.
fn told_so_far(story: &Story, scene: &Roleplay) -> ToldSoFar {
    let pieces = || story.books.iter().flat_map(|from| &from.pieces);
    let is_empty = |event| pieces().any(|one| one.id == event && has_no_secret(one));
    let secrets = secrets(story);
    let owners_tell = owners_tell(story);
    let mut so_far = ToldSoFar::default();
    let mut asked = None;
    for message in &story.branch {
        if message.out_of_character.is_some() {
            continue;
        }
        let tells = match message.from {
            _ if message.hidden => None,
            inn_protocol::Speaker::Narrator => so_far.wait.first(),
            inn_protocol::Speaker::Character(id) if owners_tell => {
                let mut wait = so_far.wait.iter();
                wait.find(|event| secrets.get(event) == Some(&id))
            }
            _ => None,
        };
        let tells = tells.copied();
        if let Some(event) = tells.filter(|_| !followed_a_no(scene, &mut asked, message.id)) {
            so_far.wait.retain(|one| *one != event);
            so_far.told.insert(event, message.id);
        }
        // What begins comes with the message that set it off, which may be the narrator's.
        for inn_protocol::EventChange { event, change } in &message.events {
            match change {
                EventStep::Started => {
                    so_far.wait.retain(|one| one != event);
                    so_far.told.remove(event);
                    if !is_empty(*event) {
                        so_far.wait.push(*event);
                    }
                }
                EventStep::Ended { .. } => so_far.wait.retain(|one| one != event),
                EventStep::Missed => {}
            }
        }
    }
    so_far
}

fn scene_with(story: &Story, voice: Audience, secrets: &HashMap<Uuid, Begun>) -> Option<Roleplay> {
    let whole = story;
    let story = &*as_seen(story, voice);
    let story = &*in_short(story, voice);
    let story = &*in_whole(story);
    let story = &*with_plain_players(story);
    let saved = &story.roleplay;
    let find = |id: Uuid| story.characters.iter().find(|piece| piece.id == id);
    let (mut telling, branch, asked_by) = Telling::begin(story, voice);
    telling.secrets.clone_from(secrets);

    let persona = telling.persona()?;
    // Nobody else is mentioned to a player.
    let is_known = |member: &RoleplayMember| {
        asked_by.is_none() || story.met.contains(&member.piece) || is_player(saved, member.piece)
    };
    let cast: Vec<Member> = saved
        .cast
        .iter()
        .filter(|member| is_known(member))
        // Whom the user plays, no AI does.
        .filter(|member| member.piece != saved.playing)
        .filter_map(|member| {
            let piece = find(member.piece)?;
            let group = saved
                .groups
                .iter()
                .find(|group| Some(group.id) == member.group);
            let own = member.voice.length;
            let (brief, more) = telling.brief(piece, member.place);
            Some(Member {
                id: piece.id,
                card: telling.card(piece),
                brief,
                more,
                nicknames: nicknames(piece),
                place: member.place,
                muted: member.muted,
                persona: saved
                    .personas
                    .iter()
                    .any(|p| p.id == member.piece && p.kind != PersonaKind::Player),
                player: is_player(saved, member.piece),
                length: own.or(group.and_then(|group| group.voice.length)),
                wordiness: piece
                    .voice
                    .as_ref()
                    .map(|voice| voice.wordiness)
                    .unwrap_or_default(),
                importance: telling.importance(piece),
            })
        })
        .collect();

    let states = states(story);
    let mut lore = telling.lore(&states);
    lore.extend(telling.notes());
    let scenario = telling.scene_sections(&mut lore);
    let on_stage = |id: Uuid| {
        cast.iter()
            .any(|member| member.id == id && member.place == Presence::Stage)
    };
    let links = story.characters.iter().filter(|piece| on_stage(piece.id));
    let links = links.flat_map(|piece| &piece.links).copied().collect();

    let mut narrator = saved.narrator.clone();
    if !telling.knows_all() {
        narrator.instructions = Private::default();
    }
    let some = |text: &Private<String>| {
        let text = text.expose();
        (!text.trim().is_empty()).then(|| text.clone())
    };
    let with_others = (saved.personas.iter()).any(|one| one.kind == PersonaKind::Player);
    // They wrote it for themselves, so it stays out also once the others have left.
    let mut personas = saved.personas.iter();
    let is_alone = !personas.any(|one| matches!(one.kind, PersonaKind::Player | PersonaKind::Left));
    let minors = story
        .characters
        .iter()
        .any(|piece| piece.age.is_some_and(|age| age < 18));
    let mut scene = Roleplay {
        made_for: Some(voice),
        asked_by,
        user: story
            .user
            .and_then(|id| Some(find(id)?.name.expose().clone())),
        narrator,
        cast,
        persona,
        scenario,
        lorebooks: Vec::new(),
        lore,
        links,
        changed: story.changed.clone(),
        branch: branch.clone(),
        greeting: None,
        memories: Vec::new(),
        ledger: (saved.ledger.runs != LedgerRuns::Off).then(Vec::new),
        passages: Vec::new(),
        // They would tell a player about the host.
        limits: match asked_by {
            Some(_) => Vec::new(),
            None => limits_in(story),
        },
        // Nobody who joined was told of a level, so with others it is as openly as all
        // of them write.
        level: saved.level.filter(|_| !with_others),
        level_note: level_note(story, minors).filter(|_| is_alone && asked_by.is_none()),
        moods: (saved.moods.unwrap_or(MOODS) && saved.ledger.runs != LedgerRuns::Off)
            .then(Vec::new),
        short_lines: saved.short_lines.unwrap_or(SHORT_LINES),
        skip_dull: saved.skip_dull.unwrap_or(SKIP_DULL),
        minors,
        // A missing age is not enough, nor somebody whose piece is not here, and nobody
        // who joined has agreed to it.
        grown: !with_others
            && (saved.cast.iter().map(|one| one.piece))
                .chain(saved.personas.iter().map(|one| one.id))
                .all(|id| find(id).is_some())
            && story
                .characters
                .iter()
                .all(|piece| piece.age.is_some_and(|age| age >= 18)),
        stop_word: stop_word(story),
        ended_by_word: false,
        close: None,
        instructions: some(&saved.instructions),
        closing: some(&saved.closing),
        note: saved.note.as_ref().map(|note| DepthNote {
            text: note.text.expose().clone(),
            depth: note.below as usize,
            role: NoteRole::System,
        }),
        stamps: saved.stamps,
        chat_seed: saved.seed,
        turn_seed: story.turn_seed,
        length: saved.voice.length.unwrap_or_default(),
        narrator_length: saved.narrator_voice.length,
        event_waits: false,
        event_begins: None,
        event_called: None,
        event_secret_of: None,
        event_names: Vec::new(),
        chosen: None,
        more_to_come: false,
        again: false,
        think: false,
        agree: false,
        rewrite: None,
        nudge: None,
        own_nudge: None,
        hint: None,
        taste: None,
        left: None,
        draft: None,
    };
    let mut cast = std::mem::take(&mut scene.cast);
    cast.retain(|member| {
        find(member.id).is_none_or(|piece| telling.may_name(piece)) || {
            let name = member.name().trim().to_lowercase();
            scene.messages_for(voice).any(|(_, line)| {
                line.is_by(member.id) || find_word(&line.text.to_lowercase(), &name).is_some()
            })
        }
    });
    scene.cast = cast;
    scene.ended_by_word = is_ended_by_word(whole, &scene, voice);
    scene.close = close_here(whole, &scene, voice);
    let has_begun = states
        .values()
        .any(|state| *state != EventState::NotStarted);
    let waiting = has_begun.then(|| told_so_far(story, &scene).wait.first().copied());
    let waiting = waiting.flatten().filter(|_| !is_told_no(&scene));
    scene.event_waits = waiting.is_some();
    let waiting = waiting.filter(|_| voice == Audience::Narrator && asked_by.is_none());
    scene.event_begins = waiting.and_then(|event| telling.in_a_line(event));
    scene.event_secret_of = waiting.and_then(|event| telling.secret_of(event));
    let of_the_cast = waiting.filter(|_| scene.event_secret_of.is_none());
    let long = of_the_cast.filter(|_| scene.event_begins.is_none());
    scene.event_called = long.and_then(|event| telling.at_length(event));
    if let Some(text) = of_the_cast.and_then(|event| telling.all_of(event)) {
        let mut stage = scene.cast.iter().filter(|member| member.on_stage());
        let char = match (stage.next(), stage.next()) {
            (Some(only), None) => only.name(),
            _ => "",
        };
        let text = scene.macros(char).expand(&text);
        scene.event_names = named_in(&text, &scene.cast);
        if is_about(&scene.persona, &text) {
            scene.event_names.push(scene.persona.id);
        }
    }
    Some(scene)
}

/// Whether the user's own person is in a text that the user may have written as "I". "My"
/// is not enough: when "my sister" turns up, it happens to her.
fn is_about(persona: &Persona, text: &str) -> bool {
    const THEMSELVES: [&str; 10] = [
        "i", "me", "myself", "we", "us", "ich", "mich", "mir", "wir", "uns",
    ];
    let small = text.to_lowercase();
    let name = persona.name.trim().to_lowercase();
    let mut words = (THEMSELVES.into_iter())
        .chain([name.as_str()])
        .chain(name_words(&name));
    words.any(|word| find_word(&small, word).is_some()) || has_one_of(text, &persona.nicknames)
}

/// Something of the story that a voice was not given.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct KeptBack {
    /// The character, persona or lore, or the roleplay itself for its own
    /// sections.
    pub piece: Uuid,
    /// None if it is all of it.
    pub section: Option<Uuid>,
    pub why: WhyKept,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum WhyKept {
    /// The user lets no AI read this section.
    NoAi,
    /// It is a secret from this voice, or meant only for another.
    NotForThisVoice,
    /// Of whoever is not in the scene, only one line is sent, and also of those
    /// who hardly matter.
    OnlyOneLine,
    /// Others of the same person fit the moment better.
    FitsLess,
    /// Switched off by the user.
    Off,
    /// An event that is not happening now.
    NotRunning,
}

/// What [`scene_for`] leaves out for this voice. The rest of what is left out is
/// in the prompt's `parts`. Only for the user, who may see all of it.
pub fn kept_back(story: &Story, voice: Audience) -> Vec<KeptBack> {
    let story = &*as_seen(story, voice);
    let story = &*in_whole(story);
    let saved = &story.roleplay;
    let (telling, ..) = Telling::begin(story, voice);
    let voice = telling.voice;
    let mut kept = Vec::new();
    let mut keep = |piece, section, why| {
        kept.push(KeptBack {
            piece,
            section,
            why,
        });
    };
    let unread = |section: &Section, owner| match section.reader {
        _ if section.text.expose().trim().is_empty() => None,
        Reader::Nobody => Some(WhyKept::NoAi),
        reader if may_read(reader, owner, voice) => None,
        _ => Some(WhyKept::NotForThisVoice),
    };
    for section in &saved.sections {
        if let Some(why) = unread(section, None) {
            keep(saved.id, Some(section.id), why);
        }
    }
    for piece in &story.characters {
        let played = piece.id == saved.playing;
        let member = saved.cast.iter().find(|member| member.piece == piece.id);
        if member.is_none() && !played {
            continue;
        }
        let own = telling.is_own(piece);
        let on_stage = played || member.is_some_and(|member| member.place == Presence::Stage);
        let has_text = |section: &Section| !section.text.expose().trim().is_empty();
        if !own && !on_stage && piece.sections.iter().any(has_text) {
            keep(piece.id, None, WhyKept::OnlyOneLine);
            continue;
        }
        for section in &piece.sections {
            let place = section.place.unwrap_or(piece.place);
            let how_to_play = telling.knows_all()
                && !played
                && section.reader == Reader::Character
                && matches!(place, PromptPlace::Instructions | PromptPlace::End);
            let why = unread(section, Some(piece.id));
            if let Some(why) = why.or(how_to_play.then_some(WhyKept::NotForThisVoice)) {
                keep(piece.id, Some(section.id), why);
            }
        }
        if own || telling.knows_all() {
            continue;
        }
        if !played && telling.importance(piece) == Importance::Minor {
            if !open_sections(piece).is_empty() {
                keep(piece.id, None, WhyKept::OnlyOneLine);
            }
            continue;
        }
        for section in telling.about(piece).left_out {
            keep(piece.id, Some(section), WhyKept::FitsLess);
        }
    }
    let states = states(story);
    for (from, owner) in telling.books_here() {
        for piece in &from.pieces {
            let has_text = |section: &Section| !section.text.expose().trim().is_empty();
            if !piece.sections.iter().any(has_text) {
                // Then only its line is told.
                let is_off = telling.use_of(piece, &states).err();
                if let Some(why) = is_off.filter(|_| !piece.summary.expose().trim().is_empty()) {
                    keep(piece.id, None, why);
                }
                continue;
            }
            match telling.use_of(piece, &states) {
                Ok(_) if telling.for_a_player => keep(piece.id, None, WhyKept::NotForThisVoice),
                Ok(_) => {
                    let owner = owner_of(piece, owner);
                    for section in &piece.sections {
                        if let Some(why) = unread(section, owner) {
                            keep(piece.id, Some(section.id), why);
                        }
                    }
                }
                Err(why) => keep(piece.id, None, why),
            }
        }
    }
    kept
}

/// The story with the traits of its pieces in their texts, or without them where they
/// are switched off. After [`in_short`], which goes by the text alone.
fn in_whole(story: &Story) -> Cow<'_, Story> {
    let has_traits = |piece: &Piece| piece.sections.iter().any(|one| !one.traits.is_empty());
    let books = || story.books.iter().flat_map(|book| &book.pieces);
    if !story.characters.iter().chain(books()).any(has_traits) {
        return Cow::Borrowed(story);
    }
    let is_on = story.roleplay.traits.unwrap_or(TRAITS);
    let mut story = story.clone();
    let books = story.books.iter_mut().flat_map(|book| &mut book.pieces);
    let pieces = story.characters.iter_mut().chain(books);
    for section in pieces.flat_map(|piece| &mut piece.sections) {
        if is_on {
            section.text = section.whole().into_owned().into();
        }
        section.traits.clear();
    }
    Cow::Owned(story)
}

fn states(story: &Story) -> HashMap<Uuid, EventState> {
    event_states(
        story
            .branch
            .iter()
            .filter(|message| message.out_of_character.is_none())
            .map(|message| message.events.as_slice()),
    )
}

/// Everywhere a model is set for a turn of this voice's, for
/// [`crate::choose_model`].
pub fn models_for(
    roleplay: &SavedRoleplay,
    voice: Audience,
    user: Option<ModelRef>,
) -> ModelSettings {
    let mut models = ModelSettings {
        user,
        ..ModelSettings::default()
    };
    for (source, settings) in voices(roleplay, voice) {
        let place = match source {
            ModelSource::Member => &mut models.member,
            ModelSource::Group => &mut models.group,
            ModelSource::Outside => &mut models.outside,
            ModelSource::Narrator => &mut models.narrator,
            ModelSource::Roleplay => &mut models.roleplay,
            ModelSource::Character | ModelSource::User => continue,
        };
        place.clone_from(&settings.model);
    }
    models
}

/// `asked` is a copy to ask of, made once for all passages: a long story takes a while to copy.
fn followed_a_no(scene: &Roleplay, asked: &mut Option<Roleplay>, passage: Uuid) -> bool {
    /// More than what is looked at for a no.
    const BEFORE: usize = 30;
    let Some(at) = scene.branch.iter().position(|line| line.id == passage) else {
        return false;
    };
    let asked = asked.get_or_insert_with(|| scene.clone());
    asked.branch = scene.branch[at.saturating_sub(BEFORE)..at].to_vec();
    is_told_no(asked)
}

/// What other people wrote about their personas could pose as a part of ours.
pub(super) fn with_plain_players(story: &Story) -> Cow<'_, Story> {
    let mut personas = story.roleplay.personas.iter();
    if !personas.any(|one| one.kind == PersonaKind::Player) {
        return Cow::Borrowed(story);
    }
    let mut plain = story.clone();
    let names = story
        .characters
        .iter()
        .map(|piece| piece.name.expose().as_str());
    let names: Vec<&str> = names.collect();
    let (players, others): (Vec<&Piece>, Vec<&Piece>) = story
        .characters
        .iter()
        .partition(|piece| is_player(&story.roleplay, piece.id));
    let players = players
        .iter()
        .map(|one| (one.id, one.name.expose().as_str()));
    let others: Vec<&str> = others
        .iter()
        .map(|one| one.name.expose().as_str())
        .collect();
    let apart = told_apart(players, others.iter().copied());
    for piece in &mut plain.characters {
        if let Some(name) = apart.get(&piece.id) {
            *piece = plain_piece(piece, &names);
            piece.name = without_macros(name).into();
        }
    }
    for message in &mut plain.branch {
        if let inn_protocol::Speaker::Persona(id) = message.from
            && is_player(&story.roleplay, id)
        {
            // They could have had another name when they wrote it.
            let then = told_apart(
                [(id, message.name.expose().as_str())],
                others.iter().copied(),
            );
            let is_same = story.characters.iter().any(|one| {
                one.id == id && words(one.name.expose()) == words(message.name.expose())
            });
            let now = apart.get(&id).filter(|_| is_same).cloned();
            let name = now
                .or_else(|| then.into_values().next())
                .unwrap_or_default();
            message.name = without_macros(&name).into();
        }
    }
    Cow::Owned(plain)
}

/// Whether another person plays them, or did.
pub(crate) fn is_player(saved: &SavedRoleplay, id: Uuid) -> bool {
    let mut personas = saved.personas.iter();
    personas.any(|one| one.id == id && one.kind == PersonaKind::Player)
}

/// Who wrote the newest message, if it is a question of another person's for the
/// AI beside the story.
fn asking_player(story: &Story) -> Option<Uuid> {
    let mut newest = story.branch.iter().rev();
    let newest = newest.find(|one| !one.hidden && !one.text.expose().trim().is_empty())?;
    match newest.from {
        inn_protocol::Speaker::Persona(id) => {
            let asks = newest.out_of_character.is_some() && is_player(&story.roleplay, id);
            asks.then_some(id)
        }
        _ => None,
    }
}

fn line(saved: &SavedRoleplay, message: &SavedMessage) -> Line {
    Line {
        id: message.id,
        from: match message.from {
            inn_protocol::Speaker::Persona(_) => Speaker::User,
            inn_protocol::Speaker::Character(id) => Speaker::Character(id),
            inn_protocol::Speaker::Narrator => Speaker::Narrator,
            inn_protocol::Speaker::Outside => Speaker::Outside,
        },
        played: match message.from {
            inn_protocol::Speaker::Persona(id) => Some(id),
            _ => None,
        },
        by_player: match message.from {
            inn_protocol::Speaker::Persona(id) => is_player(saved, id),
            _ => false,
        },
        name: message.name.expose().clone(),
        text: message.text.expose().clone(),
        hidden: message.hidden,
        present: message.present.clone(),
        revision: message.revision,
        stamp: message.stamp.as_ref().map(|stamp| stamp.stamp.clone()),
        out_of_character: message.out_of_character,
    }
}

/// On what a spoiler is called, for a voice that is told.
const SECRET_SO_FAR: &str = " (a secret so far)";

/// Whoever is in the cast or played owns their sections, also a persona without a
/// voice.
pub(super) struct Telling<'a> {
    story: &'a Story,
    voice: Audience,
    /// The last messages that this voice has read, the newest first.
    newest: Vec<&'a str>,
    /// Some of those before them.
    older: Vec<&'a str>,
    /// Another person has asked, and everybody reads the answer.
    for_a_player: bool,
    /// Those that have begun to come out, by event.
    secrets: HashMap<Uuid, Begun>,
}

fn is_place(piece: &Piece) -> bool {
    piece.kind == KindRef::BuiltIn(BuiltInKind::Place)
}

/// The other end of a way.
enum Beyond {
    /// One of the pieces.
    Place(usize),
    /// A place that is only on the map.
    Name(String),
}

/// All places of a scene and the links between them, looked up once. A story can hold a
/// thousand places with two hundred links each.
struct Places<'a> {
    /// The name of each. None if this voice must not be told of it, or it is switched
    /// off.
    all: Vec<(&'a Piece, Option<String>)>,
    by_id: HashMap<Uuid, usize>,
    /// Which places link to one, in the order of the books.
    back: HashMap<Uuid, Vec<usize>>,
    /// Where the ways on the map lead from one.
    drawn: HashMap<Uuid, Vec<Beyond>>,
    #[cfg(test)]
    looks: std::cell::Cell<usize>,
}

impl<'a> Places<'a> {
    fn new(telling: &Telling, books: &[(&'a StoryBook, Option<Uuid>)]) -> Self {
        let pieces = books.iter().flat_map(|(from, owner)| {
            let pieces = from.pieces.iter();
            pieces.map(|piece| (piece, *owner))
        });
        let name = |place: &Piece, owner| {
            let is_told = telling.usage(place).enabled && telling.knows_of(place, owner);
            let secret = if place.spoiler { SECRET_SO_FAR } else { "" };
            is_told.then(|| format!("{}{secret}", one_line(called(place))))
        };
        let mut by_id = HashMap::new();
        let mut back: HashMap<Uuid, Vec<usize>> = HashMap::new();
        let mut all = Vec::new();
        for (piece, owner) in pieces {
            let at = all.len();
            // Of two with one id, the first counts, whatever it is.
            by_id.entry(piece.id).or_insert(at);
            all.push((piece, is_place(piece).then(|| name(piece, owner)).flatten()));
            if all[at].1.is_some() {
                for link in &piece.links {
                    back.entry(*link).or_default().push(at);
                }
            }
        }
        let mut drawn: HashMap<Uuid, Vec<Beyond>> = HashMap::new();
        for way in &telling.story.ways {
            let to = match &way.to {
                WayEnd::Piece(id) => by_id.get(id).map(|at| Beyond::Place(*at)),
                WayEnd::Suggested(_) if !telling.knows_all() => None,
                WayEnd::Named(name) | WayEnd::Suggested(name) => {
                    Some(Beyond::Name(one_line(name.expose())))
                }
            };
            drawn.entry(way.from).or_default().extend(to);
        }
        Self {
            all,
            by_id,
            back,
            drawn,
            #[cfg(test)]
            looks: Default::default(),
        }
    }

    /// The names of those that a place links to, then of those that link to it, then of
    /// those to which a way leads on the map. One can come more than once.
    fn around(&self, place: &Piece) -> impl Iterator<Item = &str> {
        let id = place.id;
        let from_here = place.links.iter().filter_map(|id| self.by_id.get(id));
        let to_here = self.back.get(&id).into_iter().flatten();
        let named = move |at: usize| {
            #[cfg(test)]
            self.looks.set(self.looks.get() + 1);
            let (other, name) = &self.all[at];
            name.as_deref().filter(|_| other.id != id)
        };
        let drawn = self.drawn.get(&id).into_iter().flatten();
        let drawn = drawn.filter_map(move |to| match to {
            Beyond::Place(at) => named(*at),
            Beyond::Name(name) => Some(name.as_str()),
        });
        let linked = from_here.chain(to_here);
        linked.filter_map(move |at| named(*at)).chain(drawn)
    }
}

/// A message that everybody who is there has heard.
pub(super) struct Heard<'a> {
    pub id: Uuid,
    pub name: &'a str,
    pub text: &'a str,
}

impl Heard<'_> {
    pub fn said(&self) -> String {
        format!("{}: {}", self.name, self.text)
    }
}

/// Whoever has no secret of their own. No piece has this id.
const ANYBODY: Audience = Audience::Character(Uuid::nil());

fn years(age: u32) -> String {
    let word = if age == 1 { "year" } else { "years" };
    format!("{age} {word} old")
}

/// With only the number, a small model still let a child of eight talk like a grown-up.
fn age_told(piece: &Piece) -> Option<String> {
    let age = piece.age?;
    Some(match age {
        0..18 => format!(
            "{} is {}, and talks, thinks and behaves like it.",
            called(piece),
            years(age)
        ),
        _ => format!("Age: {age}"),
    })
}

impl<'a> Telling<'a> {
    /// With the messages that may be sent to this voice at all, and who has asked
    /// it, if that is another person.
    ///
    /// Everybody reads what the AI beside the story answers. So when a player asks,
    /// it is told only what everyone may know.
    fn begin(story: &'a Story, voice: Audience) -> (Self, Vec<Line>, Option<Uuid>) {
        let saved = &story.roleplay;
        let asked_by = asking_player(story).filter(|_| voice == Audience::Outside);
        let branch: Vec<&'a SavedMessage> = match asked_by {
            Some(asker) => open_messages(saved, &story.branch, asker),
            None => story.branch.iter().collect(),
        };
        let lines: Vec<Line> = branch.iter().map(|message| line(saved, message)).collect();
        let read = branch.iter().zip(&lines).rev();
        let read = read.filter(|(_, line)| line.is_story_for(voice));
        let mut read = read.map(|(message, _)| message.text.expose().as_str());
        let telling = Self {
            story,
            voice: if asked_by.is_some() { ANYBODY } else { voice },
            for_a_player: asked_by.is_some(),
            newest: read.by_ref().take(NEWEST).collect(),
            older: read.take(OLDER).collect(),
            secrets: HashMap::new(),
        };
        (telling, lines, asked_by)
    }

    /// What everybody who is there may be told, whoever asks, and the messages that all
    /// of them have heard, the newest first. None of these if somebody has not heard the
    /// newest one. The last value is how many of the newest hold no gap, or None if
    /// there is none at all.
    pub(super) fn for_everybody(
        story: &'a Story,
        there: &[Uuid],
    ) -> (Self, Vec<Heard<'a>>, Option<usize>) {
        let saved = &story.roleplay;
        let mut open = Vec::new();
        let mut gap = None;
        for message in story.branch.iter().rev() {
            let line = line(saved, message);
            if !line.is_story_for(Audience::Narrator) {
                continue;
            }
            let all = there.iter();
            let mut all = all.map(|id| line.is_story_for(Audience::Character(*id)));
            if all.all(|heard| heard) {
                open.push(Heard {
                    id: message.id,
                    name: message.name.expose(),
                    text: message.text.expose(),
                });
            } else if open.is_empty() {
                break;
            } else {
                gap = gap.or(Some(open.len()));
            }
            if open.len() == NEWEST + OLDER {
                break;
            }
        }
        let texts = open.iter().map(|one| one.text);
        let telling = Self {
            story,
            voice: ANYBODY,
            for_a_player: false,
            newest: texts.clone().take(NEWEST).collect(),
            older: texts.skip(NEWEST).collect(),
            secrets: HashMap::new(),
        };
        (telling, open, gap)
    }

    /// When it is used in this story.
    pub(super) fn usage(&self, piece: &'a Piece) -> &'a Usage {
        let mut adjusted = self.story.roleplay.adjusted.iter();
        let adjusted = adjusted.find(|adjusted| adjusted.piece == piece.id);
        let usage = adjusted.and_then(|adjusted| adjusted.usage.as_ref());
        usage.unwrap_or(&piece.usage)
    }

    /// Its line and what this voice may read of it, on one line.
    pub(super) fn in_short(&self, piece: &Piece) -> String {
        let sections = readable_sections(piece, None, self.voice);
        let sections = sections.map(|section| section.text.expose().as_str());
        let summary = readable_summary(piece, self.voice);
        let all = summary.into_iter().chain(sections);
        let all = all.map(|text| one_line(&without_notes(text)));
        let all: Vec<String> = all.filter(|text| !text.is_empty()).collect();
        all.join(". ").replace("..", ".")
    }

    fn adjusted(&self, piece: &Piece) -> Option<&inn_protocol::AdjustedPiece> {
        let mut adjusted = self.story.roleplay.adjusted.iter();
        adjusted.find(|adjusted| adjusted.piece == piece.id)
    }

    fn importance(&self, piece: &Piece) -> Importance {
        let adjusted = self.adjusted(piece).and_then(|a| a.importance);
        adjusted.unwrap_or(piece.importance)
    }

    /// Whether the model writes as this one character, and so gets what is meant
    /// for their voice.
    fn is_own(&self, piece: &Piece) -> bool {
        self.voice == Audience::Character(piece.id)
    }

    fn knows_all(&self) -> bool {
        !matches!(self.voice, Audience::Character(_))
    }

    fn persona(&self) -> Option<Persona> {
        let id = self.story.roleplay.playing;
        let piece = self.story.characters.iter().find(|piece| piece.id == id)?;
        let summary = readable_summary(piece, self.voice).map(str::to_owned);
        let own = self.is_own(piece);
        let (description, more) = if self.knows_all() || own {
            // `notes` has those of the speaker that stand elsewhere.
            let here = |section: &Section| !own || !is_among(piece, section);
            let told = self.told(piece, Some(piece.id), here);
            let about = age_told(piece).into_iter().chain(summary).chain(told);
            let about = about.chain(self.ties(piece).map(|ties| format!("\n{ties}")));
            (about.collect::<Vec<_>>().join("\n"), None)
        } else {
            let about = self.about(piece);
            (about.core, about.rest)
        };
        Some(Persona {
            id,
            name: called(piece).to_owned(),
            nicknames: nicknames(piece),
            description,
            more,
        })
    }

    fn owner<'b>(&'b self, piece: &'b Piece, book_of: Option<Uuid>) -> Option<&'b Piece> {
        let id = owner_of(piece, book_of)?;
        if id == piece.id {
            return Some(piece);
        }
        self.story.characters.iter().find(|other| other.id == id)
    }

    /// Whether this voice may be given the piece's name. That of a spoiler is kept
    /// from the characters until it is there to be seen.
    fn may_name(&self, piece: &Piece) -> bool {
        let saved = &self.story.roleplay;
        let mut cast = saved.cast.iter();
        !piece.spoiler
            || self.knows_all()
            || self.is_own(piece)
            || piece.id == saved.playing
            || cast.any(|m| m.piece == piece.id && m.place == Presence::Stage)
    }

    /// The sections that pass, as one text. None if there is nothing to say.
    ///
    /// Of a single section only a title that the user wrote is told. A voice that
    /// knows more than the characters do is told what is secret, except where a
    /// character's sections are all for that character alone, because an imported
    /// card marks it all so.
    fn told(
        &self,
        piece: &Piece,
        book_of: Option<Uuid>,
        wanted: impl Fn(&Section) -> bool,
    ) -> Option<String> {
        let sections: Vec<&Section> = readable_sections(piece, book_of, self.voice)
            .filter(|section| wanted(section) && !section.text.expose().trim().is_empty())
            .collect();
        let several = sections.len() > 1;
        let mut readers = piece.sections.iter().map(|section| section.reader);
        let unsorted = piece.voice.is_some() && readers.all(|reader| reader == Reader::Character);
        let owner = self.owner(piece, book_of).map(called);
        let brings_out = piece
            .plan
            .as_ref()
            .is_some_and(|plan| plan.reveals.is_some());
        let parts: Vec<String> = sections
            .into_iter()
            .map(|section| {
                let comes_out = self.comes_out(piece, section);
                let secret = match (section.reader, &owner) {
                    _ if !self.knows_all() => String::new(),
                    (Reader::Everyone | Reader::Nobody, _) => String::new(),
                    // It runs, so its secret is out. Who knows stands at the secret.
                    _ if brings_out => String::new(),
                    (Reader::Character, Some(owner))
                        if let Some(Secret::Out(event)) = comes_out =>
                    {
                        match self.who_learned(event, piece.id) {
                            Some(others) => format!(" (known to {owner}, {others})"),
                            None => String::new(),
                        }
                    }
                    (Reader::Character, Some(_)) if unsorted => String::new(),
                    (Reader::Character, Some(owner)) => {
                        format!(" (among the characters, only {owner} knows this)")
                    }
                    (Reader::Character | Reader::Narrator, _) => {
                        " (no character knows this)".to_owned()
                    }
                };
                let title = one_line(section.title.expose());
                let says_nothing = || is_the_apps(&title) || title == one_line(called(piece));
                let title = match several || !says_nothing() {
                    true => title,
                    false => String::new(),
                };
                let text = section.text.expose().trim();
                let text = match self.how_it_shows(piece, section) {
                    Some((above, below)) => format!("{above}{text}\n{below}"),
                    None => text.to_owned(),
                };
                let text = match comes_out.and_then(|secret| self.how_it_is_kept(piece, secret)) {
                    Some(below) => format!("{text}\n{below}"),
                    None => text,
                };
                match format!("{title}{secret}").trim() {
                    "" => text,
                    heading => format!("## {heading}\n{text}"),
                }
            })
            .collect();
        (!parts.is_empty()).then(|| parts.join("\n"))
    }

    /// Only for an AI that writes for them, so for no persona. What stands above and
    /// below the section, always the same: near the newest message, small models overdo it.
    fn how_it_shows(&self, piece: &Piece, section: &Section) -> Option<(String, String)> {
        let mut personas = self.story.roleplay.personas.iter();
        let writes = self.is_own(piece) || self.voice == Audience::Narrator;
        if piece.voice.is_none() || !writes || personas.any(|one| one.id == piece.id) {
            return None;
        }
        let (above, below) = match section.shows? {
            Shows::Hint => (format!("{SHOWS_SELDOM}\n"), SHOWS_A_HINT),
            Shows::Noticeable => (String::new(), SHOWS_NOTICEABLY),
            Shows::Strong => (String::new(), SHOWS_STRONGLY),
        };
        Some((above, below.replace("{{char}}", called(piece))))
    }

    /// Whether an event brings this section out one day, or has done so.
    fn comes_out(&self, piece: &Piece, section: &Section) -> Option<Secret> {
        // Of a book that was taken off the story nothing comes out any more.
        let events = self.books_here().into_iter();
        let events = events.flat_map(|(from, _)| &from.pieces);
        let mut events = events.filter(|event| {
            let reveals = event.plan.as_ref().and_then(|plan| plan.reveals);
            reveals.is_some_and(|one| one.piece == piece.id && one.section == section.id)
        });
        let event = events.next()?.id;
        let has_begun =
            states(self.story).get(&event).copied().unwrap_or_default() != EventState::NotStarted;
        // Whoever tells it now has to read that it is out, and nobody else before that.
        let is_out = match self.secrets.get(&event) {
            Some(Begun::ToldWith(_)) => true,
            Some(Begun::Next) => self.voice == Audience::Narrator || owners_tell(self.story),
            Some(Begun::Later) => false,
            None => has_begun,
        };
        Some(if is_out {
            Secret::Out(event)
        } else {
            Secret::Kept
        })
    }

    /// Whose secret it is that this event brings out.
    fn secret_of(&self, event: Uuid) -> Option<String> {
        let events = self.books_here().into_iter();
        let mut events = events.flat_map(|(from, _)| &from.pieces);
        let event = events.find(|one| one.id == event)?;
        let whose = event.plan.as_ref()?.reveals?.piece;
        let mut people = self.story.characters.iter();
        Some(called(people.find(|one| one.id == whose)?).to_owned())
    }

    /// Everybody else who was there when it came out: who heard the message that told it, or
    /// until then the one with which the event began, and was still there for the next one
    /// that its owner heard. Whoever left in between must not be taken for somebody who
    /// knows. None if nobody can say.
    fn who_learned(&self, event: Uuid, whose: Uuid) -> Option<String> {
        use inn_protocol::Present::Known;
        let told = |message: &&SavedMessage| message.out_of_character.is_none();
        let mut branch = self.story.branch.iter().filter(told);
        let began = branch.rfind(|message| match self.secrets.get(&event) {
            Some(Begun::ToldWith(with)) => message.id == *with,
            _ => {
                let mut events = message.events.iter();
                events.any(|one| one.event == event && one.change == EventStep::Started)
            }
        })?;
        let Known(heard) = &began.present else {
            return None;
        };
        let after = self.story.branch.iter().filter(told);
        let mut after = after.skip_while(|message| message.id != began.id).skip(1);
        let still_there: Vec<Uuid> = match after.find_map(|message| match &message.present {
            Known(there) if there.contains(&whose) => Some(there.clone()),
            _ => None,
        }) {
            Some(there) => there,
            None => on_stage(&self.story.roleplay).collect(),
        };
        let people = self.story.characters.iter().filter(|one| {
            one.id != whose && heard.contains(&one.id) && still_there.contains(&one.id)
        });
        let names: Vec<&str> = people.map(called).collect();
        (!names.is_empty()).then(|| listed(names.into_iter(), "and"))
    }

    /// As [`Self::how_it_shows`], only for an AI that writes for them.
    fn how_it_is_kept(&self, piece: &Piece, secret: Secret) -> Option<String> {
        if !self.is_own(piece) && self.voice != Audience::Narrator {
            return None;
        }
        let text = match secret {
            Secret::Kept => KEPT.to_owned(),
            Secret::Out(event) => match self.who_learned(event, piece.id) {
                Some(others) => CAME_OUT.replace("{{others}}", &others),
                None => CAME_OUT_TO_SOME.to_owned(),
            },
        };
        Some(text.replace("{{char}}", called(piece)))
    }

    /// Only names, unless the voice may know more.
    fn card(&self, piece: &Piece) -> Card {
        let mut card = Card {
            name: piece.name.expose().clone(),
            ..Card::default()
        };
        if let Some(voice) = &piece.voice {
            card.nickname = Some(voice.called.expose().clone());
            card.extensions.insert(
                "talkativeness".to_owned(),
                (f64::from(voice.talkativeness) / 100.0).into(),
            );
        }
        let place = |section: &Section| section.place.unwrap_or(piece.place);
        let told = |wanted: &dyn Fn(&Section) -> bool| {
            self.told(piece, Some(piece.id), wanted).unwrap_or_default()
        };
        if self.is_own(piece) {
            let at = |wanted: PromptPlace| told(&|section| place(section) == wanted);
            card.system_prompt = beside_the_usual(at(PromptPlace::Instructions));
            card.post_history_instructions = beside_the_usual(at(PromptPlace::End));
            let sections = told(&|section| {
                matches!(
                    place(section),
                    PromptPlace::Auto
                        | PromptPlace::BeforeCharacters
                        | PromptPlace::AfterCharacters
                )
            });
            card.description = self.whole(piece, sections);
            if let Some(voice) = &piece.voice {
                card.mes_example = voice.examples.expose().clone();
            }
        } else if self.knows_all() {
            // How to play them is for a model that plays only them.
            let sections = told(&|section| {
                section.reader != Reader::Character
                    || !matches!(place(section), PromptPlace::Instructions | PromptPlace::End)
            });
            card.description = self.whole(piece, sections);
        }
        card
    }

    /// With the age and the one line, which may be all that says that somebody is a child.
    fn whole(&self, piece: &Piece, sections: String) -> String {
        let summary = readable_summary(piece, self.voice).map(str::to_owned);
        let parts = age_told(piece).into_iter().chain(summary);
        let parts = parts.chain((!sections.is_empty()).then_some(sections));
        let parts = parts.chain(self.ties(piece).map(|ties| format!("\n{ties}")));
        parts.collect::<Vec<_>>().join("\n")
    }

    /// Who belongs to somebody, for whoever writes them: those who are here first, and the
    /// others too, because a model that is asked for a family makes one up where it was told
    /// of none, and makes up the rest where it was told of a name alone. A narrator beside a
    /// cast writes nobody, and is told only of those who are here.
    fn ties(&self, piece: &Piece) -> Option<String> {
        let saved = &self.story.roleplay;
        let who = one_line(called(piece));
        let stage = |id: Uuid| {
            let mut cast = saved.cast.iter();
            cast.any(|one| one.piece == id && one.place == Presence::Stage)
        };
        let beside = self.voice == Audience::Narrator
            && matches!(saved.narrator.style, NarratorStyle::BesideCast { .. });
        let books = self.story.books.iter().flat_map(|from| &from.pieces);
        let all: Vec<&Piece> = self.story.characters.iter().chain(books).collect();
        let secret = |reader: Reader| match reader {
            Reader::Everyone | Reader::Nobody => String::new(),
            Reader::Character if self.is_own(piece) => {
                format!(" (Nobody else knows this, and {who} keeps it secret, also when asked.)")
            }
            Reader::Character => format!(" (Among the characters, only {who} knows this.)"),
            Reader::Narrator => " (No character knows this.)".to_owned(),
        };
        // Whoever is covered and not in the story would be told by the name in the tie.
        let is_known = |tie: &Tie| {
            tie.to.is_none_or(|to| {
                self.story.beyond.contains(&to) || all.iter().any(|one| one.id == to)
            })
        };
        let is_home = |tie: &Tie| tie.what.expose().trim().to_lowercase() == LIVES_HERE;

        let home = home_of(piece, &saved.map.homes, &all)
            .filter(|home| may_read(home.reader, Some(piece.id), self.voice))
            .filter(|home| !home.name.is_empty())
            .filter(|home| {
                let mut ties = piece.ties.iter().filter(|tie| is_home(tie));
                home.place.is_some() || ties.all(is_known)
            });
        let home = home.map(|home| {
            let [name, line] = [&home.name, &home.line].map(|text| one_line(text));
            let mut ties = piece.ties.iter().filter(|tie| is_home(tie));
            let is_secret = ties.any(|tie| tie.reader != Reader::Everyone);
            let page = home
                .place
                .and_then(|id| all.iter().find(|one| one.id == id));
            let end = match page.is_some_and(|page| page.spoiler) {
                true => SECRET_SO_FAR.to_owned(),
                // That only the map knows the place makes no secret of it.
                false if is_secret => secret(home.reader),
                false => String::new(),
            };
            format!("{LIVES_AT} {} {}", ended(&name), ended(&line))
                .trim()
                .to_owned()
                + &end
        });
        let (mut here, mut elsewhere) = (Vec::new(), Vec::new());
        for tie in &piece.ties {
            if is_home(tie) || !is_known(tie) || !may_read(tie.reader, Some(piece.id), self.voice) {
                continue;
            }
            let to = match leads_to_whoever_plays(tie) {
                true => Some(saved.playing),
                false => tie.to,
            };
            let other = to.and_then(|to| all.iter().find(|one| one.id == to));
            // Not before they are there to be seen.
            if to == Some(piece.id) || other.is_some_and(|other| !self.may_name(other)) {
                continue;
            }
            let name = one_line(other.map_or(tie.name.expose().as_str(), |other| called(other)));
            let [what, line] = [&tie.what, &tie.line].map(|text| one_line(text.expose()));
            let mut secret = secret(tie.reader);
            if self.knows_all() && other.is_some_and(|other| other.spoiler) {
                secret.push_str(SECRET_SO_FAR);
            }
            let told = [what.as_str(), &line].map(ended).join(" ");
            let told = told.trim();
            if name.is_empty() || told.is_empty() {
                continue;
            }
            if to.is_some_and(|to| stage(to) || to == saved.playing) {
                here.push(format!("- {name} (here): {told}{secret}"));
            } else if !beside {
                elsewhere.push(format!("- {name}: {told}{secret}"));
            }
        }

        let writes = match self.knows_all() {
            true => saved
                .cast
                .iter()
                .filter(|one| one.place == Presence::Stage)
                .count(),
            false => 1,
        };
        let room = (TIES_TOKENS / writes.max(1)).max(LEAST_TIES_TOKENS);
        let mut text = home.unwrap_or_default();
        let heading = TIES.replace("{{char}}", &who);
        let lines = here.into_iter().chain(elsewhere).take(MOST_TIES);
        let mut told = String::new();
        for line in lines {
            // One long line is told in any case, or a full scene would tell nothing.
            if told.is_empty() || estimate_tokens(&told) + estimate_tokens(&line) <= room {
                told = format!("{told}\n{line}");
            }
        }
        if !told.is_empty() {
            text = format!("{text}\n{heading}{told}");
        }
        let text = text.trim();
        (!text.is_empty()).then(|| text.to_owned())
    }

    fn summary(&self, piece: &Piece) -> Option<String> {
        let readable = readable_summary(piece, self.voice).map(one_line);
        // Anybody in the scene sees that, and treats them so. Another player who asks may
        // not have been told.
        let age = piece.age.filter(|age| *age < 18 && !self.for_a_player);
        let age = age.map(|age| format!("({})", years(age)));
        let mut summary = match (age, readable) {
            (Some(age), Some(summary)) => format!("{age} {summary}"),
            (Some(age), None) => {
                let is_empty = piece.summary.expose().trim().is_empty();
                return (is_empty && self.may_name(piece)).then_some(age);
            }
            (None, readable) => readable?,
        };
        if piece.spoiler {
            summary.push_str(SECRET_SO_FAR);
        }
        Some(summary)
    }

    fn about(&self, piece: &Piece) -> About {
        about(self.summary(piece), open_sections(piece), &self.newest)
    }

    /// What another character's model is told about this one, and what comes and
    /// goes with the moment. The first line is for when they are not in the scene.
    fn brief(&self, piece: &Piece, place: Presence) -> (Option<String>, Option<String>) {
        // Whoever is not on stage gets the first line only, and without a summary
        // that would be a piece of a section.
        if place != Presence::Stage || self.importance(piece) == Importance::Minor {
            return (self.summary(piece), None);
        }
        let about = self.about(piece);
        ((!about.core.is_empty()).then_some(about.core), about.rest)
    }

    /// The speaker's own sections that stand with the scenario or among the
    /// messages.
    fn notes(&self) -> Option<LorePiece> {
        let mut characters = self.story.characters.iter();
        let piece = characters.find(|piece| self.is_own(piece))?;
        let among = |section: &Section| is_among(piece, section);
        self.steady(piece, self.placed(piece, Some(piece.id), among))
    }

    fn steady(&self, piece: &Piece, texts: Vec<PlacedText>) -> Option<LorePiece> {
        (!texts.is_empty()).then(|| LorePiece {
            id: piece.id,
            title: piece.name.expose().clone(),
            texts,
            usage: Usage {
                always: true,
                ..Usage::default()
            },
            importance: Importance::Critical,
            links: Vec::new(),
            char: None,
            spot: None,
            now: false,
            fits: None,
        })
    }

    /// One text for each place that the piece's sections name.
    fn placed(
        &self,
        piece: &Piece,
        book_of: Option<Uuid>,
        wanted: impl Fn(&Section) -> bool,
    ) -> Vec<PlacedText> {
        let place = |section: &Section| section.place.unwrap_or(piece.place);
        let mut places: Vec<PromptPlace> = Vec::new();
        for section in piece.sections.iter().filter(|section| wanted(section)) {
            if !places.contains(&place(section)) {
                places.push(place(section));
            }
        }
        places
            .into_iter()
            .filter_map(|here| {
                let wanted = |section: &Section| wanted(section) && place(section) == here;
                let text = self.told(piece, book_of, wanted)?;
                Some(PlacedText { place: here, text })
            })
            .collect()
    }

    /// The scene's own sections. Returns those that stand where the scenario does
    /// and adds the others to the lore. Nobody's, so what is meant for "this
    /// character" is the narrator's.
    fn scene_sections(&self, lore: &mut Vec<LorePiece>) -> Option<String> {
        let saved = &self.story.roleplay;
        let mut scenario = Vec::new();
        for section in &saved.sections {
            let text = section.text.expose().trim();
            if text.is_empty() || !may_read(section.reader, None, self.voice) {
                continue;
            }
            let title = one_line(section.title.expose());
            let place = section.place.unwrap_or_default();
            let with_scenario = matches!(place, PromptPlace::Auto | PromptPlace::Scenario);
            let secret = self.knows_all() && section.reader != Reader::Everyone;
            // Beside the characters it would read as if it were about one of them.
            let beside_characters = matches!(
                place,
                PromptPlace::BeforeCharacters | PromptPlace::AfterCharacters
            );
            let says_something = saved.sections.len() > 1 || !is_the_apps(&title);
            let is_named = beside_characters || (with_scenario && says_something);
            let heading = match (is_named, secret) {
                (_, true) => format!("{title} (no character knows this)"),
                (true, false) => title.clone(),
                (false, false) => String::new(),
            };
            let text = match heading.trim() {
                "" => text.to_owned(),
                heading => format!("## {heading}\n{text}"),
            };
            if with_scenario {
                scenario.push(text);
                continue;
            }
            lore.push(LorePiece {
                id: section.id,
                title,
                texts: vec![PlacedText { place, text }],
                usage: Usage {
                    always: true,
                    ..Usage::default()
                },
                importance: Importance::Critical,
                links: Vec::new(),
                char: None,
                spot: None,
                now: false,
                fits: None,
            });
        }
        (!scenario.is_empty()).then(|| scenario.join("\n"))
    }

    /// The roleplay's lorebooks and those of whoever is there, each with whose it
    /// is.
    fn books_here(&self) -> Vec<(&'a StoryBook, Option<Uuid>)> {
        let saved = &self.story.roleplay;
        let cast = || {
            let characters = self.story.characters.iter();
            characters.filter(|piece| {
                piece.id == saved.playing || saved.cast.iter().any(|m| m.piece == piece.id)
            })
        };
        let here = |piece: &&Piece| {
            let mut stage = saved.cast.iter();
            self.is_own(piece)
                || piece.id == saved.playing
                || stage.any(|m| m.piece == piece.id && m.place == Presence::Stage)
        };
        let theirs = cast().filter(here).filter_map(|piece| piece.voice.as_ref());
        let wanted: HashSet<Uuid> = theirs
            .flat_map(|voice| &voice.books)
            .chain(&saved.books)
            .copied()
            .collect();

        let mut seen = HashSet::new();
        let books = self.story.books.iter();
        books
            .filter(|from| wanted.contains(&from.book.id) && seen.insert(from.book.id))
            .map(|from| (from, book_owner(from.book.id, cast())))
            .collect()
    }

    fn lore(&self, states: &HashMap<Uuid, EventState>) -> Vec<LorePiece> {
        let mut lore = Vec::new();
        // "Everyone" means every character there. The players have never seen it.
        if self.for_a_player {
            return lore;
        }
        let books = self.books_here();
        let places = Places::new(self, &books);
        for (from, owner) in books {
            for piece in &from.pieces {
                // A secret that is still kept is not said to happen now.
                if self.secrets.get(&piece.id) == Some(&Begun::Later) {
                    continue;
                }
                lore.extend(self.lore_piece(piece, &from.book, owner, states, &places));
            }
        }
        if self.story.roleplay.lore_fits {
            self.find_what_fits(&mut lore);
        }
        lore
    }

    /// What can come in because it fits, with the words to find it by. Only what this
    /// voice may read, and nothing that somebody has set to come in by chance or only
    /// with a second word.
    pub(super) fn may_fit(&self) -> Vec<(&'a Piece, String)> {
        let mut found = Vec::new();
        for (from, owner) in self.books_here() {
            for piece in &from.pieces {
                let usage = self.usage(piece);
                let words = &words_of(piece, usage);
                // An imported entry without words waits for its author to say when.
                let by_itself = usage.enabled && !usage.always && usage.chance >= 100;
                let is_plain = words.also.is_empty() && !words.any.is_empty();
                if piece.plan.is_some() || !by_itself || !is_plain || !self.may_name(piece) {
                    continue;
                }
                let sections: Vec<Cow<str>> = readable_sections(piece, owner, self.voice)
                    .map(|section| without_notes(section.text.expose()))
                    .filter(|text| !text.trim().is_empty())
                    .collect();
                if sections.is_empty() {
                    continue;
                }
                let mut text = piece.name.expose().clone();
                let summary = readable_summary(piece, self.voice).map(without_notes);
                let sections = sections.into_iter();
                let any = words.any.iter().filter(|_| !words.patterns);
                let any = any.map(|word| without_notes(word.expose()));
                for part in summary.into_iter().chain(sections).chain(any) {
                    text.push('\n');
                    text.push_str(&part);
                }
                found.push((piece, text));
            }
        }
        found
    }

    pub(super) fn now<'b>(&'b self, names: &'b [&'b str]) -> Now<'b> {
        Now {
            newest: &self.newest,
            older: &self.older,
            names,
        }
    }

    /// The names of everyone in the story, as far as this voice may know them.
    pub(super) fn names(&self) -> Vec<&'a str> {
        let known = self.story.characters.iter();
        let known = known.filter(|piece| self.may_name(piece));
        known
            .flat_map(|piece| [piece.name.expose().as_str(), called(piece)])
            .collect()
    }

    /// False if one of them is not on this branch any more.
    fn has_heard(&self, messages: &[Uuid]) -> bool {
        let mut left: HashSet<Uuid> = messages.iter().copied().collect();
        for message in self.story.branch.iter().rev() {
            if left.is_empty() {
                break;
            }
            if left.remove(&message.id)
                && !line(&self.story.roleplay, message).is_story_for(self.voice)
            {
                return false;
            }
        }
        left.is_empty()
    }

    fn find_what_fits(&self, lore: &mut [LorePiece]) {
        let may_fit = self.may_fit();
        let texts: Vec<(Uuid, String)> = may_fit
            .into_iter()
            .map(|(piece, text)| (piece.id, text))
            .collect();
        let names = self.names();
        let found = that_fit(&texts, &self.now(&names));
        let chosen = self.story.chosen.iter();
        let chosen = chosen.filter(|chosen| self.has_heard(&chosen.from));
        let chosen = chosen.flat_map(|chosen| chosen.pieces.iter().copied());
        let chosen = chosen.filter(|id| texts.iter().any(|(known, _)| known == id));
        for (rank, id) in chosen.chain(found).enumerate() {
            let mut lore = lore.iter_mut();
            if let Some(piece) = lore.find(|piece| piece.id == id) {
                piece.fits.get_or_insert(rank);
            }
        }
    }

    /// When a piece of lore is used here, and whether it is now in any case. Or
    /// why this voice does not get it.
    fn use_of(
        &self,
        piece: &Piece,
        states: &HashMap<Uuid, EventState>,
    ) -> Result<(Usage, bool), WhyKept> {
        let adjusted = self.adjusted(piece).and_then(|a| a.usage.as_ref());
        let usage = adjusted.unwrap_or(&piece.usage).clone();
        if piece.plan.is_some() {
            // An event is there while it runs, however it was started. It is the
            // narrator's to tell.
            let no_narrator = self.story.roleplay.narrator.style == NarratorStyle::None;
            return match states.get(&piece.id) {
                _ if has_no_secret(piece) => Err(WhyKept::NotRunning),
                Some(EventState::Running { .. }) if self.knows_all() || no_narrator => {
                    Ok((usage, true))
                }
                Some(EventState::Running { .. }) => Err(WhyKept::NotForThisVoice),
                _ => Err(WhyKept::NotRunning),
            };
        }
        if !usage.enabled {
            return Err(WhyKept::Off);
        }
        Ok((usage, false))
    }

    /// Whether this voice may be told that there is such a place: if it may read
    /// something about it, or if nobody has written anything.
    fn knows_of(&self, place: &Piece, book_of: Option<Uuid>) -> bool {
        let is_written = |section: &Section| !section.text.expose().trim().is_empty();
        let is_bare =
            place.summary.expose().trim().is_empty() && !place.sections.iter().any(is_written);
        let may_read_some = readable_summary(place, self.voice).is_some()
            || readable_sections(place, book_of, self.voice).any(is_written);
        self.may_name(place) && (is_bare || may_read_some)
    }

    /// Where one can go from a place, told while the scene is there, so that nobody
    /// invents a cellar beside the one that there is.
    fn spot(&self, piece: &Piece, book_of: Option<Uuid>, places: &Places) -> Option<Spot> {
        if !is_place(piece) {
            return None;
        }
        let mut names: Vec<&str> = Vec::new();
        for name in places.around(piece) {
            if names.len() == MOST_WAYS {
                break;
            }
            if !names.contains(&name) {
                names.push(name);
            }
        }
        let from = match self.knows_of(piece, book_of) {
            true => one_line(called(piece)),
            false => "here".to_owned(),
        };
        let line = |names: &[&str]| format!("From {from} one can go to: {}.", names.join(", "));
        while !names.is_empty() && estimate_tokens(&line(&names)) > WAYS_TOKENS {
            names.pop();
        }
        Some(Spot {
            name: piece.name.expose().clone(),
            ways: match names.is_empty() {
                true => String::new(),
                false => line(&names),
            },
        })
    }

    /// Before a line, for a voice that knows more than the characters do, where the empty
    /// sections say that not everyone may know it. As [`Self::told`] says it of a text.
    fn whose_secret(&self, piece: &Piece, book_of: Option<Uuid>) -> String {
        let is_for = |reader| piece.sections.iter().any(|one| one.reader == reader);
        if !self.knows_all() || piece.sections.is_empty() || is_for(Reader::Everyone) {
            return String::new();
        }
        match self.owner(piece, book_of).map(called) {
            Some(owner) if is_for(Reader::Character) => {
                format!("(among the characters, only {owner} knows this) ")
            }
            _ => "(no character knows this) ".to_owned(),
        }
    }

    /// All that the narrator may read of an event.
    fn all_of(&self, event: Uuid) -> Option<String> {
        let mut books = self.books_here().into_iter();
        let piece = books.find_map(|(from, _)| from.pieces.iter().find(|one| one.id == event))?;
        let mut all = called(piece).to_owned();
        let summary = readable_summary(piece, self.voice);
        let sections = piece.sections.iter();
        let sections = sections.filter(|section| section.reader != Reader::Nobody);
        let sections = sections.map(|section| section.text.expose().as_str());
        for text in summary.into_iter().chain(sections) {
            all.push('\n');
            all.push_str(text);
        }
        Some(all)
    }

    /// What happens in an event, where that is all in one line that the narrator may read.
    fn in_a_line(&self, event: Uuid) -> Option<String> {
        // Of a book that was taken off the story nothing is told any more.
        let mut books = self.books_here().into_iter();
        let piece = books.find_map(|(from, _)| from.pieces.iter().find(|one| one.id == event))?;
        let is_written = |section: &&Section| !section.text.expose().trim().is_empty();
        let mut texts = piece.sections.iter().filter(is_written);
        let text = match (texts.next(), texts.next()) {
            // As in `lore_piece`.
            (None, _) => readable_summary(piece, self.voice)
                .filter(|line| !line.trim().is_empty())
                .unwrap_or_else(|| called(piece)),
            (Some(only), None) if only.reader != Reader::Nobody => {
                // Under any title but that of a new event, such as "Secrets", it may be what
                // stands behind it, which nobody there is to learn.
                let title = only.title.expose().trim();
                let is_plain = title.is_empty() || title.eq_ignore_ascii_case("What happens");
                if only.reader != Reader::Everyone && !is_plain {
                    return None;
                }
                only.text.expose()
            }
            _ => return None,
        };
        let text = text.trim();
        let is_short = !text.contains('\n') && text.chars().count() <= LONGEST_LINE;
        (is_short && !text.is_empty()).then(|| text.to_owned())
    }

    /// The name of an event of which more is written than a line.
    fn at_length(&self, event: Uuid) -> Option<String> {
        let mut books = self.books_here().into_iter();
        let piece = books.find_map(|(from, _)| from.pieces.iter().find(|one| one.id == event))?;
        // What only the narrator reads may be what stands behind it.
        let tells = |section: &Section| {
            section.reader == Reader::Everyone && !section.text.expose().trim().is_empty()
        };
        let called = one_line(called(piece));
        (piece.sections.iter().any(tells) && !called.is_empty()).then_some(called)
    }

    fn lore_piece(
        &self,
        piece: &Piece,
        book: &Book,
        owner: Option<Uuid>,
        states: &HashMap<Uuid, EventState>,
        places: &Places,
    ) -> Option<LorePiece> {
        let (mut usage, now) = self.use_of(piece, states).ok()?;
        usage.words = words_of(piece, &usage);
        let words = &mut usage.words;
        words.look_back = words.look_back.or(book.look_back);

        let mut texts = self.placed(piece, owner, |_| true);
        let is_written = |section: &Section| !section.text.expose().trim().is_empty();
        if !piece.sections.iter().any(is_written) && self.may_name(piece) {
            let line = readable_summary(piece, self.voice).map(one_line);
            let text = if piece.plan.is_some() {
                // Its line or its name says what happens, or nobody would hear of it.
                line.unwrap_or_else(|| one_line(called(piece)))
            } else {
                // Its sections say who it is for, even while they are empty.
                let is_for_them = piece.sections.is_empty()
                    || readable_sections(piece, owner, self.voice).next().is_some();
                let line = line.filter(|_| is_for_them);
                line.map(|line| format!("{}{line}", self.whose_secret(piece, owner)))
                    .unwrap_or_default()
            };
            if !text.is_empty() {
                let place = piece.place;
                texts.push(PlacedText { place, text });
            }
        }
        // A piece without text can still bring in what it links to.
        let known = self.may_name(piece);
        let name = one_line(called(piece));
        let is_rule = piece.kind == KindRef::BuiltIn(BuiltInKind::Rule);
        for text in &mut texts {
            let begin = text.text.lines().next().unwrap_or_default().to_lowercase();
            let says_so = find_word(&begin, &name.to_lowercase()).is_some();
            let about = match (known, piece.spoiler) {
                (false, _) => String::new(),
                // An event that runs is there for whoever hears of it. The mark would say to
                // keep it back.
                (true, true) if self.knows_all() && piece.plan.is_none() => {
                    format!("{name}{SECRET_SO_FAR}")
                }
                _ if says_so => String::new(),
                _ => name.clone(),
            };
            let heading = match (piece.plan.is_some(), about.as_str()) {
                (true, "") => "Happening now".to_owned(),
                (true, name) => format!("Happening now, {name}"),
                // Alone it would read as if it went on about whoever stands above it.
                (false, "") if !known && !is_rule => UNNAMED.to_owned(),
                (false, "") => continue,
                (false, name) => name.to_owned(),
            };
            let space = if text.text.starts_with('#') {
                '\n'
            } else {
                ' '
            };
            text.text = format!("{heading}:{space}{}", text.text);
        }
        let mut char = self
            .owner(piece, owner)
            .map(|owner| called(owner).to_owned());
        if self
            .owner(piece, owner)
            .is_some_and(|owner| !self.may_name(owner))
        {
            // The words that bring it in still need the name.
            let macros = Macros {
                char: char.unwrap_or_default(),
                user: self.persona()?.name,
                turn_seed: self.story.turn_seed,
                chat_seed: self.story.roleplay.seed,
            };
            let words = &mut usage.words;
            for word in words.any.iter_mut().chain(&mut words.also) {
                *word = macros.expand(word.expose()).into();
            }
            // None would mean the speaker.
            char = Some("someone".to_owned());
        }
        let title = if known {
            piece.name.expose().as_str()
        } else {
            ""
        };
        Some(LorePiece {
            id: piece.id,
            title: title.to_owned(),
            texts,
            usage,
            importance: self.importance(piece),
            links: piece.links.clone(),
            char,
            spot: self.spot(piece, owner, places),
            now,
            fits: None,
        })
    }
}

/// The most places that are named as ways from here, and what they may cost.
const MOST_WAYS: usize = 8;
const WAYS_TOKENS: usize = 60;

/// When it is used in this story.
pub(super) fn usage_in<'a>(saved: &'a SavedRoleplay, piece: &'a Piece) -> &'a Usage {
    let mut adjusted = saved.adjusted.iter();
    let adjusted = adjusted.find(|adjusted| adjusted.piece == piece.id);
    let usage = adjusted.and_then(|adjusted| adjusted.usage.as_ref());
    usage.unwrap_or(&piece.usage)
}

/// The words that bring a piece in. Without any it comes in by its name.
///
/// Not if it was imported: there an entry without keys never comes in by itself,
/// and its name is often only a note for whoever wrote it.
pub(super) fn words_of(piece: &Piece, usage: &Usage) -> Triggers {
    let mut words = usage.words.clone();
    let name = piece.name.expose().trim();
    let has_none = words.any.is_empty() && words.also.is_empty();
    if has_none && piece.kept.expose().is_empty() && !name.is_empty() {
        words.any = vec![name.to_owned().into()];
        words.patterns = false;
        words.whole_words = true;
        words.exact_case = false;
    }
    words
}

/// What anyone may know of them. Of a single section only a title that the user wrote.
fn open_sections(piece: &Piece) -> Vec<Open> {
    let mut open: Vec<Open> = piece
        .sections
        .iter()
        .filter(|section| section.reader == Reader::Everyone)
        .filter(|section| !section.text.expose().trim().is_empty())
        .map(|section| Open {
            id: section.id,
            heading: one_line(section.title.expose()),
            text: section.text.expose().trim().to_owned(),
        })
        .collect();
    if let [only] = open.as_mut_slice()
        && (is_the_apps(&only.heading) || only.heading == one_line(called(piece)))
    {
        only.heading.clear();
    }
    open
}

/// Above what somebody's ties say. Tried on two large models: a memory of something newer
/// went first in 11 of 12 answers.
const TIES: &str = "What others are to {{char}}, as it was when the story began. Whatever has happened since counts more:";
const LIVES_AT: &str = "Lives at:";
const MOST_TIES: usize = 8;
/// For all whom one model writes together.
const TIES_TOKENS: usize = 150;
const LEAST_TIES_TOKENS: usize = 40;

/// Below a secret that an event will bring out. It would be no surprise if the replies had
/// hinted at it. Without this a small model gave away 1 of 4 when asked straight out.
const KEPT: &str = "Nobody here knows this, and {{char}} keeps it so: {{char}} plays along as who the others take them for, lies when it has to be, and lets nothing of it show, in no look, pause or thought that the reply tells. Asked about themselves, {{char}} tells what the others believe already.";
const CAME_OUT: &str = "This has come out: {{others}} know it by now. With them {{char}} does not hide or deny it any more. Whoever was not there does not know it yet.";
const CAME_OUT_TO_SOME: &str = "This has come out, and {{char}} does not deny it any more.";

/// How it stands with a section that an event brings out.
#[derive(Clone, Copy)]
enum Secret {
    Kept,
    /// With the event that did it.
    Out(Uuid),
}

/// Tried with small models. The first two belong together.
const SHOWS_SELDOM: &str = "Seldom seen, only when something really brings it out:";
const SHOWS_A_HINT: &str = "In everyday talk {{char}} is easy company, like most people. But when somebody does something that would bring it out, do not smooth it over: let it show in what {{char}} says, for a moment, and then let it pass. The rest of the time do not write about it at all, not even that it is hidden.";
const SHOWS_NOTICEABLY: &str = "This is one side of {{char}} among others. It colours some of what {{char}} says and does, and shows plainly when something brings it out. With people {{char}} loves it is softer.";
const SHOWS_STRONGLY: &str = "This is the first thing anybody notices about {{char}}. Show it clearly in nearly every reply, in what {{char}} says and does. With people {{char}} loves the softer side comes first, and only the edge of this is left.";

/// The name that prompts use.
pub(super) fn called(piece: &Piece) -> &str {
    let called = piece.voice.as_ref().map(|voice| voice.called.expose());
    called
        .filter(|called| !called.trim().is_empty())
        .unwrap_or(piece.name.expose())
}

/// Without blank ones and those that are the name itself.
fn nicknames(piece: &Piece) -> Vec<String> {
    let all = piece.nicknames.iter().map(|one| one_line(one.expose()));
    all.filter(|one| !one.is_empty() && one != called(piece))
        .collect()
}

/// Whether this section of the speaker's stands with the scenario or among the
/// messages.
fn is_among(piece: &Piece, section: &Section) -> bool {
    matches!(
        section.place.unwrap_or(piece.place),
        PromptPlace::Scenario | PromptPlace::AmongMessages { .. }
    )
}

/// Stands in for the name of a piece that this voice may not know. The same for
/// everything, because what it is can be the secret.
const UNNAMED: &str = "Something else";

/// Added to the app's own words, unless the text says where those belong.
fn beside_the_usual(text: String) -> String {
    if text.is_empty() || text.to_lowercase().contains("{{original}}") {
        return text;
    }
    format!("{{{{original}}}}\n\n{text}")
}

/// With a full stop if the user wrote none.
fn ended(text: &str) -> String {
    match text.chars().next_back() {
        None | Some('.' | '!' | '?' | '\u{2026}' | '\u{3002}') => text.to_owned(),
        Some(_) => format!("{text}."),
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests;
