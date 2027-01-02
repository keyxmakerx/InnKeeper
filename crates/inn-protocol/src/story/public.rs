//! What a published item holds. This is a list of what may be published, not of
//! what is left out: a new private field stays private until it is added here.
//!
//! Everything in an item is numbered by the browser that publishes it. Private
//! ids are not numbers, so none can slip in by mistake.

use std::collections::{HashMap, HashSet};

use super::limits::{Meter, count, look_back, percent, place, turns, unique};
use super::*;
use crate::PublicMaps;

/// The readable copy of a character, lorebook, scene or map.
///
/// There is no field for a model, a service, an address or a model setting, nor
/// for what an imported file held besides.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicStory {
    pub body: PublicBody,
    /// The kinds the user made that its pieces use, and no others.
    pub kinds: Vec<PublicKind>,
    /// Lorebooks the user chose to include.
    pub books: Vec<PublicBook>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PublicBody {
    Character(Box<PublicPiece>),
    /// The first of `books`, which is what the item is about.
    Lorebook,
    Scene(Box<PublicScene>),
    /// What is written about its places is in the only one of `books`, if any.
    Map(Box<PublicMaps>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicPiece {
    /// Unlike any other piece in the item. Keeps its value in later revisions,
    /// so that an update can be matched with a copy.
    pub number: u16,
    pub kind: PublicKindRef,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    /// Counted from 0 among the pictures published with the item.
    pub picture: Option<u16>,
    pub accent: Option<Accent>,
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    pub age: Option<u32>,
    /// See [`Piece::nicknames`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub nicknames: Vec<Private<String>>,
    pub sections: Vec<PublicSection>,
    pub importance: Importance,
    /// Whoever takes a copy gets it with `when_it_fits` off, and with
    /// nothing `watched` in its plan.
    pub usage: Usage,
    pub place: PromptPlace,
    pub links: Vec<u16>,
    /// See [`Piece::ties`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<PublicTie>>", optional)]
    pub ties: Vec<PublicTie>,
    pub spoiler: bool,
    pub voice: Option<PublicVoice>,
    pub plan: Option<Plan<u16>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicSection {
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    pub reader: PublicReader,
    pub place: Option<PromptPlace>,
    #[serde(default)]
    pub shows: Option<Shows>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Trait>>", optional)]
    pub traits: Vec<Trait>,
}

/// See [`Tie`]. One that no AI may read is never published.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicTie {
    /// The number of a piece in the same item. None for somebody who is not in it.
    pub to: Option<u16>,
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub what: Private<String>,
    #[ts(as = "String")]
    pub line: Private<String>,
    pub reader: PublicReader,
}

/// [`Reader`] without `nobody`. Such a section is never published.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PublicReader {
    Everyone,
    Character,
    /// Shown to people as a spoiler.
    Narrator,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicVoice {
    #[ts(as = "String")]
    pub called: Private<String>,
    pub openings: Vec<PublicOpening>,
    #[ts(as = "String")]
    pub examples: Private<String>,
    pub talkativeness: u8,
    pub wordiness: Wordiness,
    pub playable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicOpening {
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    pub group: bool,
    pub stamp: Option<Stamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum PublicKindRef {
    BuiltIn(BuiltInKind),
    /// The number of a [`PublicKind`] in the same item.
    Own(u16),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicKind {
    pub number: u16,
    #[ts(as = "String")]
    pub name: Private<String>,
    pub accent: Accent,
    pub icon: Icon,
    pub people: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicBook {
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    pub picture: Option<u16>,
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    pub look_back: Option<u32>,
    /// The number of the character it belongs to, for sections that only "this
    /// character" may read. None means that it belongs to nobody.
    pub owner: Option<u16>,
    pub pieces: Vec<PublicPiece>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicScene {
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub summary: Private<String>,
    pub picture: Option<u16>,
    #[ts(as = "Vec<String>")]
    pub tags: Vec<Private<String>>,
    pub sections: Vec<PublicSection>,
    pub cast: Vec<PublicCastMember>,
    pub groups: Vec<PublicCastGroup>,
    pub narrator: Narrator,
    pub turns: Turns,
    pub openings: Vec<PublicSceneOpening>,
    pub page: Page<u16>,
    /// The scene's map, if the user chose to include it. Its own name, summary, picture
    /// and tags stay empty, because those of the scene stand for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub map: Option<Box<PublicMaps>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicCastMember {
    pub piece: PublicPiece,
    pub importance: Option<Importance>,
    /// The number of a group in the same scene.
    pub group: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicCastGroup {
    pub number: u16,
    #[ts(as = "String")]
    pub name: Private<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct PublicSceneOpening {
    #[ts(as = "String")]
    pub title: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// The number of a cast member's piece. None means the narrator.
    pub speaker: Option<u16>,
    pub stage: Vec<u16>,
    pub stamp: Option<Stamp>,
}

/// See [`PublicStory::listing`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PublicListing<'a> {
    pub name: &'a Private<String>,
    pub summary: &'a Private<String>,
    pub tags: &'a [Private<String>],
    pub picture: Option<u16>,
}

fn known(part: StoryPart, is_known: bool) -> Result<(), StoryProblem> {
    if is_known {
        Ok(())
    } else {
        Err(StoryProblem::Missing { part })
    }
}

impl PublicStory {
    /// Every piece in the item: the cast or the character first, then lore.
    pub fn pieces(&self) -> impl Iterator<Item = &PublicPiece> {
        let (character, cast) = match &self.body {
            PublicBody::Character(piece) => (Some(&**piece), &[][..]),
            PublicBody::Lorebook | PublicBody::Map(_) => (None, &[][..]),
            PublicBody::Scene(scene) => (None, &scene.cast[..]),
        };
        character
            .into_iter()
            .chain(cast.iter().map(|member| &member.piece))
            .chain(self.books.iter().flat_map(|book| &book.pieces))
    }

    /// The maps that it is about, or that a scene brings along.
    pub fn maps(&self) -> Option<&PublicMaps> {
        match &self.body {
            PublicBody::Map(maps) => Some(maps),
            PublicBody::Scene(scene) => scene.map.as_deref(),
            PublicBody::Character(_) | PublicBody::Lorebook => None,
        }
    }

    /// What a list of published items shows: the item's own words, so the two
    /// cannot differ. None if a lorebook item has no lorebook, which
    /// [`Self::check`] refuses.
    pub fn listing(&self) -> Option<PublicListing<'_>> {
        let (name, summary, tags, picture) = match &self.body {
            PublicBody::Character(it) => (&it.name, &it.summary, &it.tags, it.picture),
            PublicBody::Scene(it) => (&it.name, &it.summary, &it.tags, it.picture),
            PublicBody::Map(it) => (&it.name, &it.summary, &it.tags, it.picture),
            PublicBody::Lorebook => {
                let it = self.books.first()?;
                (&it.name, &it.summary, &it.tags, it.picture)
            }
        };
        Some(PublicListing {
            name,
            summary,
            tags,
            picture,
        })
    }

    /// The server calls this on everything it is sent, and the browser before
    /// it sends. `pictures` is how many are published with the item.
    pub fn check(&self, explicit: bool, pictures: usize) -> Result<(), StoryProblem> {
        let limits = &STORY_LIMITS;
        count(StoryPart::Books, self.books.len(), limits.books)?;
        count(StoryPart::Kinds, self.kinds.len(), limits.public_kinds)?;
        let total = self.pieces().count();
        count(StoryPart::Pieces, total, limits.public_pieces)?;
        unique(StoryPart::Pieces, self.pieces().map(|piece| piece.number))?;
        unique(StoryPart::Kinds, self.kinds.iter().map(|kind| kind.number))?;

        let mut check = Check {
            meter: Meter::public(limits.public_bytes),
            kinds: self
                .kinds
                .iter()
                .map(|kind| (kind.number, kind.people))
                .collect(),
            plans: self
                .pieces()
                .map(|piece| (piece.number, piece.plan.as_ref()))
                .collect(),
            sections: self
                .pieces()
                .map(|piece| (piece.number, piece.sections.len()))
                .collect(),
            pictures,
            pictures_used: HashSet::new(),
            explicit,
        };
        for kind in &self.kinds {
            check.meter.heading(&kind.name, &Private::default(), &[])?;
        }
        for book in &self.books {
            check.meter.heading(&book.name, &book.summary, &book.tags)?;
            check.picture(book.picture)?;
            look_back(book.look_back)?;
            let owned = |number| {
                self.pieces()
                    .any(|piece| piece.number == number && piece.voice.is_some())
            };
            known(StoryPart::Books, book.owner.is_none_or(owned))?;
        }
        match &self.body {
            PublicBody::Character(piece) => {
                // Without one it is lore, and belongs in a lorebook.
                known(StoryPart::Openings, piece.voice.is_some())?;
            }
            PublicBody::Lorebook => known(StoryPart::Books, !self.books.is_empty())?,
            PublicBody::Scene(scene) => {
                check.scene(scene)?;
                if let Some(maps) = &scene.map {
                    check.map_of_scene(maps, &self.books)?;
                }
            }
            PublicBody::Map(maps) => check.maps(maps, &self.books)?,
        }
        self.pieces().try_for_each(|piece| check.piece(piece))?;

        // Something that nothing shows is something the user did not see before
        // publishing it.
        let used: HashSet<PublicKindRef> = self.pieces().map(|piece| piece.kind).collect();
        let kinds_used = self
            .kinds
            .iter()
            .all(|kind| used.contains(&PublicKindRef::Own(kind.number)));
        if !kinds_used {
            let part = StoryPart::Kinds;
            return Err(StoryProblem::Unused { part });
        }
        if check.pictures_used.len() < pictures {
            let part = StoryPart::Pictures;
            return Err(StoryProblem::Unused { part });
        }
        Ok(())
    }
}

fn numbers(books: &[PublicBook]) -> Vec<u16> {
    let pieces = books.iter().flat_map(|book| &book.pieces);
    pieces.map(|piece| piece.number).collect()
}

struct Check<'a> {
    meter: Meter,
    /// Whether each describes people.
    kinds: HashMap<u16, bool>,
    plans: HashMap<u16, Option<&'a Plan<u16>>>,
    /// How many each piece has.
    sections: HashMap<u16, usize>,
    pictures: usize,
    pictures_used: HashSet<u16>,
    explicit: bool,
}

impl Check<'_> {
    fn picture(&mut self, picture: Option<u16>) -> Result<(), StoryProblem> {
        self.pictures_used.extend(picture);
        let is_known = picture.is_none_or(|number| usize::from(number) < self.pictures);
        known(StoryPart::Pictures, is_known)
    }

    fn sections(&mut self, sections: &[PublicSection]) -> Result<(), StoryProblem> {
        count(StoryPart::Sections, sections.len(), STORY_LIMITS.sections)?;
        sections.iter().try_for_each(|s| {
            place(s.place.unwrap_or_default())?;
            self.meter.titled(StoryPart::Sections, &s.title, &s.text)?;
            self.meter.traits(&s.traits)
        })
    }

    fn piece(&mut self, piece: &PublicPiece) -> Result<(), StoryProblem> {
        let limits = &STORY_LIMITS;
        let people = match piece.kind {
            PublicKindRef::BuiltIn(kind) => kind == BuiltInKind::Person,
            PublicKindRef::Own(number) => {
                let kind = self.kinds.get(&number).copied();
                kind.ok_or(StoryProblem::Missing {
                    part: StoryPart::Kinds,
                })?
            }
        };
        if self.explicit {
            match piece.age {
                // Whatever the kind says it is.
                Some(0..18) => return Err(StoryProblem::Underage),
                None if people || piece.voice.is_some() => return Err(StoryProblem::AgeNeeded),
                _ => {}
            }
        }
        self.picture(piece.picture)?;
        self.meter
            .heading(&piece.name, &piece.summary, &piece.tags)?;
        self.meter.nicknames(&piece.nicknames)?;
        self.sections(&piece.sections)?;
        self.meter.usage(&piece.usage)?;
        place(piece.place)?;
        count(StoryPart::Links, piece.links.len(), limits.links)?;
        for link in &piece.links {
            known(StoryPart::Links, self.plans.contains_key(link))?;
        }
        count(StoryPart::Ties, piece.ties.len(), limits.ties)?;
        for tie in &piece.ties {
            self.meter.tie(&tie.name, &tie.what, &tie.line)?;
            let is_known = tie.to.is_none_or(|to| self.plans.contains_key(&to));
            known(StoryPart::Ties, is_known)?;
        }
        if let Some(voice) = &piece.voice {
            percent(StoryPart::Openings, voice.talkativeness)?;
            self.meter
                .text(StoryPart::Name, &voice.called, limits.name)?;
            self.meter
                .text(StoryPart::Examples, &voice.examples, limits.text)?;
            count(StoryPart::Openings, voice.openings.len(), limits.openings)?;
            for opening in &voice.openings {
                self.meter
                    .titled(StoryPart::Openings, &opening.title, &opening.text)?;
                self.meter.stamp(opening.stamp.as_ref())?;
            }
        }
        let Some(plan) = &piece.plan else {
            return Ok(());
        };
        self.meter.plan(plan)?;
        for start in &plan.starts {
            if let Start::AfterEvent { event, outcome } = start {
                let other = self.plans.get(event).copied().flatten();
                let has = |wanted: &u16| {
                    other.is_some_and(|plan| plan.outcomes.iter().any(|o| o.id == *wanted))
                };
                let is_known = other.is_some() && outcome.as_ref().is_none_or(has);
                known(StoryPart::Starts, is_known)?;
            }
        }
        if let Some(Reveals { piece, section }) = plan.reveals {
            let all = self.sections.get(&piece).copied().unwrap_or(0);
            known(StoryPart::Plan, usize::from(section) < all)?;
        }
        Ok(())
    }

    fn maps(&mut self, maps: &PublicMaps, books: &[PublicBook]) -> Result<(), StoryProblem> {
        count(StoryPart::Books, books.len(), 1)?;
        self.picture(maps.picture)?;
        for picture in maps.pictures() {
            self.picture(Some(picture))?;
        }
        let pieces = numbers(books);
        // A lorebook that says nothing would arrive for no reason.
        if !books.is_empty() && pieces.is_empty() {
            let part = StoryPart::Books;
            return Err(StoryProblem::Unused { part });
        }
        self.meter.heading(&maps.name, &maps.summary, &maps.tags)?;
        maps.check(&mut self.meter, &pieces, true)
    }

    fn map_of_scene(
        &mut self,
        maps: &PublicMaps,
        books: &[PublicBook],
    ) -> Result<(), StoryProblem> {
        // No screen would show these.
        let is_bare = maps.name.expose().is_empty()
            && maps.summary.expose().is_empty()
            && maps.tags.is_empty()
            && maps.picture.is_none();
        if !is_bare {
            let part = StoryPart::Map;
            return Err(StoryProblem::Unused { part });
        }
        for picture in maps.pictures() {
            self.picture(Some(picture))?;
        }
        maps.check(&mut self.meter, &numbers(books), false)
    }

    fn scene(&mut self, scene: &PublicScene) -> Result<(), StoryProblem> {
        let limits = &STORY_LIMITS;
        turns(scene.turns)?;
        self.meter
            .heading(&scene.name, &scene.summary, &scene.tags)?;
        self.picture(scene.picture)?;
        self.sections(&scene.sections)?;

        count(StoryPart::Groups, scene.groups.len(), limits.groups)?;
        let groups = || scene.groups.iter().map(|group| group.number);
        unique(StoryPart::Groups, groups())?;
        for group in &scene.groups {
            self.meter
                .text(StoryPart::Groups, &group.name, limits.title)?;
        }
        count(StoryPart::Cast, scene.cast.len(), limits.cast)?;
        for member in &scene.cast {
            known(StoryPart::Cast, member.piece.voice.is_some())?;
            let is_known = member
                .group
                .is_none_or(|n| groups().any(|group| group == n));
            known(StoryPart::Groups, is_known)?;
        }
        // Like a kind that nothing uses: its name would go out unseen.
        let has_members = |number| scene.cast.iter().any(|m| m.group == Some(number));
        if !groups().all(has_members) {
            let part = StoryPart::Groups;
            return Err(StoryProblem::Unused { part });
        }

        let instructions = &scene.narrator.instructions;
        self.meter
            .text(StoryPart::Narrator, instructions, limits.text)?;
        count(StoryPart::Openings, scene.openings.len(), limits.openings)?;
        let cast: HashSet<u16> = scene.cast.iter().map(|m| m.piece.number).collect();
        for opening in &scene.openings {
            self.meter
                .titled(StoryPart::Openings, &opening.title, &opening.text)?;
            self.meter.stamp(opening.stamp.as_ref())?;
            count(StoryPart::Cast, opening.stage.len(), limits.cast)?;
            let mut named = opening.stage.iter().chain(&opening.speaker);
            known(StoryPart::Cast, named.all(|number| cast.contains(number)))?;
        }

        self.meter.page(&scene.page)?;
        for block in &scene.page.blocks {
            if let Block::Picture { picture, .. } = block {
                self.picture(Some(*picture))?;
            }
        }
        Ok(())
    }
}
