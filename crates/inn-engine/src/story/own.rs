//! A story's own versions of its pieces: which of them hold on a branch, and what
//! may be written.
//!
//! Everybody who needs the characters, personas or lore of a story takes them from
//! [`pieces_here`]. Nobody looks for versions themselves, or a secret, an age or a
//! change would count in one place and not in another. What the story sets in
//! `adjusted` counts on top, as before.

use std::collections::{BTreeMap, HashMap, HashSet};

use inn_protocol::{
    Audience, Book, ClosePerson, GoneSection, MessageReader, OWN_LIMITS, OwnBy, OwnContent,
    OwnKind, OwnPiece, OwnState, Piece, PlayerLimit, Presence, Present, Private, Reader,
    SavedMessage, SavedRoleplay, Section, ShortForm, Speaker, Start, StoryPart, StoryProblem,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ts_rs::TS;
use uuid::Uuid;

use super::scene::{StoryBook, called};
use super::since::{added_lines, is_update};
use crate::macros::without_notes;
use crate::private_debug;

/// A story with the originals of its pieces and all its versions of them.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct WithOwn {
    pub roleplay: SavedRoleplay,
    /// The branch it is about, the oldest message first.
    pub branch: Vec<BranchStep>,
    /// The originals that are still there: the cast, the personas, and every
    /// character that a version names in `same_as`.
    pub characters: Vec<Piece>,
    /// The lorebooks of the roleplay, of the characters and of those in the versions.
    pub books: Vec<StoryBook>,
    pub own: Vec<OwnPiece>,
    /// For something that leaves the story, such as a share. An original below 18
    /// then counts over a version that is older.
    pub giving: bool,
}

/// What of a message decides whether a version holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct BranchStep {
    pub id: Uuid,
    pub revision: u32,
    pub hidden: bool,
}

/// The pieces of a story as they are at the end of one branch.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct PiecesHere {
    /// With one entry for two members of the cast who are the same. Only to read:
    /// what is saved goes on naming both.
    pub roleplay: SavedRoleplay,
    /// The cast and the personas.
    pub characters: Vec<Piece>,
    /// Lore that is only in this story is in a book with the id of the story. A book
    /// that was deleted is here with its id and no name.
    pub books: Vec<StoryBook>,
    /// Pieces that are not here, because they are another. Messages, memories and
    /// maps can still name them.
    pub same: Vec<Same>,
    /// Which version each piece comes from. The others are the originals.
    pub holding: Vec<Holding>,
    /// Short forms of sections as they are here. Never of something that is `giving`.
    pub short: Vec<ShortHere>,
}

/// What an AI can be sent in place of a section when room is tight.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct ShortHere {
    pub piece: Uuid,
    pub section: Uuid,
    #[ts(as = "String")]
    pub text: Private<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Same {
    pub piece: Uuid,
    /// Never one that is itself another.
    pub is: Uuid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Holding {
    pub piece: Uuid,
    pub version: Uuid,
}

private_debug!(WithOwn, PiecesHere, ShortHere);

fn holds(own: &OwnPiece) -> bool {
    own.state == OwnState::Holds
}

/// The versions that can hold on one branch, for each piece the best first.
struct Ranked<'a>(BTreeMap<Uuid, Vec<&'a OwnPiece>>);

impl<'a> Ranked<'a> {
    /// `step` gives the place of a message on the branch, from 1, and what became of
    /// it. None if it is not on the branch.
    fn new(own: &'a [OwnPiece], step: impl Fn(Uuid) -> Option<(usize, BranchStep)>) -> Self {
        let mut found: BTreeMap<Uuid, Vec<(usize, &OwnPiece)>> = BTreeMap::new();
        for version in own.iter().filter(|one| holds(one) && one.short().is_none()) {
            let since = match version.from {
                None => Some(0),
                Some(from) => step(from).map(|(place, _)| place),
            };
            let stands = version.because.iter().all(|one| {
                step(one.message)
                    .is_some_and(|(_, now)| !now.hidden && now.revision == one.revision)
            });
            if let (Some(since), true) = (since, stands) {
                found
                    .entry(version.piece)
                    .or_default()
                    .push((since, version));
            }
        }
        let best_first = |mut all: Vec<(usize, &'a OwnPiece)>| {
            all.sort_by_key(|(since, one)| std::cmp::Reverse((*since, one.turn, one.id)));
            all.into_iter().map(|(_, one)| one).collect()
        };
        let ranked = found.into_iter();
        Self(ranked.map(|(id, all)| (id, best_first(all))).collect())
    }

    fn on(own: &'a [OwnPiece], branch: &[BranchStep]) -> Self {
        let steps: HashMap<Uuid, (usize, BranchStep)> = branch
            .iter()
            .enumerate()
            .map(|(at, step)| (step.id, (at + 1, *step)))
            .collect();
        Self::new(own, |id| steps.get(&id).copied())
    }

    /// The versions from the one that holds down.
    fn of(&self, piece: Uuid) -> &[&'a OwnPiece] {
        self.0.get(&piece).map_or(&[], Vec::as_slice)
    }

