//! The map of a story: its places, the ways between them, and who stands or
//! walks where, as far as one persona knows.
//!
//! Nothing of this is stored. It is worked out from the branch each time, so
//! rewinding undoes it, and the same story always gives the same map. It asks no
//! AI. The prompt takes who is on the way from here too, so that the map and the
//! characters say the same.
//!
//! What the persona does not know is left out, and so is every trace that there
//! is something to know: no empty name, no count, no way that leads nowhere.
//!
//! - A place piece is known from the start, unless it is a spoiler.
//! - A spoiler is known once a message that the persona was there for says its
//!   name, in the text or in the stamp. Its trigger words never count: that the
//!   "old mill" is the smugglers' den would be the secret itself. Until the
//!   persona has been there it has a name and nothing else.
//! - A stamp that fits no piece makes a loose place.
//! - Somebody stands where the persona last shared a message with them. Whoever
//!   they never met is absent.
//! - Somebody walks if the persona has read an open "Heading to", or knows a
//!   memory such as "Mara left for the harbour". They set out when the two part.
//!   Time is counted in messages of the story.

use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap, HashSet};

use inn_protocol::{
    BuiltInKind, KindRef, LedgerSettings, MapPlace, MapPoint, Piece, Present, Reader, SavedMessage,
    StoryMap,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::ledger::{Ledger, LedgerMessage, LedgerPerson, LedgerReader};
use crate::lore::calls;
use crate::random::Random;
use crate::text::find_word;
use crate::turns::name_words;
use crate::work::Work;
use crate::{Macros, private_debug, stamp};

mod ground;
mod words;

use ground::Ground;
use words::{bare, goes_to, main_part};

/// How many messages somebody stays where they went: this many, and up to
/// `STAY_MORE` more.
const STAY: usize = 4;
const STAY_MORE: usize = 8;

/// What a map is worked out from.
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MapQuestion {
    /// Whose map it is.
    pub persona: Uuid,
    /// As stored. With `everyone` it also shows those whom the persona cannot
    /// see.
    pub map: StoryMap,
    /// The cast and all personas.
    pub people: Vec<MapName>,
    /// All pieces of the story. Only places are used.
    pub pieces: Vec<Piece>,
    /// The branch, oldest first.
    pub messages: Vec<SavedMessage>,
    pub ledger: LedgerSettings,
    /// What the persona knows by heart: `known_to` of the memory. None in the
    /// browser of a player, who has none.
    #[serde(default)]
    pub memories: Vec<MapMemory>,
    /// For a player in a shared story: what the host sent of where people really
    /// are. It takes the place of what this browser could work out, because the
    /// secret lines are not here.
    #[serde(default)]
    pub told: Option<Vec<Whereabouts>>,
}

#[derive(Clone, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapName {
    pub id: Uuid,
    pub name: String,
}

/// A memory that somebody knows.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapMemory {
    pub id: String,
    /// In the wording that they know.
    pub text: String,
    /// Ids of the messages it came from.
    pub messages: Vec<String>,
}

/// Where somebody really is, for the other players while the host shows everyone.
/// No name, no line and no text. A place that is None is one that they do not
/// know.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Whereabouts {
    pub who: Uuid,
    #[ts(as = "Option<String>")]
    pub at: Option<MapPlace>,
    /// On the way there.
    pub to: Option<WayTo>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct WayTo {
    #[ts(as = "Option<String>")]
    pub place: Option<MapPlace>,
    /// The message after which they set out.
    pub since: Uuid,
    /// How many messages the way takes.
    pub takes: u32,
}

/// The map as it is shown.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct MapView {
    /// In the order in which the persona came to know them. Those that only
    /// "Show everyone" adds come last.
    pub places: Vec<ShownPlace>,
    /// Pairs of places, each once.
    pub ways: Vec<[MapPlace; 2]>,
    /// In the order of [`MapQuestion::people`].
    pub people: Vec<ShownPerson>,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct ShownPlace {
    pub id: MapPlace,
    pub name: String,
    pub known: MapKnown,
    /// Empty for a spoiler.
    pub summary: String,
    /// The sections for everyone. Empty for a spoiler that was only named.
    pub sections: Vec<MapText>,
    /// When the persona was last there.
    pub last_there: Option<MapMoment>,
}

/// How a place came onto the map.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum MapKnown {
    /// Only because the user chose to see everybody.
    Shown,
    /// A piece that is no secret, and that the persona has not met yet. The host
    /// of a shared story does not send it.
    Open,
    /// The persona has heard its name.
    Named,
    /// The persona was there.
    Visited,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapText {
    pub title: String,
    pub text: String,
}

