//! What a private share holds. The sender's browser locks it under the secret in
//! the link, so the server never reads it, unless the receiver reports it.
//!
//! It is a type of its own and not a part of [`PublicStory`]. If messages could
//! stand in a published item, a chat could end up in the library.

use std::collections::HashSet;

use super::limits::{Meter, count, unique, within};
use super::*;
use crate::{AuthorNote, Presence, ROLEPLAY_LIMITS};

/// What fits in a share, beside [`STORY_LIMITS`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ShareLimits {
    pub messages: u32,
    /// All messages and instructions together, in bytes of UTF-8.
    pub text_bytes: u32,
    /// All pictures together, in base64.
    pub picture_bytes: u32,
}

pub const SHARE_LIMITS: ShareLimits = ShareLimits {
    messages: 20_000,
    text_bytes: 12_000_000,
    picture_bytes: 40_000_000,
};

/// A copy of a character, a lorebook or a whole story for one other person.
///
/// Like a published item it is a list of what goes along. There is no field for
/// a private id, a model, a service, the time a message was written, a hidden or
/// out-of-character message, another version or what an AI thought.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Share {
    /// The sender says that it holds sexual content. Then everyone in it needs a
    /// stated age of 18 or over.
    pub explicit: bool,
    /// The sender says that whoever appears only in the messages is an adult.
    pub adults_in_messages: bool,
    pub story: PublicStory,
    /// Only for a whole story, which has a scene as its body.
    #[serde(deserialize_with = "Option::deserialize")]
    pub play: Option<SharedPlay>,
    /// In base64, in the order of their numbers in the story. The browser draws
    /// each one anew before it shows or saves it.
    #[ts(as = "Vec<String>")]
    pub pictures: Vec<Private<String>>,
}

/// What a story has beyond its scene. No text, unless the user ticked it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SharedPlay {
    /// Whoever a person played and the messages name. The rest stay behind.
    pub people: Vec<SharedPerson>,
    /// Where the cast is now. Whoever is not in the list is away.
    pub places: Vec<SharedPlace>,
    /// See [`SavedRoleplay::lore_fits`](crate::SavedRoleplay::lore_fits).
    pub lore_fits: bool,
    /// The branch on screen, oldest first.
    pub messages: Vec<SharedMessage>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub note: Option<AuthorNote>,
    #[ts(as = "String")]
    pub instructions: Private<String>,
    #[ts(as = "String")]
    pub closing: Private<String>,
}