    fn holding(&self, piece: Uuid) -> Option<&'a OwnPiece> {
        self.of(piece).first().copied()
    }

    /// Leaves out every version that says that a piece is another where that cannot
    /// be: the other is gone, or a persona, or they name each other in a ring. What
    /// held before then holds again. Two devices can write such a thing.
    fn settle(&mut self, story: &WithOwn) {
        let personas: HashSet<Uuid> = story.roleplay.personas.iter().map(|one| one.id).collect();
        let cast: HashSet<Uuid> = story.roleplay.cast.iter().map(|one| one.piece).collect();
        let people: HashSet<Uuid> = story.characters.iter().map(|one| one.id).collect();
        let lore = story.books.iter().flat_map(|book| &book.pieces);
        let lore: HashSet<Uuid> = lore.map(|one| one.id).collect();
        loop {
            let is_good = |version: &OwnPiece, other: Uuid| {
                let Some(end) = self.end(version.piece, other) else {
                    return false;
                };
                let own = self.holding(end).map(|version| version.what);
                let is_person = people.contains(&end) || own == Some(OwnKind::Character);
                let is_lore = lore.contains(&end) || own == Some(OwnKind::Lore);
                let speaks = version.what == OwnKind::Character || cast.contains(&version.piece);
                !personas.contains(&version.piece)
                    && !personas.contains(&end)
                    && (is_person && (speaks || cast.contains(&end)) || is_lore && !speaks)
            };
            let bad = self.0.values().find_map(|all| {
                let version = *all.first()?;
                match version.now {
                    OwnContent::SameAs(other) if !is_good(version, other) => Some(version.piece),
                    _ => None,
                }
            });
            let Some(all) = bad.and_then(|piece| self.0.get_mut(&piece)) else {
                return;
            };
            all.remove(0);
        }
    }

    /// Whom a piece turns out to be in the end. None if it is a ring.
    fn end(&self, piece: Uuid, other: Uuid) -> Option<Uuid> {
        let mut seen = HashSet::from([piece]);
        let mut at = other;
        while seen.insert(at) {
            match self.holding(at).map(|version| &version.now) {
                Some(OwnContent::SameAs(next)) => at = *next,
                _ => return Some(at),
            }
        }
        None
    }

    fn same(&self) -> HashMap<Uuid, Uuid> {
        let all = self.0.iter();
        all.filter_map(|(piece, all)| match all.first()?.now {
            OwnContent::SameAs(other) => Some((*piece, self.end(*piece, other)?)),
            OwnContent::Piece(_) | OwnContent::Short(_) => None,
        })
        .collect()
    }

    /// The piece as it is here. None if it is nowhere, or is another one.
    fn piece(&self, id: Uuid, original: Option<&Piece>) -> Option<Piece> {
        let versions = self.of(id);
        let mut piece = match versions.first() {
            None => return original.cloned(),
            Some(version) => version.piece_now()?.clone(),
        };
        let chosen = versions.iter().find(|version| version.own_picture);
        piece.picture = match chosen.and_then(|version| version.piece_now()) {
            Some(version) => version.picture,
            None => original.and_then(|original| original.picture),
        };
        // These stand only on the original, so that they are the same in every story.
        // Of one that was deleted a story still knows the limits.
        piece.for_story = original.is_some_and(|one| one.for_story);
        piece.left_empty = original.map_or_else(Vec::new, |one| one.left_empty.clone());
        piece.wishes = original.map_or_else(Vec::new, |one| one.wishes.clone());
        piece.limits = match original {
            Some(original) => original.limits.clone(),
            None => {
                let kept = versions.iter().find(|version| is_kept(version));
                kept.map_or_else(Vec::new, |version| limits_kept(version))
            }
        };
        Some(piece)
    }

    /// The youngest that somebody is below 18, as the original or here.
    fn youth(&self, id: Uuid, original: Option<&Piece>) -> Option<u32> {
        let versions = self.of(id);
        // Of an original that was deleted, the copy from the beginning is left.
        let first = versions.last().filter(|version| version.from.is_none());
        let first = original.or_else(|| first.and_then(|version| version.piece_now()));
        // Whoever is another one now had an age of their own before.
        let last = versions.iter().find_map(|version| version.piece_now());
        let ages = [first, last]
            .into_iter()
            .flatten()
            .filter_map(|one| one.age);
        ages.filter(|age| *age < 18).min()
    }
}

/// What says who may read a piece.
#[derive(Clone, Copy)]
struct Said<'a> {
    piece: &'a Piece,
    gone: &'a [GoneSection],
}

impl<'a> Said<'a> {
    fn plain(piece: &'a Piece) -> Self {
        Self { piece, gone: &[] }
    }

    fn sections(self) -> impl Iterator<Item = (Uuid, Reader)> {
        let sections = self.piece.sections.iter().map(|one| (one.id, one.reader));
        sections.chain(self.gone.iter().map(|one| (one.id, one.reader)))
    }
}

/// What a person said last about who may read a piece, on any branch. It counts for the
/// whole story, also where the version itself does not hold: whoever goes back, or
/// deletes the message it began at, has not shown anything again.
fn last_said(own: &[OwnPiece]) -> HashMap<Uuid, Said<'_>> {
    let by_person = own
        .iter()
        .filter(|one| holds(one) && one.by == OwnBy::Person);
    let mut last: HashMap<Uuid, (&OwnPiece, &Piece)> = HashMap::new();
    for version in by_person {
        let Some(now) = version.piece_now() else {
            continue;
        };
        if is_copy(version, now) {
            continue;
        }
        let known = last.entry(version.piece).or_insert((version, now));
        if (known.0.written, known.0.id) < (version.written, version.id) {
            *known = (version, now);
        }
    }
    let said = last.into_iter().map(|(id, (version, piece))| {
        let gone = &version.gone;
        (id, Said { piece, gone })
    });
    said.collect()
}

/// A copy of the original from before it was deleted says nothing of its own.
fn is_copy(version: &OwnPiece, now: &Piece) -> bool {
    version.turn == 0
        && version.gone.is_empty()
        && version.original.as_ref() == Some(&print_of(now))
}

/// The copies that stand in for originals that were deleted.
fn copies(own: &[OwnPiece]) -> HashMap<Uuid, &Piece> {
    let by_person = own
        .iter()
        .filter(|one| holds(one) && one.by == OwnBy::Person);
    let copies = by_person.filter_map(|one| Some((one, one.piece_now()?)));
    let copies = copies.filter(|(one, now)| is_copy(one, now));
    copies.map(|(one, now)| (one.piece, now)).collect()
}

/// Lets nobody read more of a piece than was said last.
fn keep_hidden(piece: &mut Piece, said: Said) {
    piece.spoiler |= said.piece.spoiler;
    for section in &mut piece.sections {
        // One that is there and gone was deleted on one device and changed on another.
        for (_, limit) in said.sections().filter(|(id, _)| *id == section.id) {
            section.reader = narrower(section.reader, limit);
        }
    }
}