/// A message, and the time that the story gave then. Empty if it gave none.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct MapMoment {
    pub message: Uuid,
    pub time: String,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct ShownPerson {
    pub id: Uuid,
    /// Where they stand. None while they walk, and if no place is known.
    pub at: Option<MapPlace>,
    pub walk: Option<Walk>,
    /// They are where the persona is, or was when it last was in a scene.
    pub here: bool,
    /// The persona did not see them get where they are now: say "said to be".
    pub said: Option<Said>,
    /// When the persona last saw them. None for somebody they only heard of, whom
    /// "Show everyone" can show.
    pub seen: Option<LastSeen>,
    /// The persona does not know that they are there. Only with "Show everyone".
    pub shown: bool,
    /// They are "somewhere you don't know". Only with `shown`.
    pub somewhere: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Walk {
    pub from: Option<MapPlace>,
    pub to: MapPlace,
    /// The way on the map.
    pub points: Vec<MapPoint>,
    /// How many messages of the way are behind them. At least one, and fewer than
    /// `takes`.
    pub begun: u32,
    pub takes: u32,
}

/// Where somebody was when the persona last saw them.
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct LastSeen {
    pub place: Option<MapPlace>,
    /// The place in the stamp's own words, as in "The inn, upstairs".
    pub stamp: String,
    pub moment: MapMoment,
}

/// How the persona knows that somebody left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Said {
    /// From the Ledger's line in this message.
    Message(Uuid),
    /// From the memory with this id.
    Memory(String),
}

private_debug!(
    MapQuestion,
    MapName,
    MapMemory,
    Whereabouts,
    WayTo,
    MapView,
    ShownPlace,
    MapText,
    MapMoment,
    ShownPerson,
    Walk,
    LastSeen,
);

/// A place on the map while it is being worked out.
struct Found<'a> {
    id: MapPlace,
    name: String,
    /// None for a loose one.
    piece: Option<&'a Piece>,
    known: MapKnown,
    /// A stamp named it, not only a line of the Ledger.
    stamped: bool,
    /// The words it was first found by.
    words: String,
    last_there: Option<MapMoment>,
}

/// The places that one reader knows.
struct Atlas<'a> {
    /// By id. Without spoilers that the reader has not heard of there is still
    /// every one here: only `found` is what they know.
    pieces: Vec<&'a Piece>,
    /// Their names, without articles.
    names: Vec<String>,
    found: Vec<Found<'a>>,
    /// Which piece a place in words belongs to. The same stamp comes back often.
    fits: HashMap<String, Option<usize>>,
    macros: Macros,
    work: Work,
    knows_all: bool,
}

impl<'a> Atlas<'a> {
    fn new(pieces: &'a [Piece], persona: &str, knows_all: bool) -> Self {
        let is_place = |piece: &&Piece| {
            piece.kind == KindRef::BuiltIn(BuiltInKind::Place) && piece.usage.enabled
        };
        let mut pieces: Vec<&Piece> = pieces.iter().filter(is_place).collect();
        // Whatever order the app loaded them in.
        pieces.sort_unstable_by_key(|piece| piece.id);
        pieces.dedup_by_key(|piece| piece.id);
        let names = pieces.iter().map(|piece| bare(piece.name.expose()));
        let mut atlas = Self {
            names: names.collect(),
            found: Vec::new(),
            fits: HashMap::new(),
            macros: Macros {
                char: String::new(),
                user: persona.to_owned(),
                turn_seed: 0,
                chat_seed: 0,
            },
            work: Work::new(),
            pieces,
            knows_all,
        };
        for at in 0..atlas.pieces.len() {
            if knows_all || !atlas.pieces[at].spoiler {
                atlas.add_piece(at, MapKnown::Open);
            }
        }
        atlas
    }

    fn macros(&self, piece: &Piece) -> Macros {
        Macros {
            char: piece.name.expose().clone(),
            ..self.macros.clone()
        }
    }

    fn position(&self, id: &MapPlace) -> Option<usize> {
        self.found.iter().position(|found| found.id == *id)
    }

    fn add(&mut self, place: Found<'a>) -> usize {
        if let Some(at) = self.position(&place.id) {
            let found = &mut self.found[at];
            found.known = found.known.max(place.known);
            return at;
        }
        self.found.push(place);
        self.found.len() - 1
    }

    fn add_piece(&mut self, at: usize, known: MapKnown) -> usize {
        let piece = self.pieces[at];
        self.add(Found {
            id: MapPlace::Piece(piece.id),
            name: piece.name.expose().clone(),
            piece: Some(piece),
            known,
            stamped: false,
            words: String::new(),
            last_there: None,
        })
    }