/// Somebody a person played. Nothing of the persona but this goes along.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SharedPerson {
    /// Empty if the receiver takes their place. `{{user}}` then stands for them
    /// in the messages.
    #[ts(as = "String")]
    pub name: Private<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub age: Option<u32>,
    /// The number of the cast member, if the person played one. The name and age
    /// are then empty, because the piece has them.
    #[serde(deserialize_with = "Option::deserialize")]
    pub character: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SharedPlace {
    /// The number of a cast member.
    pub character: u16,
    pub place: Presence,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct SharedMessage {
    pub from: SharedSpeaker,
    /// The name shown on it. Empty for the narrator, and for someone whose place
    /// the receiver takes.
    #[ts(as = "String")]
    pub name: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    /// People and cast members. None if nobody knows, so that every character
    /// reads it. Never left out of the data, because the wrong guess would tell a
    /// secret.
    #[serde(deserialize_with = "Option::deserialize")]
    pub present: Option<Vec<SharedSpeaker>>,
    /// The time and place in the story.
    #[serde(deserialize_with = "Option::deserialize")]
    pub stamp: Option<Stamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SharedSpeaker {
    /// Counted from 0 among the people.
    Person(u16),
    /// The number of a cast member.
    Character(u16),
    /// A character who is no longer in the story. Only the name says who.
    Gone,
    Narrator,
}

/// What a user keeps about a private share, in a record of the kind `share`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export)]
pub enum KeptShare {
    Sent {
        /// The server's id for it, to stop it.
        id: Uuid,
        /// What was shared, as it was called then.
        #[ts(as = "String")]
        name: Private<String>,
        /// Seconds since 1970, as the server counts days. The link works on
        /// that day too.
        #[ts(type = "number")]
        last_day: u64,
    },
    /// Kept with the exact bytes that came, because a report needs them.
    Received {
        /// From the link.
        #[ts(as = "String")]
        secret: Private<String>,
        /// Lets this browser fetch the copy again until it is done. In base64.
        #[ts(as = "String")]
        token: Private<String>,
        /// The locked copy, saved as a picture of this record. None until it
        /// has arrived.
        copy: Option<Uuid>,
        /// The last day for a report. None until the server has said it.
        #[ts(type = "number | null")]
        last_day: Option<u64>,
        /// When it was opened, in milliseconds since 1970.
        #[ts(type = "number")]
        opened: u64,
        /// The user has taken a copy of what is in it.
        taken: bool,
        reported: bool,
    },
}

/// What the receiver sees before anything else of a share.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct ShareStatement {
    pub explicit: bool,
    /// The stated ages of everyone in it, youngest first.
    pub ages: Vec<u32>,
    /// How many have no stated age.
    pub without_age: u32,
    /// Whoever appears only in the messages is in none of these numbers.
    pub messages: u32,
}

impl Share {
    /// The sender's browser calls this before locking it, and the receiver's
    /// before showing any of it.
    pub fn check(&self) -> Result<ShareStatement, StoryProblem> {
        self.story.check(self.explicit, self.pictures.len())?;
        self.check_pictures()?;
        // Maps go to one person with their story, and by themselves only into the
        // library. No screen would show these before they are taken.
        if matches!(self.story.body, PublicBody::Map(_)) {
            let part = StoryPart::Map;
            return Err(StoryProblem::Unused { part });
        }
        if let Some(play) = &self.play {
            let PublicBody::Scene(scene) = &self.story.body else {
                let part = StoryPart::Cast;
                return Err(StoryProblem::Missing { part });
            };
            play.check(scene)?;
            if self.explicit {
                let ages = || play.people.iter().filter(|one| one.character.is_none());
                if ages().any(|one| one.age.is_some_and(|age| age < 18)) {
                    return Err(StoryProblem::Underage);
                }
                let unstated = ages().any(|one| one.age.is_none());
                if unstated || !(play.messages.is_empty() || self.adults_in_messages) {
                    return Err(StoryProblem::AgeNeeded);
                }
            }
        }
        Ok(self.statement())
    }

    fn check_pictures(&self) -> Result<(), StoryProblem> {
        let most = SHARE_LIMITS.picture_bytes;
        let sizes = self.pictures.iter().map(|one| one.expose().len());
        if sizes.sum::<usize>() > most as usize {
            return Err(StoryProblem::TooBig { most });
        }
        Ok(())
    }

    fn statement(&self) -> ShareStatement {
        let is_person = |piece: &&PublicPiece| {
            piece.voice.is_some()
                || piece.age.is_some()
                || match piece.kind {
                    PublicKindRef::BuiltIn(kind) => kind == BuiltInKind::Person,
                    PublicKindRef::Own(number) => {
                        let mut kinds = self.story.kinds.iter();
                        kinds.any(|kind| kind.number == number && kind.people)
                    }
                }
        };
        let in_story = self.story.pieces().filter(is_person).map(|one| one.age);
        let played = self.play.iter().flat_map(|play| &play.people);
        let played = played.filter(|one| one.character.is_none());
        let everyone: Vec<Option<u32>> = in_story.chain(played.map(|one| one.age)).collect();
        let mut ages: Vec<u32> = everyone.iter().copied().flatten().collect();
        ages.sort_unstable();
        ShareStatement {
            explicit: self.explicit,
            without_age: size(everyone.len() - ages.len()),
            messages: size(self.play.as_ref().map_or(0, |play| play.messages.len())),
            ages,
        }
    }
}

fn size(len: usize) -> u32 {
    u32::try_from(len).unwrap_or(u32::MAX)
}

impl SharedPerson {
    /// Whether the receiver takes their place.
    fn is_open(&self) -> bool {
        self.character.is_none() && self.name.expose().trim().is_empty()
    }
}

/// The mark that the receiver's name takes the place of.
pub const USER_MARK: &str = "{{user}}";

/// How long a text can get once a name stands in place of each mark.
fn length_with_a_name(text: &str) -> usize {
    let grows = (STORY_LIMITS.name as usize).saturating_sub(USER_MARK.len());
    text.chars().count() + text.matches(USER_MARK).count() * grows
}

impl SharedPlay {
    fn check(&self, scene: &PublicScene) -> Result<(), StoryProblem> {
        let missing = |part| Err(StoryProblem::Missing { part });
        let limits = &STORY_LIMITS;
        let mut meter = Meter::public(SHARE_LIMITS.text_bytes);
        // The receiver must be able to save it with their own name in it.
        let mut grown = 0;
        let mut written = |meter: &mut Meter, part, text: &Private<String>| {
            meter.text(part, text, limits.text)?;
            let length = length_with_a_name(text.expose());
            if length > limits.text as usize {
                let most = limits.text;
                return Err(StoryProblem::TooLong { part, most });
            }
            grown += length;
            let most = SHARE_LIMITS.text_bytes;
            if grown > most as usize {
                return Err(StoryProblem::TooBig { most });
            }
            Ok(())
        };
        let cast: HashSet<u16> = scene.cast.iter().map(|one| one.piece.number).collect();

        let part = StoryPart::Personas;
        count(part, self.people.len(), ROLEPLAY_LIMITS.personas)?;
        for person in &self.people {
            meter.text(part, &person.name, limits.name)?;
            if person.character.is_some_and(|one| !cast.contains(&one)) {
                return missing(StoryPart::Cast);
            }
            // No screen would show them, because the piece has its own.
            let has_more = person.age.is_some() || !person.name.expose().is_empty();
            if person.character.is_some() && has_more {
                return Err(StoryProblem::Unused { part });
            }
        }
        // The receiver can take one place only.
        if self.people.iter().filter(|one| one.is_open()).count() > 1 {
            return Err(StoryProblem::Repeated { part });
        }
        unique(part, self.people.iter().filter_map(|one| one.character))?;

        unique(StoryPart::Cast, self.places.iter().map(|one| one.character))?;
        if !self.places.iter().all(|one| cast.contains(&one.character)) {
            return missing(StoryPart::Cast);
        }

        let part = StoryPart::Message;
        count(part, self.messages.len(), SHARE_LIMITS.messages)?;
        let mut named = HashSet::new();
        for message in &self.messages {
            meter.text(StoryPart::Name, &message.name, limits.name)?;
            written(&mut meter, part, &message.text)?;
            meter.stamp(message.stamp.as_ref())?;
            let present = message.present.as_deref().unwrap_or_default();
            count(
                StoryPart::Cast,
                present.len(),
                limits.cast + ROLEPLAY_LIMITS.personas,
            )?;
            unique(StoryPart::Cast, present.iter())?;
            let is_somebody = |one: &SharedSpeaker| {
                matches!(one, SharedSpeaker::Person(_) | SharedSpeaker::Character(_))
            };
            if !present.iter().all(is_somebody) {
                return missing(StoryPart::Cast);
            }
            for speaker in present.iter().chain([&message.from]) {
                match speaker {
                    SharedSpeaker::Person(at) if usize::from(*at) >= self.people.len() => {
                        return missing(StoryPart::Personas);
                    }
                    SharedSpeaker::Person(at) => {
                        named.insert(*at);
                    }
                    SharedSpeaker::Character(number) if !cast.contains(number) => {
                        return missing(StoryPart::Cast);
                    }
                    _ => {}
                }
            }
            // The receiver would never see such a name.
            let is_nameless = match message.from {
                SharedSpeaker::Narrator => true,
                SharedSpeaker::Person(at) => self.people[usize::from(at)].is_open(),
                SharedSpeaker::Character(_) | SharedSpeaker::Gone => false,
            };
            if is_nameless && !message.name.expose().is_empty() {
                let part = StoryPart::Name;
                return Err(StoryProblem::Unused { part });
            }
        }
        if named.len() < self.people.len() {
            let part = StoryPart::Personas;
            return Err(StoryProblem::Unused { part });
        }

        let part = StoryPart::Instructions;
        for text in [&self.instructions, &self.closing] {
            written(&mut meter, part, text)?;
        }
        if let Some(note) = &self.note {
            within(part, note.below, 0, limits.messages)?;
            written(&mut meter, part, &note.text)?;
        }
        Ok(())
    }
}