/// What a person's new version has to remember of sections that it does not have. Each
/// version takes over what the last one said, so the last one always knows them all.
fn gone_from(
    piece: &Piece,
    own: &[OwnPiece],
    holding: Option<&OwnPiece>,
    original: Option<&Piece>,
) -> Vec<GoneSection> {
    let said = last_said(own).get(&piece.id).copied();
    let last = said
        .or(original.map(Said::plain))
        .or_else(|| copies(own).get(&piece.id).copied().map(Said::plain));
    let mut readers: BTreeMap<Uuid, Reader> = BTreeMap::new();
    let mut note = |(id, reader)| {
        let known = readers.entry(id).or_insert(reader);
        *known = narrower(*known, reader);
    };
    last.into_iter()
        .flat_map(Said::sections)
        .for_each(&mut note);
    if let Some((version, now)) = holding.and_then(|one| Some((one, one.piece_now()?))) {
        Said::plain(now).sections().for_each(&mut note);
        // The last word can have opened one of these since.
        let is_said = |id| last.is_some_and(|last| last.sections().any(|(one, _)| one == id));
        let before = version.gone.iter().filter(|one| !is_said(one.id));
        before.map(|one| (one.id, one.reader)).for_each(&mut note);
    }
    let is_here = |id| piece.sections.iter().any(|one| one.id == id);
    readers.retain(|id, reader| *reader != Reader::Everyone && !is_here(*id));
    if readers.len() > OWN_LIMITS.gone as usize {
        // First those that nothing has any more.
        let versions = own.iter().filter_map(OwnPiece::piece_now).chain(original);
        let sections = versions.flat_map(|one| &one.sections);
        let left: HashSet<Uuid> = sections.map(|one| one.id).collect();
        readers.retain(|id, _| left.contains(id));
    }
    let gone = readers.into_iter();
    gone.map(|(id, reader)| GoneSection { id, reader })
        .collect()
}

fn narrower(one: Reader, other: Reader) -> Reader {
    let readers = [Reader::Nobody, Reader::Narrator, Reader::Character];
    let first = readers.into_iter().find(|all| [one, other].contains(all));
    first.unwrap_or(Reader::Everyone)
}

/// Whether this is what the story keeps of an original that was deleted, also if a
/// person has changed it since. See [`keep_originals`].
fn is_kept(own: &OwnPiece) -> bool {
    own.from.is_none()
        && own.own_picture
        && own.by == OwnBy::Person
        && own.turn == 0
        && own.short().is_none()
}

/// What the player of a deleted persona does not want. No other version may say so.
fn limits_kept(own: &OwnPiece) -> Vec<PlayerLimit> {
    let piece = own.piece_now().filter(|_| is_kept(own));
    piece.map_or_else(Vec::new, |piece| piece.limits.clone())
}

/// The pieces of this story at the end of this branch.
pub fn pieces_here(story: &WithOwn) -> PiecesHere {
    let mut ranked = Ranked::on(&story.own, &story.branch);
    ranked.settle(story);
    let same = ranked.same();
    let is = |id: Uuid| same.get(&id).copied().unwrap_or(id);
    let mut roleplay = joined(&story.roleplay, &is);
    let said = last_said(&story.own);
    let copies = copies(&story.own);
    let mut holding = Vec::new();
    let mut here = |id: Uuid, original: Option<&Piece>| {
        let mut piece = ranked.piece(id, original)?;
        // Where the person has said nothing in this story, the original counts. So
        // nothing that an AI writes shows more than that.
        let said = said.get(&id).copied().or(original.map(Said::plain));
        if let Some(said) = said.or_else(|| copies.get(&id).copied().map(Said::plain)) {
            keep_hidden(&mut piece, said);
        }
        if story.giving {
            // Somebody can also stand in a lorebook.
            let lore = story.books.iter().flat_map(|book| &book.pieces);
            let originals = story.characters.iter().chain(lore);
            let original_of = |id: Uuid| originals.clone().find(|one| one.id == id);
            let others = same.iter().filter(|(_, is)| **is == id);
            let others = others.filter_map(|(one, _)| ranked.youth(*one, original_of(*one)));
            let young = others.chain(ranked.youth(id, original)).min();
            if let Some(age) = young {
                piece.age = Some(piece.age.map_or(age, |now| now.min(age)));
            }
        }
        if let Some(version) = ranked.holding(id) {
            holding.push(Holding {
                piece: id,
                version: version.id,
            });
        }
        rename_in(&mut piece, &is);
        Some(piece)
    };

    let named = roleplay.cast.iter().map(|member| member.piece);
    let mut named: Vec<Uuid> = named
        .chain(roleplay.personas.iter().map(|one| one.id))
        .collect();
    let mut seen = HashSet::new();
    named.retain(|id| seen.insert(*id));
    let characters: Vec<Piece> = named
        .into_iter()
        .filter_map(|id| here(id, story.characters.iter().find(|piece| piece.id == id)))
        .collect();

    let mut shelf: Vec<Uuid> = roleplay.books.clone();
    let theirs = characters.iter().filter_map(|piece| piece.voice.as_ref());
    shelf.extend(theirs.flat_map(|voice| &voice.books));
    let mut seen = HashSet::new();
    shelf.retain(|id| seen.insert(*id));

    let mut placed = HashSet::new();
    let mut books: Vec<StoryBook> = Vec::new();
    for from in &story.books {
        placed.extend(from.pieces.iter().map(|piece| piece.id));
        if !shelf.contains(&from.book.id) || books.iter().any(|one| one.book.id == from.book.id) {
            continue;
        }
        let pieces = from.pieces.iter();
        books.push(StoryBook {
            book: from.book.clone(),
            pieces: pieces.filter_map(|one| here(one.id, Some(one))).collect(),
        });
    }
    // Lore without an original: made here, or deleted from the collection.
    for (id, versions) in &ranked.0 {
        let lore = versions.first().filter(|one| one.what == OwnKind::Lore);
        let Some(version) = lore.filter(|_| !placed.contains(id)) else {
            continue;
        };
        let at = version.book.unwrap_or(roleplay.id);
        if at != roleplay.id && !shelf.contains(&at) {
            continue;
        }
        let Some(piece) = here(*id, None) else {
            continue;
        };
        match books.iter_mut().find(|one| one.book.id == at) {
            Some(book) => book.pieces.push(piece),
            None => books.push(StoryBook {
                book: nameless(at),
                pieces: vec![piece],
            }),
        }
        if at == roleplay.id && !roleplay.books.contains(&at) {
            roleplay.books.push(at);
        }
    }
    let mut same: Vec<Same> = same
        .into_iter()
        .map(|(piece, is)| Same { piece, is })
        .collect();
    same.sort_by_key(|one| one.piece);
    for event in books.iter_mut().flat_map(|book| &mut book.pieces) {
        say_the_secret(event, &characters);
    }
    let short = if story.giving {
        Vec::new()
    } else {
        let lore = books.iter().flat_map(|book| &book.pieces);
        short_here(&story.own, characters.iter().chain(lore))
    };
    PiecesHere {
        roleplay,
        characters,
        books,
        same,
        holding,
        short,
    }
}