    /// The piece that a place in words belongs to: the one with the longest name
    /// in it, or else the first that a trigger word calls.
    fn fit(&mut self, place: &str) -> Option<usize> {
        if let Some(fit) = self.fits.get(place) {
            return *fit;
        }
        let small = place.to_lowercase();
        let named = (0..self.pieces.len())
            .filter(|&at| find_word(&small, &self.names[at]).is_some())
            .max_by_key(|&at| (self.names[at].chars().count(), Reverse(at)));
        let fit = named.or_else(|| {
            (0..self.pieces.len())
                .filter(|&at| self.knows_all || !self.pieces[at].spoiler)
                .find(|&at| {
                    let piece = self.pieces[at];
                    calls(&piece.usage.words, &self.macros(piece), place, &self.work)
                })
        });
        self.fits.insert(place.to_owned(), fit);
        fit
    }

    fn loose(place: &str) -> Option<MapPlace> {
        let small = bare(main_part(place));
        (!small.is_empty()).then(|| MapPlace::Loose(small.into()))
    }

    /// The place that these words stand for. It is on the map from now on.
    fn at(&mut self, place: &str, known: MapKnown) -> Option<usize> {
        if let Some(piece) = self.fit(place) {
            return Some(self.add_piece(piece, known));
        }
        Some(self.add(Found {
            id: Self::loose(place)?,
            name: main_part(place).to_owned(),
            piece: None,
            known,
            stamped: false,
            words: place.to_owned(),
            last_there: None,
        }))
    }

    /// The reader reads or hears this.
    fn hear(&mut self, text: &str) {
        let small = text.to_lowercase();
        for at in 0..self.pieces.len() {
            if find_word(&small, &self.names[at]).is_some() {
                self.add_piece(at, MapKnown::Named);
            }
        }
    }

    /// The place on this map that a stamp means, without adding any.
    fn look(&mut self, stamp: &str) -> Option<usize> {
        match self.fit(stamp) {
            Some(piece) => self.position(&MapPlace::Piece(self.pieces[piece].id)),
            None => self.position(&Self::loose(stamp)?),
        }
    }

    /// Where on this map a place of the whole truth is. None if it is a spoiler
    /// that this reader has not heard of. A loose one is added.
    fn true_place(&mut self, truth: &Found<'a>) -> Option<usize> {
        let same = self.position(&truth.id);
        if same.is_some() || truth.piece.is_some() {
            return same;
        }
        self.at(&truth.words, MapKnown::Shown)
    }

    /// Whether this place may say more than its name.
    fn is_open(found: &Found) -> bool {
        let is_spoiler = found.piece.is_some_and(|piece| piece.spoiler);
        !is_spoiler || found.known == MapKnown::Visited
    }

    /// The ways that the pieces themselves tell of.
    fn links(&self) -> Vec<(usize, usize)> {
        let open = || {
            let found = self.found.iter().enumerate();
            found.filter(|(_, found)| self.knows_all || Self::is_open(found))
        };
        let pieces: HashMap<Uuid, usize> = open()
            .filter_map(|(at, found)| Some((found.piece?.id, at)))
            .collect();
        let links = open().filter_map(|(at, found)| Some((at, &found.piece?.links)));
        links
            .flat_map(|(from, links)| links.iter().map(move |to| (from, to)))
            .filter_map(|(from, to)| Some((from, *pieces.get(to)?)))
            .filter(|(from, to)| from != to)
            .map(|(from, to)| (from.min(to), from.max(to)))
            .collect()
    }

    fn shown(&self, found: &Found) -> ShownPlace {
        let mut place = ShownPlace {
            id: found.id.clone(),
            name: found.name.clone(),
            known: found.known,
            summary: String::new(),
            sections: Vec::new(),
            last_there: found.last_there.clone(),
        };
        let Some(piece) = found.piece.filter(|_| Self::is_open(found)) else {
            return place;
        };
        let macros = self.macros(piece);
        if !piece.spoiler {
            place.summary = macros.expand(piece.summary.expose());
        }
        let sections = piece.sections.iter();
        place.sections = sections
            .filter(|section| section.reader == Reader::Everyone)
            .map(|section| MapText {
                title: macros.expand(section.title.expose()),
                text: macros.expand(section.text.expose()),
            })
            .filter(|section| !section.text.trim().is_empty())
            .collect();
        place
    }
}

/// When and where a reader last saw somebody.
struct Seen {
    place: Option<usize>,
    stamp: String,
    moment: MapMoment,
    /// The position of the message.
    at: usize,
    /// Since this position the reader has not lost sight of them.
    together: usize,
}

/// Somebody is said to go somewhere.
struct Leaves {
    /// The position after which they are on the way.
    since: usize,
    /// None if they do not go on.
    to: Option<usize>,
    /// What chance is drawn from.
    message: Uuid,
    said: Said,
}

/// Where somebody is by now.
#[derive(Clone, PartialEq)]
enum Stand {
    At(Option<usize>),
    Way {
        from: Option<usize>,
        to: usize,
        /// The position after which they set out.
        since: usize,
        begun: u32,
        takes: u32,
    },
}

impl Stand {
    /// The nearest place, for whoever stops.
    fn place(&self) -> Option<usize> {
        match *self {
            Self::At(place) => place,
            Self::Way {
                from, begun, takes, ..
            } if begun * 2 < takes => from,
            Self::Way { to, .. } => Some(to),
        }
    }
}

struct Person {
    seen: Seen,
    stand: Stand,
    said: Option<Said>,
}

impl Person {
    /// The stamp's words, while they are still where they were last seen.
    fn stamp_here(&self) -> Option<&str> {
        let stays = self.stand == Stand::At(self.seen.place);
        stays.then_some(self.seen.stamp.as_str())
    }
}

/// What a map needs besides the Ledger, which holds the messages.
struct Sources<'a> {
    map: &'a StoryMap,
    pieces: &'a [Piece],
    people: &'a [MapName],
    memories: &'a [MapMemory],
}

/// The story as one reader knows it.
struct Chart<'a> {
    atlas: Atlas<'a>,
    ways: BTreeSet<(usize, usize)>,
    ground: Ground,
    people: HashMap<Uuid, Person>,
    /// Those whose name the reader has heard.
    heard: HashSet<Uuid>,
    /// The position of the last message that the reader was there for.
    now: Option<usize>,
}

/// Who can be seen in a message. In an imported chat that is only known of
/// whoever speaks: to name the others would tell of somebody not met yet.
fn is_seen(message: &LedgerMessage, who: Uuid) -> bool {
    message.speaker == Some(who)
        || matches!(&message.present, Present::Known(ids) if ids.contains(&who))
}

/// Counts the messages of the story.
struct Clock(Vec<u32>);

impl Clock {
    fn new(messages: &[LedgerMessage]) -> Self {
        let mut count = 0;
        let counts = messages.iter().map(|message| {
            count += u32::from(message.is_story());
            count
        });
        Self(counts.collect())
    }

    /// How many come after `since`, up to and with `until`.
    fn between(&self, since: usize, until: usize) -> u32 {
        self.0[until].saturating_sub(self.0[since])
    }

    /// The first position at which `count` have come after `since`.
    fn after(&self, since: usize, count: u32) -> usize {
        self.0.partition_point(|n| *n < self.0[since] + count)
    }
}

/// How long the way is, in messages. Without a place to start from it is short.
fn way(ground: &Ground, atlas: &Atlas, from: Option<usize>, to: usize) -> u32 {
    let route = from.and_then(|from| ground.route(&atlas.found[from].id, &atlas.found[to].id));
    route.map_or(1, |route| route.messages.max(1))
}