/// An event that brings out a secret has no words of its own: it says what stands there now.
/// Once nothing stands there that an AI may read, it [`has_no_secret`].
fn say_the_secret(event: &mut Piece, characters: &[Piece]) {
    let Some(reveals) = event.plan.as_ref().and_then(|plan| plan.reveals) else {
        return;
    };
    let owner = characters.iter().find(|one| one.id == reveals.piece);
    let secret = owner.and_then(|owner| {
        let mut sections = owner.sections.iter();
        let section = sections.find(|one| one.id == reveals.section)?;
        let text = without_notes(section.text.expose());
        let text = text.trim().replace("{{char}}", called(owner));
        (section.reader != Reader::Nobody && !text.is_empty()).then_some((section.id, text))
    });
    event.name = "A secret".to_owned().into();
    event.summary = Private::default();
    let sections = secret.into_iter().map(|(id, text)| Section {
        id,
        title: Private::default(),
        text: text.into(),
        reader: Reader::Narrator,
        locked: false,
        place: None,
        shows: None,
        traits: Vec::new(),
    });
    event.sections = sections.collect();
}

/// Whether it is to bring out a secret and there is none any more. It then neither begins
/// nor is told.
pub(super) fn has_no_secret(event: &Piece) -> bool {
    let mut texts = event.sections.iter().map(|one| one.text.expose());
    let reveals = event.plan.as_ref().and_then(|plan| plan.reveals);
    reveals.is_some() && texts.all(|text| text.trim().is_empty())
}

/// The short form of one text, if there is one for it as it is now: the person's
/// before an AI's, and then the latest. `section` is None for a memory. It can be
/// [`off`](ShortForm::off), and then the whole text is sent.
pub fn short_form<'a>(
    own: &'a [OwnPiece],
    piece: Uuid,
    section: Option<Uuid>,
    text: &str,
) -> Option<&'a ShortForm> {
    let mut of = None;
    let fits = own.iter().filter(|one| holds(one) && one.piece == piece);
    let fits = fits.filter_map(|one| Some((one, one.short()?)));
    let fits = fits.filter(|(_, short)| {
        short.section == section && short.of == *of.get_or_insert_with(|| print_of_text(text))
    });
    fits.max_by_key(|(one, _)| (one.by == OwnBy::Person, one.written, one.id))
        .map(|(_, short)| short)
}

fn short_here<'a>(own: &[OwnPiece], pieces: impl Iterator<Item = &'a Piece>) -> Vec<ShortHere> {
    let mut with_short: HashMap<Uuid, Vec<OwnPiece>> = HashMap::new();
    for one in own.iter().filter(|one| one.short().is_some()) {
        with_short.entry(one.piece).or_default().push(one.clone());
    }
    let mut found = Vec::new();
    for piece in pieces {
        let Some(own) = with_short.get(&piece.id) else {
            continue;
        };
        for section in &piece.sections {
            let short = short_form(own, piece.id, Some(section.id), section.text.expose());
            if let Some(short) = short.filter(|short| !short.off) {
                found.push(ShortHere {
                    piece: piece.id,
                    section: section.id,
                    text: short.text.clone(),
                });
            }
        }
    }
    found
}

fn nameless(id: Uuid) -> Book {
    Book {
        id,
        name: Private::default(),
        summary: Private::default(),
        picture: None,
        tags: Vec::new(),
        creator: Private::default(),
        look_back: None,
        drafted_from_private: false,
        drafted_from_outside: false,
        for_story: false,
        shipped: false,
        kept: Private::default(),
    }
}

/// The roleplay with one entry for those who are the same.
fn joined(roleplay: &SavedRoleplay, is: &dyn Fn(Uuid) -> Uuid) -> SavedRoleplay {
    let mut roleplay = roleplay.clone();
    let near = |place: Presence| match place {
        Presence::Stage => 0,
        Presence::Nearby => 1,
        Presence::Away => 2,
    };
    // Whoever is meant keeps their own settings, wherever they stand in the list.
    let own: HashSet<Uuid> = roleplay.cast.iter().map(|member| member.piece).collect();
    let groups = roleplay.elsewhere.iter();
    let apart: HashSet<Uuid> = groups.flat_map(|group| group.people.clone()).collect();
    let is_apart = |id: Uuid| is(id) != id && apart.contains(&id);
    let mut nearest: HashMap<Uuid, Presence> = HashMap::new();
    let mut open: HashSet<Uuid> = HashSet::new();
    for member in &roleplay.cast {
        if !member.muted {
            open.insert(is(member.piece));
        }
        // Whoever has split off is not where the cast says.
        if is_apart(member.piece) {
            continue;
        }
        let place = nearest.entry(is(member.piece)).or_insert(member.place);
        if near(member.place) < near(*place) {
            *place = member.place;
        }
    }
    let mut seen = HashSet::new();
    roleplay.cast.retain_mut(|member| {
        let who = is(member.piece);
        if who != member.piece && own.contains(&who) {
            return false;
        }
        member.piece = who;
        member.place = nearest.get(&who).copied().unwrap_or(member.place);
        member.muted = !open.contains(&who);
        seen.insert(who)
    });
    // Nobody is in two places, and that of whoever is meant counts.
    let mut placed = HashSet::new();
    for group in &mut roleplay.elsewhere {
        group.people.retain_mut(|one| {
            let who = is(*one);
            let has_own = who != *one && (own.contains(&who) || apart.contains(&who));
            *one = who;
            !has_own && placed.insert(who)
        });
    }
    roleplay.adjusted.retain(|one| is(one.piece) == one.piece);
    let ledger = &mut roleplay.ledger;
    // Of two about the same line the later one counts, so their own come last.
    ledger.starts.sort_by_key(|one| is(one.whose) == one.whose);
    for start in &mut ledger.starts {
        start.whose = is(start.whose);
    }
    ledger.kept.sort_by_key(|one| is(one.whose) != one.whose);
    let mut kept = HashSet::new();
    ledger.kept.retain_mut(|one| {
        one.whose = is(one.whose);
        kept.insert((one.whose, one.line.clone()))
    });
    rename_all(&mut roleplay.clothes_left, is);
    join_close(&mut roleplay.close.people, is);
    for opening in &mut roleplay.openings {
        opening.speaker = opening.speaker.map(is);
        rename_all(&mut opening.stage, is);
    }
    roleplay
}