impl<'a> Chart<'a> {
    fn new(ledger: &Ledger, sources: &Sources<'a>, reader: LedgerReader) -> Self {
        let messages = ledger.messages();
        let own = match reader {
            LedgerReader::Character(id) => Some(id),
            LedgerReader::Narrator => None,
        };
        let reads = |message: &LedgerMessage| own.is_none_or(|id| message.was_there(id));
        let user = sources.people.iter().find(|person| Some(person.id) == own);
        let user = user.map_or("", |person| person.name.as_str());
        let mut atlas = Atlas::new(sources.pieces, user, own.is_none());
        let names: Vec<(Uuid, Vec<String>)> = sources
            .people
            .iter()
            .map(|person| {
                let words = name_words(&person.name).map(str::to_lowercase);
                let whole = std::iter::once(person.name.to_lowercase());
                (person.id, whole.chain(words).collect())
            })
            .collect();

        let mut ways = BTreeSet::new();
        let mut seen: HashMap<Uuid, Seen> = HashMap::new();
        let mut leaves: HashMap<Uuid, Vec<Leaves>> = HashMap::new();
        let mut heard = HashSet::new();
        let mut notes = ledger.headings(reader).into_iter().peekable();
        // Where the reader was last. A way comes from going, not from hearing.
        let mut last: Option<usize> = None;
        let mut now = None;
        let (mut place, mut time) = (String::new(), String::new());
        for (at, message) in messages.iter().enumerate() {
            let Some(text) = message.story() else {
                continue;
            };
            let stamp = message.stamp.as_ref();
            if let Some(stamp) = stamp.filter(|stamp| stamp::is_valid(stamp)) {
                // A stamp that leaves one of the two out says nothing about it.
                for (now, new) in [(&mut place, &stamp.place), (&mut time, &stamp.time)] {
                    if !new.expose().is_empty() {
                        now.clone_from(new.expose());
                    }
                }
            }
            if !reads(message) {
                continue;
            }
            let moment = MapMoment {
                message: message.id,
                time: time.clone(),
            };
            if own.is_some() {
                atlas.hear(&text);
                atlas.hear(&place);
                let small = text.to_lowercase();
                let named = names.iter().filter(|(_, names)| {
                    names.iter().any(|name| find_word(&small, name).is_some())
                });
                heard.extend(named.map(|(id, _)| *id));
            }
            // Whoever comes in sees where they are, also if the story went there
            // without them.
            let here = atlas.at(&place, MapKnown::Visited);
            if let Some(here) = here {
                atlas.found[here].stamped = true;
                atlas.found[here].last_there = Some(moment.clone());
                if let Some(from) = last.replace(here).filter(|from| *from != here) {
                    ways.insert((from.min(here), from.max(here)));
                }
            }
            for person in sources.people {
                if !is_seen(message, person.id) && own != Some(person.id) {
                    continue;
                }
                let before = seen.get(&person.id);
                let before = before.filter(|before| Some(before.at) == now);
                let together = before.map_or(at, |before| before.together);
                seen.insert(
                    person.id,
                    Seen {
                        place: here,
                        stamp: place.clone(),
                        moment: moment.clone(),
                        at,
                        together,
                    },
                );
            }
            now = Some(at);
            while let Some(note) = notes.next_if(|note| note.at <= at) {
                let to = note.to.and_then(|to| atlas.at(to, MapKnown::Named));
                leaves.entry(note.whose).or_default().push(Leaves {
                    since: note.at,
                    to,
                    message: message.id,
                    said: Said::Message(message.id),
                });
            }
        }
        ways.extend(atlas.links());

        let ids = |at: usize| atlas.found[at].id.clone();
        let places: Vec<MapPlace> = (0..atlas.found.len()).map(ids).collect();
        let pairs: Vec<[MapPlace; 2]> = ways.iter().map(|&(a, b)| [ids(a), ids(b)]).collect();
        let mut chart = Self {
            ground: ground::draw(sources.map, &places, &pairs),
            atlas,
            ways,
            people: HashMap::new(),
            heard,
            now,
        };
        if own.is_some() {
            chart.remember(messages, sources, &seen, &mut leaves);
        }
        let clock = Clock::new(messages);
        for (who, seen) in seen {
            let leaves = leaves.remove(&who).unwrap_or_default();
            let person = chart.follow(who, seen, leaves, sources.map, &clock);
            chart.people.insert(who, person);
        }
        chart
    }

    /// Adds what memories say of somebody who left after the reader last saw them.
    fn remember(
        &self,
        messages: &[LedgerMessage],
        sources: &Sources,
        seen: &HashMap<Uuid, Seen>,
        leaves: &mut HashMap<Uuid, Vec<Leaves>>,
    ) {
        if sources.memories.is_empty() {
            return;
        }
        let positions: HashMap<String, usize> = messages
            .iter()
            .enumerate()
            .filter(|(_, message)| message.is_story())
            .map(|(at, message)| (message.id.to_string(), at))
            .collect();
        for memory in sources.memories {
            // One that no message carries has no time, so nobody knows whether it is
            // newer than what the reader saw.
            let from = memory.messages.iter();
            let Some(since) = from.filter_map(|id| positions.get(id)).max() else {
                continue;
            };
            for person in sources.people {
                if !seen.get(&person.id).is_some_and(|seen| seen.at <= *since) {
                    continue;
                }
                let is_other = |other: &&MapName| other.id != person.id;
                let others = || sources.people.iter().filter(is_other);
                // Two people with the same name cannot be told apart.
                let is_own = |name: &&str| {
                    let small = name.to_lowercase();
                    !others().any(|other| find_word(&other.name.to_lowercase(), &small).is_some())
                };
                let name = std::iter::once(person.name.as_str());
                let mut names = name.chain(name_words(&person.name)).filter(is_own);
                let Some(to) = names.find_map(|name| self.goal(&memory.text, name)) else {
                    continue;
                };
                let leaves = leaves.entry(person.id).or_default();
                // Before a line of the same message, which is the plainer of the two.
                let at = leaves.partition_point(|leaves| leaves.since < *since);
                leaves.insert(
                    at,
                    Leaves {
                        since: *since,
                        to: Some(to),
                        message: messages[*since].id,
                        said: Said::Memory(memory.id.clone()),
                    },
                );
            }
        }
    }

    /// The known place that this memory says somebody went to.
    fn goal(&self, text: &str, who: &str) -> Option<usize> {
        let found = self.atlas.found.iter().enumerate();
        let goals = found.filter(|(_, found)| goes_to(text, &found.name, who));
        let goal = goals.max_by_key(|(at, found)| (found.name.chars().count(), Reverse(*at)));
        goal.map(|(at, _)| at)
    }

    /// Follows somebody from where they were last seen to where they are now.
    fn follow(
        &self,
        who: Uuid,
        seen: Seen,
        leaves: Vec<Leaves>,
        map: &StoryMap,
        clock: &Clock,
    ) -> Person {
        // What was said before the two last met is settled. The rest begins when
        // they part.
        let (mut before, after): (Vec<Leaves>, Vec<Leaves>) = leaves
            .into_iter()
            .filter(|one| match one.said {
                Said::Message(_) => one.since >= seen.together,
                Said::Memory(_) => one.since >= seen.at,
            })
            .partition(|one| one.since <= seen.at);
        let first = before.pop().map(|one| Leaves {
            since: seen.at,
            ..one
        });
        let mut stand = Stand::At(seen.place);
        let mut now: Option<(Leaves, Option<usize>)> = None;
        let mut said = None;
        for one in first.into_iter().chain(after) {
            if let Some((leaves, from)) = &now {
                stand = self.stand(who, *from, leaves, map, clock, one.since);
                let to = match stand {
                    Stand::At(at) => at,
                    Stand::Way { to, .. } => Some(to),
                };
                // Said twice, it is still the same walk.
                if one.to.is_some() && leaves.to == one.to && to == one.to {
                    continue;
                }
            }
            let from = stand.place();
            if from != seen.place {
                said = now.take().map(|(leaves, _)| leaves.said).or(said);
            }
            stand = Stand::At(from);
            now = Some((one, from));
        }
        if let Some((leaves, from)) = now {
            let end = clock.0.len() - 1;
            stand = self.stand(who, from, &leaves, map, clock, end);
            if stand != Stand::At(from) {
                said = Some(leaves.said);
            }
        }
        let said = said.filter(|_| stand != Stand::At(seen.place));
        Person { seen, stand, said }
    }

    /// Where somebody is at the message `until` who set out from `from`.
    fn stand(
        &self,
        who: Uuid,
        from: Option<usize>,
        leaves: &Leaves,
        map: &StoryMap,
        clock: &Clock,
        until: usize,
    ) -> Stand {
        let Some(to) = leaves.to.filter(|to| Some(*to) != from) else {
            return Stand::At(from);
        };
        let gone = clock.between(leaves.since, until);
        let step = |from, to, since, gone: u32, takes| match gone {
            0 => Stand::At(from),
            _ if gone >= takes => Stand::At(Some(to)),
            begun => Stand::Way {
                from,
                to,
                since,
                begun,
                takes,
            },
        };
        let takes = way(&self.ground, &self.atlas, from, to);
        let lot = format!("{}:{who}", leaves.message);
        let stay = STAY + Random::from_text(map.seed, &lot).below(STAY_MORE + 1);
        let away = takes + stay as u32;
        let home = map.homes.iter().find(|home| home.who == who);
        // A home that the reader has not heard of is not given away.
        let home = home.and_then(|home| self.atlas.position(&home.place));
        match home.filter(|home| *home != to && gone > away) {
            None => step(from, to, leaves.since, gone, takes),
            Some(home) => {
                let takes = way(&self.ground, &self.atlas, Some(to), home);
                let since = clock.after(leaves.since, away);
                step(Some(to), home, since, gone - away, takes)
            }
        }
    }
}

/// Where somebody is, whatever the persona knows. With places of the persona's
/// map: None is one that they do not know.
struct Real {
    who: Uuid,
    at: Option<usize>,
    /// The goal, how much of the way is done, and how much it is.
    way: Option<(Option<usize>, u32, u32)>,
}