/// The line of whoever is meant counts. A "no" to who may begin counts from either, and a
/// "yes" only for whom the user gave it.
fn join_close(people: &mut Vec<ClosePerson>, is: &dyn Fn(Uuid) -> Uuid) {
    let may_not = people.iter().filter(|one| one.may_begin == Some(false));
    let may_not: HashSet<Uuid> = may_not.map(|one| is(one.piece)).collect();
    people.sort_by_key(|one| is(one.piece) != one.piece);
    let mut seen = HashSet::new();
    people.retain_mut(|one| {
        let who = is(one.piece);
        if who != one.piece {
            one.may_begin = None;
        }
        one.piece = who;
        if may_not.contains(&one.piece) {
            one.may_begin = Some(false);
        }
        seen.insert(one.piece)
    });
}

fn rename_all(ids: &mut Vec<Uuid>, is: &dyn Fn(Uuid) -> Uuid) {
    let mut seen = HashSet::new();
    ids.retain_mut(|id| {
        *id = is(*id);
        seen.insert(*id)
    });
}

/// What a piece says about others.
fn rename_in(piece: &mut Piece, is: &dyn Fn(Uuid) -> Uuid) {
    let own = piece.id;
    if piece.links.iter().any(|link| is(*link) != *link) {
        rename_all(&mut piece.links, is);
        piece.links.retain(|link| *link != own);
    }
    for tie in &mut piece.ties {
        tie.to = tie.to.map(is);
    }
    // What only told the two apart.
    piece.ties.retain(|tie| tie.to != Some(own));
    for start in piece.plan.iter_mut().flat_map(|plan| &mut plan.starts) {
        if let Start::AfterEvent { event, .. } = start {
            *event = is(*event);
        }
    }
    let reveals = piece
        .plan
        .iter_mut()
        .filter_map(|plan| plan.reveals.as_mut());
    for reveals in reveals {
        reveals.piece = is(reveals.piece);
    }
}

/// The messages of the branch as if each piece had always been the one it is. Only to
/// read, like [`PiecesHere::roleplay`], and only needed where `same` is not empty.
pub fn messages_here(messages: &mut [SavedMessage], same: &[Same]) {
    let same: HashMap<Uuid, Uuid> = same.iter().map(|one| (one.piece, one.is)).collect();
    let is = |id: Uuid| same.get(&id).copied().unwrap_or(id);
    for message in messages {
        if let Speaker::Character(who) = &mut message.from {
            *who = is(*who);
        }
        if let Present::Known(who) = &mut message.present {
            rename_all(who, &is);
        }
        let reader = message.out_of_character.as_mut().map(|one| &mut one.reader);
        if let Some(MessageReader::Only(Audience::Character(who))) = reader {
            *who = is(*who);
        }
        for change in &mut message.events {
            change.event = is(change.event);
        }
        for change in &mut message.ledger.changes {
            change.whose = is(change.whose);
        }
    }
}

/// A message in the tree of all branches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct TreeStep {
    pub id: Uuid,
    pub after: Option<Uuid>,
    pub revision: u32,
    pub hidden: bool,
}

/// What has to be known to write a version.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct OwnBefore {
    /// Every message of the story.
    pub messages: Vec<TreeStep>,
    /// Every version there is.
    pub own: Vec<OwnPiece>,
    pub personas: Vec<Uuid>,
}

/// Save and remove all of it together, or nothing.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct OwnWrites {
    pub save: Vec<OwnPiece>,
    /// Short forms that are replaced, and old versions of an AI's that hold at no end of
    /// the story, to make room.
    pub remove: Vec<Uuid>,
}

private_debug!(OwnBefore, OwnWrites);

/// Whether these versions may be written, and what goes to make room. One with the id
/// of a version that is there takes its place. The others get their `turn` here.
///
/// It is all one change, so nothing is written if one of them does not fit.
pub fn add_own(before: &OwnBefore, new: Vec<OwnPiece>) -> Result<OwnWrites, StoryProblem> {
    fit(before, new, false)
}

/// With `below`, new ones come below every other version, and only those bring limits
/// along: they are what is kept of an original.
fn fit(before: &OwnBefore, new: Vec<OwnPiece>, below: bool) -> Result<OwnWrites, StoryProblem> {
    let part = StoryPart::Own;
    let tree = Tree::new(&before.messages);
    let mut save = new;
    for at in 0..save.len() {
        let id = save[at].id;
        if let OwnContent::Piece(piece) = &mut save[at].now {
            piece.wishes = Vec::new();
            piece.for_story = false;
            piece.left_empty = Vec::new();
            if !below {
                let known = before.own.iter().find(|one| one.id == id);
                piece.limits = known.map_or_else(Vec::new, limits_kept);
            }
        }
        let version = &save[at];
        version.check()?;
        if version.from.is_some_and(|from| !tree.has(from)) {
            return Err(StoryProblem::Missing { part });
        }
        let known = before.own.iter().find(|one| one.id == version.id);
        let is_short = version.short().is_some();
        // The person's own words for it stay, and so do their "off" and their "no".
        let is_settled = |one: &OwnPiece| {
            let by_person = one.by == OwnBy::Person || one.state == OwnState::Undone;
            by_person && says_the_same(one, version)
        };
        if version.by == OwnBy::Ai && before.own.iter().any(is_settled) {
            return Err(StoryProblem::Repeated { part });
        }
        let turn = match known {
            // What an AI did stays in the list, and what stood there before too.
            Some(known)
                if known.piece == version.piece
                    && known.short().is_some() == is_short
                    && version.by == OwnBy::Person
                    && (is_short || known.by == OwnBy::Person) =>
            {
                known.turn
            }
            Some(_) => return Err(StoryProblem::Repeated { part }),
            None if below || is_short => 0,
            None => {
                let others = before.own.iter().chain(&save[..at]);
                let others = others.filter(|one| one.piece == version.piece);
                others.map(|one| one.turn).max().unwrap_or(0) + 1
            }
        };
        save[at].turn = turn;
    }
    let all = with(before, &save);
    check_same(&tree, before, &all, &save)?;
    let mut remove = short_forms_to_go(&all, &save);
    let all: Vec<OwnPiece> = all
        .into_iter()
        .filter(|one| remove.binary_search(&one.id).is_err())
        .collect();
    remove.extend(make_room(&tree, &all, &save)?);
    Ok(OwnWrites { save, remove })
}

/// Takes back what an AI did in one change, or with `holds` accepts it or brings it
/// back. All of the change goes together. It then stands above every other version from
/// the same message, because the person has just asked for it.
pub fn settle_change(
    before: &OwnBefore,
    change: Uuid,
    holds: bool,
) -> Result<OwnWrites, StoryProblem> {
    let part = StoryPart::Own;
    let state = if holds {
        OwnState::Holds
    } else {
        OwnState::Undone
    };
    let of_change = |one: &&OwnPiece| one.change == change && one.by == OwnBy::Ai;
    let mut save: Vec<OwnPiece> = before.own.iter().filter(of_change).cloned().collect();
    if save.is_empty() {
        return Err(StoryProblem::Missing { part });
    }
    save.retain(|one| one.state != state);
    for version in &mut save {
        version.state = state;
        if !holds {
            continue;
        }
        let mut others = before.own.iter().filter(|one| one.id != version.id);
        if version.short().is_some() {
            if others.any(|one| self::holds(one) && says_the_same(one, version)) {
                return Err(StoryProblem::Repeated { part });
            }
            continue;
        }
        let highest = others
            .filter(|one| one.piece == version.piece)
            .map(|one| one.turn)
            .max();
        version.turn = version.turn.max(highest.unwrap_or(0) + 1);
    }
    let all = with(before, &save);
    check_same(&Tree::new(&before.messages), before, &all, &save)?;
    let remove = Vec::new();
    Ok(OwnWrites { save, remove })
}

/// Whether the new ones that say "it is another" can be so.
fn check_same(
    tree: &Tree,
    before: &OwnBefore,
    all: &[OwnPiece],
    save: &[OwnPiece],
) -> Result<(), StoryProblem> {
    let part = StoryPart::Own;
    for version in save.iter().filter(|one| one.state != OwnState::Undone) {
        let OwnContent::SameAs(other) = version.now else {
            continue;
        };
        if before.personas.contains(&version.piece) || before.personas.contains(&other) {
            return Err(StoryProblem::Missing { part });
        }
        let ranked = Ranked::new(all, |id| tree.seen_from(id, version.from));
        let is_another = |id| {
            let holding = ranked.holding(id).map(|one| &one.now);
            matches!(holding, Some(OwnContent::SameAs(_)))
        };
        let named = ranked.0.values().filter_map(|all| all.first());
        let mut named = named.map(|one| &one.now);
        if is_another(other) || named.any(|now| *now == OwnContent::SameAs(version.piece)) {
            return Err(StoryProblem::Repeated { part });
        }
    }
    Ok(())
}

/// Whether both are short forms of the same state of the same text.
fn says_the_same(one: &OwnPiece, other: &OwnPiece) -> bool {
    let (Some(a), Some(b)) = (one.short(), other.short()) else {
        return false;
    };
    one.piece == other.piece && a.section == b.section && a.of == b.of
}

/// Which short forms go for these new ones. Any can be written again, so there is
/// one for each state of a text, and only the last few states count.
fn short_forms_to_go(all: &[OwnPiece], save: &[OwnPiece]) -> Vec<Uuid> {
    let mut remove = HashSet::new();
    for new in save {
        let Some(short) = new.short() else {
            continue;
        };
        let is_new = |one: &OwnPiece| save.iter().any(|new| new.id == one.id);
        let others = all.iter().filter(|one| {
            let of = one.short().map(|one| one.section);
            one.piece == new.piece && of == Some(short.section) && !is_new(one)
        });
        let (same, mut others): (Vec<_>, Vec<_>) = others.partition(|one| says_the_same(one, new));
        remove.extend(same.iter().map(|one| one.id));
        others.sort_by_key(|one| std::cmp::Reverse((one.by == OwnBy::Person, one.written, one.id)));
        let most = OWN_LIMITS.short_forms as usize - 1;
        remove.extend(others.iter().skip(most).map(|one| one.id));
    }
    let mut remove: Vec<Uuid> = remove.into_iter().collect();
    remove.sort_unstable();
    remove
}

fn with(before: &OwnBefore, save: &[OwnPiece]) -> Vec<OwnPiece> {
    let is_new = |old: &&OwnPiece| !save.iter().any(|one| one.id == old.id);
    let old = before.own.iter().filter(is_new);
    old.chain(save).cloned().collect()
}