impl MapQuestion {
    fn sources(&self) -> Sources<'_> {
        Sources {
            map: &self.map,
            pieces: &self.pieces,
            people: &self.people,
            memories: &self.memories,
        }
    }

    fn open_ledger(&self) -> Ledger {
        let mut ledger = Ledger::new(self.ledger.clone());
        ledger.set_chat(0, self.messages.iter().map(Into::into).collect());
        ledger
    }

    /// The map as this persona knows it, and with "Show everyone" also where the
    /// others are.
    pub fn view(&self) -> MapView {
        let ledger = self.open_ledger();
        let sources = self.sources();
        let mut chart = Chart::new(&ledger, &sources, LedgerReader::Character(self.persona));
        let real = match &self.told {
            _ if !self.map.everyone => Vec::new(),
            Some(told) => read_told(&chart, told, ledger.messages()),
            None => {
                let truth = Chart::new(&ledger, &sources, LedgerReader::Narrator);
                let mut real = Vec::new();
                for person in &self.people {
                    // Somebody whom the persona has not heard of is still a secret.
                    let is_known =
                        chart.people.contains_key(&person.id) || chart.heard.contains(&person.id);
                    if let Some(there) = truth.people.get(&person.id).filter(|_| is_known) {
                        let (at, way) = match there.stand {
                            // The story has named no place yet.
                            Stand::At(None) => continue,
                            Stand::At(Some(at)) => {
                                // A spoiler can stand on the persona's map under the words
                                // of the stamp.
                                let stamp = there.stamp_here();
                                let same = stamp.and_then(|stamp| chart.atlas.look(stamp));
                                let place =
                                    same.or_else(|| chart.atlas.true_place(&truth.atlas.found[at]));
                                (place, None)
                            }
                            Stand::Way {
                                from,
                                to,
                                begun,
                                takes,
                                ..
                            } => {
                                let mut place =
                                    |at: usize| chart.atlas.true_place(&truth.atlas.found[at]);
                                (from.and_then(&mut place), Some((place(to), begun, takes)))
                            }
                        };
                        let who = person.id;
                        real.push(Real { who, at, way });
                    }
                }
                real
            }
        };
        let last = ledger.messages().iter().rposition(LedgerMessage::is_story);
        // Places may have come with it.
        let id_of = |at: usize| chart.atlas.found[at].id.clone();
        let ids: Vec<MapPlace> = (0..chart.atlas.found.len()).map(id_of).collect();
        let ways: Vec<[MapPlace; 2]> = chart
            .ways
            .iter()
            .map(|&(from, to)| [id_of(from), id_of(to)])
            .collect();
        let ground = ground::draw(&self.map, &ids, &ways);
        let walk = |from: Option<usize>, to: usize, begun, takes| {
            let from = from.map(id_of);
            let to = id_of(to);
            let route = from.as_ref().and_then(|from| ground.route(from, &to));
            Walk {
                points: route.map_or(Vec::new(), |route| route.points),
                from,
                to,
                begun,
                takes,
            }
        };
        let people = self.people.iter().filter_map(|person| {
            let known = chart.people.get(&person.id);
            let real = real.iter().find(|real| real.who == person.id);
            let is_here = known.is_some_and(|known| {
                Some(known.seen.at) == chart.now && known.stand == Stand::At(known.seen.place)
            });
            let known_way = |known: &Person| match known.stand {
                Stand::At(at) => (at, None),
                Stand::Way {
                    from,
                    to,
                    begun,
                    takes,
                    ..
                } => (from, Some((Some(to), begun, takes))),
            };
            // Only where it differs from what the persona knows, and not for somebody
            // whom it sees: what the host sent can be older than that.
            let is_in_scene = is_here && chart.now == last;
            let real = real.filter(|real| {
                !is_in_scene && known.is_none_or(|known| known_way(known) != (real.at, real.way))
            });
            let (at, way) = match (real, known) {
                (Some(real), _) => (real.at, real.way),
                (None, Some(known)) => known_way(known),
                (None, None) => return None,
            };
            let (at, walk, somewhere) = match way {
                None => (at.map(id_of), None, real.is_some() && at.is_none()),
                // Half a way would tell where the rest of it leads.
                Some((Some(to), begun, takes)) if at.is_some() || real.is_none() => {
                    (None, Some(walk(at, to, begun, takes)), false)
                }
                Some(_) => (None, None, true),
            };
            Some(ShownPerson {
                id: person.id,
                at,
                walk,
                here: is_here && real.is_none(),
                said: known
                    .and_then(|known| known.said.clone())
                    .filter(|_| real.is_none()),
                seen: known.map(|known| LastSeen {
                    place: known.seen.place.map(id_of),
                    stamp: known.seen.stamp.clone(),
                    moment: known.seen.moment.clone(),
                }),
                shown: real.is_some(),
                somewhere,
            })
        });
        MapView {
            people: people.collect(),
            places: chart
                .atlas
                .found
                .iter()
                .map(|found| chart.atlas.shown(found))
                .collect(),
            ways,
        }
    }

    /// Where everybody really is, for the record that the host of a shared story
    /// sends while everyone is shown. `personas` are all that play in it.
    ///
    /// It holds only people whom one of them has met, and only places that one of
    /// them has heard of or that a stamp names. Give the shared ids to what it
    /// returns before it leaves.
    pub fn whereabouts(&self, personas: &[Uuid]) -> Vec<Whereabouts> {
        let ledger = self.open_ledger();
        let sources = Sources {
            memories: &[],
            ..self.sources()
        };
        let truth = Chart::new(&ledger, &sources, LedgerReader::Narrator);
        let readers = personas.iter().copied().map(LedgerReader::Character);
        let mut charts: Vec<Chart> = readers
            .map(|reader| Chart::new(&ledger, &sources, reader))
            .collect();
        // The stamps are in the shared story too.
        let stamped: HashMap<Uuid, MapPlace> = truth
            .people
            .iter()
            .filter_map(|(who, there)| {
                let stamp = there.stamp_here()?;
                let place = charts.iter_mut().find_map(|chart| {
                    let at = chart.atlas.look(stamp)?;
                    let found = &chart.atlas.found[at];
                    (found.known >= MapKnown::Named).then(|| found.id.clone())
                });
                Some((*who, place?))
            })
            .collect();
        let place = |at: usize| {
            let found = &truth.atlas.found[at];
            let is_known = charts.iter().any(|chart| {
                let known = chart.atlas.position(&found.id);
                known.is_some_and(|at| chart.atlas.found[at].known >= MapKnown::Named)
            });
            let is_open = found.piece.is_none() && found.stamped;
            (is_known || is_open).then(|| found.id.clone())
        };
        let is_met = |who: &Uuid| charts.iter().any(|chart| chart.people.contains_key(who));
        let people = self.people.iter().map(|person| person.id).filter(is_met);
        let people = people.filter_map(|who| {
            let (at, to) = match truth.people.get(&who)?.stand {
                Stand::At(at) => (stamped.get(&who).cloned().or(place(at?)), None),
                Stand::Way {
                    from,
                    to,
                    since,
                    takes,
                    ..
                } => {
                    let to = WayTo {
                        place: place(to),
                        since: ledger.messages()[since].id,
                        takes,
                    };
                    (from.and_then(place), Some(to))
                }
            };
            Some(Whereabouts { who, at, to })
        });
        people.collect()
    }
}