/// Which old versions of an AI's go, first those that do not count. Never one that holds at any end of the story, and
/// never a person's.
fn make_room(tree: &Tree, all: &[OwnPiece], save: &[OwnPiece]) -> Result<Vec<Uuid>, StoryProblem> {
    let mut count: HashMap<Uuid, usize> = HashMap::new();
    for version in all.iter().filter(|one| one.short().is_none()) {
        *count.entry(version.piece).or_default() += 1;
    }
    let (in_story, of_piece) = (OWN_LIMITS.in_story as usize, OWN_LIMITS.of_piece as usize);
    let mut left = all.len();
    if left <= in_story && count.values().all(|count| *count <= of_piece) {
        return Ok(Vec::new());
    }
    let mut stays: HashSet<Uuid> = save.iter().map(|one| one.id).collect();
    // By these alone can a line from a memory be told from the person's own words.
    let theirs = all.iter().filter(|one| one.by == OwnBy::Person);
    let theirs = theirs.filter_map(|one| Some((one.piece, one.piece_now()?)));
    let kept: HashSet<(Uuid, &str)> = theirs
        .flat_map(|(id, piece)| added_lines(piece).map(move |line| (id, line)))
        .collect();
    for one in all.iter().filter(|one| is_update(one)) {
        let mut lines = one.piece_now().into_iter().flat_map(added_lines);
        if lines.any(|line| kept.contains(&(one.piece, line))) {
            stays.insert(one.id);
        }
    }
    for end in tree.ends() {
        let ranked = Ranked::new(all, |id| tree.seen_from(id, end));
        for versions in ranked.0.values() {
            for version in versions {
                stays.insert(version.id);
                // Whoever says "it is another" may turn out not to count.
                if version.piece_now().is_some() {
                    break;
                }
            }
        }
    }
    let can_go = |one: &&OwnPiece| one.by == OwnBy::Ai && !stays.contains(&one.id);
    let mut old: Vec<&OwnPiece> = all.iter().filter(can_go).collect();
    // A short form can be written again, so those go next.
    old.sort_by_key(|one| {
        let is_version = one.short().is_none();
        (holds(one), is_version, one.written, one.turn, one.id)
    });
    let mut remove = Vec::new();
    for version in old {
        if version.short().is_some() {
            if left > in_story {
                left -= 1;
                remove.push(version.id);
            }
            continue;
        }
        let of = count.entry(version.piece).or_default();
        if *of > of_piece || left > in_story {
            *of -= 1;
            left -= 1;
            remove.push(version.id);
        }
    }
    let part = StoryPart::Own;
    if count.values().any(|count| *count > of_piece) {
        let most = OWN_LIMITS.of_piece;
        return Err(StoryProblem::TooMany { part, most });
    }
    if left > in_story {
        let most = OWN_LIMITS.in_story;
        return Err(StoryProblem::TooMany { part, most });
    }
    Ok(remove)
}

/// All branches, so that it is quick to say what lies on the way to a message.
struct Tree {
    steps: HashMap<Uuid, Place>,
    ends: Vec<Uuid>,
}

struct Place {
    step: BranchStep,
    /// From 1.
    depth: usize,
    /// Everything below it was counted between these two.
    first: usize,
    last: usize,
}

impl Tree {
    fn new(messages: &[TreeStep]) -> Self {
        let ids: HashSet<Uuid> = messages.iter().map(|one| one.id).collect();
        let mut below: HashMap<Uuid, Vec<&TreeStep>> = HashMap::new();
        let mut open = Vec::new();
        for message in messages {
            match message.after.filter(|after| ids.contains(after)) {
                Some(after) => below.entry(after).or_default().push(message),
                None => open.push((message, 1, false)),
            }
        }
        let mut tree = Self {
            steps: HashMap::new(),
            ends: Vec::new(),
        };
        let mut count = 0;
        while let Some((message, depth, done)) = open.pop() {
            if done {
                if let Some(place) = tree.steps.get_mut(&message.id) {
                    place.last = count;
                }
                continue;
            }
            count += 1;
            let step = BranchStep {
                id: message.id,
                revision: message.revision,
                hidden: message.hidden,
            };
            let place = Place {
                step,
                depth,
                first: count,
                last: count,
            };
            tree.steps.insert(message.id, place);
            open.push((message, depth, true));
            match below.get(&message.id) {
                Some(next) => open.extend(next.iter().map(|one| (*one, depth + 1, false))),
                None => tree.ends.push(message.id),
            }
        }
        tree
    }

    fn has(&self, id: Uuid) -> bool {
        self.steps.contains_key(&id)
    }

    /// Where each branch ends. None is a story without messages.
    fn ends(&self) -> impl Iterator<Item = Option<Uuid>> {
        let none = self.ends.is_empty().then_some(None);
        self.ends.iter().copied().map(Some).chain(none)
    }

    /// The place of a message on the way to `end`, or None if it is not on it.
    fn seen_from(&self, id: Uuid, end: Option<Uuid>) -> Option<(usize, BranchStep)> {
        let (place, end) = (self.steps.get(&id)?, self.steps.get(&end?)?);
        let is_on_the_way = (place.first..=place.last).contains(&end.first);
        is_on_the_way.then_some((place.depth, place.step))
    }
}

/// What a person changed, on the branch on screen.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct OwnEdit {
    /// All of it as it is to be, under its own id.
    pub piece: Piece,
    pub what: OwnKind,
    /// For lore, its lorebook. None for lore of this story alone.
    pub book: Option<Uuid>,
    /// The person has chosen the picture, or none, for this story. Save the picture
    /// with the version before anything shows it.
    pub own_picture: bool,
    /// As it is in the collection now. None if it is not there.
    pub original: Option<Piece>,
    /// New ones, for a version that is not there yet.
    pub id: Uuid,
    pub change: Uuid,
    /// Milliseconds since 1970.
    #[ts(type = "number")]
    pub now: u64,
}

private_debug!(OwnEdit);