/// What the host sent, on this persona's map.
fn read_told(chart: &Chart, told: &[Whereabouts], messages: &[LedgerMessage]) -> Vec<Real> {
    let clock = Clock::new(messages);
    let is_known = |who: &Uuid| chart.people.contains_key(who) || chart.heard.contains(who);
    let place = |place: &Option<MapPlace>| chart.atlas.position(place.as_ref()?);
    told.iter()
        .filter(|one| is_known(&one.who))
        .map(|one| {
            let way = one.to.as_ref().and_then(|to| {
                let since = messages.iter().position(|m| m.id == to.since)?;
                Some((to, clock.between(since, messages.len() - 1)))
            });
            let (at, way) = match way {
                None => (place(&one.at), None),
                Some((_, 0)) => (place(&one.at), None),
                Some((to, gone)) if gone >= to.takes => (place(&to.place), None),
                Some((to, gone)) => (place(&one.at), Some((place(&to.place), gone, to.takes))),
            };
            Real {
                who: one.who,
                at,
                way,
            }
        })
        .collect()
}

/// What the prompt needs so that a character knows of others on the way.
#[derive(Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LedgerMap {
    pub map: StoryMap,
    /// All pieces of the story. Only places are used.
    pub pieces: Vec<Piece>,
}

private_debug!(LedgerMap);

/// For each person on the way or already gone there, what a reader is told in
/// place of the bare line: "on the way to the harbour". The same as on the map
/// that is worked out for this reader, except that memories stand in the prompt
/// themselves.
///
/// "Show everyone" changes nothing here.
pub(crate) fn whereabouts_told(
    ledger: &Ledger,
    map: &LedgerMap,
    people: &[LedgerPerson],
    reader: LedgerReader,
) -> HashMap<Uuid, String> {
    let names: Vec<MapName> = people
        .iter()
        .map(|person| MapName {
            id: person.id,
            name: person.name.clone(),
        })
        .collect();
    let sources = Sources {
        map: &map.map,
        pieces: &map.pieces,
        people: &names,
        memories: &[],
    };
    let chart = Chart::new(ledger, &sources, reader);
    let name = |at: usize| chart.atlas.found[at].name.as_str();
    let told = chart.people.iter().filter_map(|(who, person)| {
        person.said.as_ref()?;
        let told = match person.stand {
            Stand::At(at) => format!("at {} by now", name(at?)),
            Stand::Way { to, .. } => format!("on the way to {}", name(to)),
        };
        Some((*who, told))
    });
    told.collect()
}

#[cfg(test)]
mod tests;