/// The version that a person's change goes into: the one that holds if it is theirs. If
/// it is an AI's, a new one above it, so that what the AI did stays in the list. Without
/// one, a new one from the beginning. Hand it to [`add_own`]. None if the piece is another one here, because then that one is changed.
pub fn edit_own(branch: &[BranchStep], own: &[OwnPiece], edit: OwnEdit) -> Option<OwnPiece> {
    let ranked = Ranked::on(own, branch);
    let mut piece = edit.piece;
    // What they said last counts, also on a device whose clock is behind.
    let theirs = own
        .iter()
        .filter(|one| one.piece == piece.id && one.by == OwnBy::Person);
    let after = theirs.map(|one| one.written.saturating_add(1)).max();
    let written = edit.now.max(after.unwrap_or(0));
    let holding = ranked.holding(piece.id);
    let gone = gone_from(&piece, own, holding, edit.original.as_ref());
    let mut version = match holding {
        Some(version) => {
            piece.drafted_from_private |= version.piece_now()?.drafted_from_private;
            piece.drafted_from_outside |= version.piece_now()?.drafted_from_outside;
            let mut version = version.clone();
            if version.by == OwnBy::Ai {
                version.id = edit.id;
                version.change = edit.change;
            }
            version
        }
        None => OwnPiece {
            id: edit.id,
            piece: piece.id,
            what: edit.what,
            book: edit.book,
            now: OwnContent::SameAs(piece.id),
            own_picture: false,
            from: None,
            turn: 0,
            change: edit.change,
            written,
            by: OwnBy::Person,
            state: OwnState::Holds,
            did: None,
            because: Vec::new(),
            original: edit.original.as_ref().map(print_of),
            gone: Vec::new(),
        },
    };
    version.own_picture |= edit.own_picture;
    if !version.own_picture {
        piece.picture = None;
    }
    version.now = OwnContent::Piece(Box::new(piece));
    version.by = OwnBy::Person;
    version.did = None;
    version.because = Vec::new();
    version.written = written;
    version.gone = gone;
    Some(version)
}

/// The version that a piece has on this branch. None if it is the original.
pub(super) fn holding_on<'a>(
    branch: &[BranchStep],
    own: &'a [OwnPiece],
    piece: Uuid,
) -> Option<&'a OwnPiece> {
    Ranked::on(own, branch).holding(piece)
}

/// An original that is about to be deleted.
#[derive(Clone, PartialEq, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct Leaving {
    /// As it is, but with the id that a copy of its picture will have.
    pub piece: Piece,
    pub what: OwnKind,
    /// For lore, its lorebook, and how many messages that searches if it goes as well.
    pub book: Option<Uuid>,
    pub look_back: Option<u32>,
    /// A new id for the version.
    pub id: Uuid,
}

private_debug!(Leaving);

/// What a story keeps of originals that are about to be deleted: each as it is, from
/// the beginning and below every other version, with the limits of a persona and without
/// its wishes. The story has to hold all of it, the
/// pictures too, before the first original goes.
///
/// `now` is in milliseconds since 1970.
pub fn keep_originals(
    before: &OwnBefore,
    leaving: Vec<Leaving>,
    now: u64,
) -> Result<OwnWrites, StoryProblem> {
    let mut before = before.clone();
    let mut stale = Vec::new();
    let mut versions = Vec::new();
    for leaving in leaving {
        let mut piece = leaving.piece;
        let words = &mut piece.usage.words;
        words.look_back = words.look_back.or(leaving.look_back);
        let print = Some(print_of(&piece));
        // From an earlier try. The original may have changed since, unless the person
        // has already changed the copy.
        let is_older =
            |own: &OwnPiece| own.original != print && own.piece_now().map(print_of) == own.original;
        let kept = before.own.iter().filter(|own| is_kept(own));
        let mut kept = kept.filter(|own| own.piece == piece.id).peekable();
        if kept.peek().is_some() {
            if !kept.clone().all(is_older) {
                // The limits are the original's until it is gone.
                let limits = |own: &OwnPiece| limits_kept(own) == piece.limits;
                versions.extend(kept.filter(|own| !limits(own)).map(|own| {
                    let mut own = own.clone();
                    if let OwnContent::Piece(kept) = &mut own.now {
                        kept.limits = piece.limits.clone();
                    }
                    own
                }));
                continue;
            }
            stale.extend(kept.map(|own| own.id));
        }
        versions.push(OwnPiece {
            id: leaving.id,
            piece: piece.id,
            what: leaving.what,
            book: leaving.book,
            now: OwnContent::Piece(Box::new(piece)),
            own_picture: true,
            from: None,
            turn: 0,
            change: leaving.id,
            written: now,
            by: OwnBy::Person,
            state: OwnState::Holds,
            did: None,
            because: Vec::new(),
            original: print,
            gone: Vec::new(),
        });
    }
    before.own.retain(|own| !stale.contains(&own.id));
    let mut writes = fit(&before, versions, true)?;
    writes.remove.extend(stale);
    Ok(writes)
}

/// Tells one state of a piece from another. What is empty does not count, so that a
/// field that is added later changes nothing. Where its picture is does not count
/// either, nor do limits, wishes, what stays empty, whether it was made for a story or came with
/// the app and when it was made, because they are the same in every story.
pub fn print_of(piece: &Piece) -> String {
    let mut piece = piece.clone();
    piece.limits = Vec::new();
    piece.wishes = Vec::new();
    piece.for_story = false;
    piece.shipped = false;
    piece.left_empty = Vec::new();
    piece.made = None;
    let mut value = serde_json::to_value(piece).unwrap_or_default();
    strip(&mut value);
    print_of_text(&value.to_string())
}

/// Tells one state of a text from another, for a [`ShortForm`].
pub fn print_of_text(text: &str) -> String {
    let bytes = Sha256::digest(text.as_bytes());
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn strip(value: &mut serde_json::Value) {
    use serde_json::Value;
    let is_empty = |value: &Value| match value {
        Value::Null | Value::Bool(false) => true,
        Value::String(text) => text.is_empty(),
        Value::Array(all) => all.is_empty(),
        Value::Object(all) => all.is_empty(),
        _ => false,
    };
    match value {
        // Places in a list count, so nothing is taken out of one.
        Value::Array(all) => all.iter_mut().for_each(strip),
        Value::Object(all) => {
            all.values_mut().for_each(strip);
            all.retain(|_, value| !is_empty(value));
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests;
