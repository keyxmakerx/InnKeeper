//! The group splits up: several places at once in one story, with one chain of
//! messages. Everybody hears only what was written in their own group, and an AI
//! plays one group after the other.
//!
//! [`as_group`] gives the story as one group sees it. Whatever asks an AI takes its
//! result, so that nothing after it has to know of groups. A story that has never
//! split comes back unchanged.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use inn_protocol::*;
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use super::Story;
use super::scene::is_player;
use crate::stamp::is_valid;

/// The story as one group sees it. For requests only, never to be saved.
#[derive(Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct GroupView {
    /// On stage is this group, and all others are away. If only other people play
    /// here, `playing` is one of theirs.
    pub roleplay: SavedRoleplay,
    /// All of the branch, each message in its place. Those that nobody here heard
    /// are hidden and empty.
    pub branch: Vec<SavedMessage>,
    /// For [`Story::user`].
    pub user: Option<Uuid>,
}

crate::private_debug!(GroupView);

/// Who is where. `None` is the group on stage.
struct Groups(Vec<(Option<Uuid>, HashSet<Uuid>)>);

impl Groups {
    fn of(roleplay: &SavedRoleplay) -> Self {
        let others = roleplay.elsewhere.iter();
        let others: Vec<_> = others
            .map(|group| (Some(group.id), group.people.iter().copied().collect()))
            .collect();
        let is_apart = |id: &Uuid| {
            let mut others = others.iter();
            others.any(|(_, people): &(_, HashSet<Uuid>)| people.contains(id))
        };
        let here = on_stage(roleplay).filter(|id| !is_apart(id)).collect();
        Self([(None, here)].into_iter().chain(others).collect())
    }

    /// None if they are in no group.
    fn with(&self, id: Uuid) -> Option<Option<Uuid>> {
        let mut all = self.0.iter();
        all.find_map(|(group, people)| people.contains(&id).then_some(*group))
    }

    fn people(&self, group: Option<Uuid>) -> Option<&HashSet<Uuid>> {
        let mut all = self.0.iter();
        all.find_map(|(id, people)| (*id == group).then_some(people))
    }
}

pub(super) fn on_stage(roleplay: &SavedRoleplay) -> impl Iterator<Item = Uuid> {
    let stage = roleplay.cast.iter();
    let stage = stage.filter(|member| member.place == Presence::Stage);
    std::iter::once(roleplay.playing).chain(stage.map(|member| member.piece))
}

fn is_persona(roleplay: &SavedRoleplay, id: Uuid) -> bool {
    roleplay.personas.iter().any(|one| one.id == id)
}

/// The personas who heard it, as far as it is known.
pub(super) fn heard_by(roleplay: &SavedRoleplay, message: &SavedMessage) -> Vec<Uuid> {
    let known = match &message.present {
        Present::Known(ids) => ids.as_slice(),
        Present::Unknown => &[],
    };
    let speaker = match message.from {
        Speaker::Persona(id) => Some(id),
        _ => None,
    };
    let known = known.iter().copied().filter(|id| is_persona(roleplay, *id));
    known.chain(speaker).collect()
}

/// In which group each persona counts: those who are in one, and those who are not
/// played any more with whom they were last. Otherwise everybody would hear a whole
/// group once one of it had left the story.
fn where_personas_are(
    roleplay: &SavedRoleplay,
    branch: &[SavedMessage],
    groups: &Groups,
) -> Vec<(Uuid, Option<Uuid>)> {
    let last_with = |id: Uuid| {
        let heard = branch.iter().rev().map(|one| heard_by(roleplay, one));
        let last = heard.into_iter().find(|heard| heard.contains(&id))?;
        let mut with = last.into_iter().filter_map(|other| groups.with(other));
        let first = with.next()?;
        // If those were together then, all of them know what this one heard.
        with.all(|other| other == first).then_some(first)
    };
    let personas = roleplay.personas.iter().map(|one| one.id);
    personas
        .filter_map(|id| Some((id, groups.with(id).or_else(|| last_with(id))?)))
        .collect()
}

/// The story as the group with this id sees it, or for None as the one of whom the
/// user plays. A message is left out if every persona who heard it is in another
/// group now, so everything is back once they meet. None if there is no such group.
///
/// What was made from messages that are left out, such as memories and lines of the
/// Ledger, has to stay out as well: [`left_out`] says which messages those are.
pub fn as_group(
    roleplay: &SavedRoleplay,
    branch: &[SavedMessage],
    group: Option<Uuid>,
) -> Option<GroupView> {
    if roleplay.elsewhere.is_empty() && group.is_none() {
        return Some(GroupView {
            roleplay: roleplay.clone(),
            branch: branch.to_vec(),
            user: None,
        });
    }
    let groups = Groups::of(roleplay);
    let here = groups.people(group)?;
    let gone = gone_from(roleplay, branch, &groups, group);
    let branch = branch
        .iter()
        .map(|message| match gone.contains(&message.id) {
            true => emptied(message),
            false => message.clone(),
        });
    let branch = branch.collect();

    let mut view = roleplay.clone();
    let mut user = None;
    if group.is_some() {
        // The user's own come first, then whom nobody else plays any more.
        let rank = |one: &&RoleplayPersona| match one.kind {
            PersonaKind::Persona | PersonaKind::Character => 0,
            PersonaKind::Left => 1,
            PersonaKind::Player => 2,
        };
        let there = roleplay.personas.iter();
        let playing = there.filter(|p| here.contains(&p.id)).min_by_key(rank)?;
        view.playing = playing.id;
        if playing.kind == PersonaKind::Player {
            user = Some(roleplay.playing);
        }
        let main = groups.people(None)?;
        let mut order: Vec<Uuid> = on_stage(roleplay).filter(|id| main.contains(id)).collect();
        order.dedup();
        view.elsewhere.retain(|other| Some(other.id) != group);
        view.elsewhere.push(Elsewhere {
            id: Uuid::nil(),
            people: order,
        });
    }
    place(&mut view, here);
    Some(GroupView {
        roleplay: view,
        branch,
        user,
    })
}

/// The messages that this group is not given.
fn gone_from(
    roleplay: &SavedRoleplay,
    branch: &[SavedMessage],
    groups: &Groups,
    group: Option<Uuid>,
) -> HashSet<Uuid> {
    let personas = where_personas_are(roleplay, branch, groups);
    let is_gone = |message: &&SavedMessage| {
        // What the user wants to hold from then on holds everywhere.
        let holds = message.out_of_character.is_some_and(|mark| mark.standing);
        let heard = heard_by(roleplay, message);
        let mut by = personas.iter().filter(|(id, _)| heard.contains(id));
        let is_elsewhere = by.clone().next().is_some() && by.all(|(_, at)| *at != group);
        is_elsewhere && !(holds && !by_player(roleplay, message))
    };
    let gone = branch.iter().filter(is_gone);
    gone.map(|message| message.id).collect()
}

/// The messages of which this voice is told nothing now, because they were heard only
/// in other groups. Give them to the Ledger and to memory for each request, with the
/// whole branch. `roleplay` is the one that [`as_group`] gives for the group whose turn
/// it is.
pub fn left_out(roleplay: &SavedRoleplay, branch: &[SavedMessage], voice: Audience) -> Vec<Uuid> {
    if roleplay.elsewhere.is_empty() {
        return Vec::new();
    }
    let group = group_seen(roleplay, branch, voice);
    let gone = gone_from(roleplay, branch, &Groups::of(roleplay), group);
    let gone = branch.iter().filter(|one| gone.contains(&one.id));
    gone.map(|one| one.id).collect()
}

/// For each group, the one on stage first, the messages that it is not given. Empty
/// for a story that is not split. Memory never joins what two groups know.
pub fn left_out_of_each(roleplay: &SavedRoleplay, branch: &[SavedMessage]) -> Vec<Vec<Uuid>> {
    if roleplay.elsewhere.is_empty() {
        return Vec::new();
    }
    let groups = Groups::of(roleplay);
    let all = groups.0.iter().map(|(group, _)| {
        let gone = gone_from(roleplay, branch, &groups, *group);
        let gone = branch.iter().filter(|one| gone.contains(&one.id));
        gone.map(|one| one.id).collect()
    });
    all.collect()
}

/// Somebody was not there for this message after all: "Stay here", once the others have
/// gone on. They do not hear it, and what the AI noted about them in it is gone. What
/// they wrote themselves stays theirs. Memory has to hear of it too:
/// [`crate::memory::Action::Unheard`].
///
/// Call it only while [`Present`] is known. Where it is not, nothing changes.
pub fn unheard(message: &SavedMessage, who: Uuid) -> SavedMessage {
    let mut message = message.clone();
    let is_own = matches!(message.from,
        Speaker::Persona(id) | Speaker::Character(id) if id == who);
    if let Present::Known(ids) = &mut message.present
        && !is_own
    {
        ids.retain(|id| *id != who);
        let notes = &mut message.ledger.changes;
        notes.retain(|note| note.whose != who || note.by_hand);
    }
    message
}

/// The group on stage, or for a question out of character that of the player who has
/// asked.
fn group_seen(roleplay: &SavedRoleplay, branch: &[SavedMessage], voice: Audience) -> Option<Uuid> {
    let mut newest = branch.iter().rev();
    let newest = newest.find(|one| !one.hidden && !one.text.expose().trim().is_empty());
    let asker = newest.filter(|one| voice == Audience::Outside && one.out_of_character.is_some());
    match asker.map(|one| one.from) {
        Some(Speaker::Persona(id)) => Groups::of(roleplay).with(id).flatten(),
        _ => None,
    }
}

fn by_player(roleplay: &SavedRoleplay, message: &SavedMessage) -> bool {
    matches!(message.from, Speaker::Persona(id) if is_player(roleplay, id))
}

/// Puts these on stage, and whoever is in another group away.
fn place(roleplay: &mut SavedRoleplay, here: &HashSet<Uuid>) {
    let apart = roleplay.elsewhere.iter().flat_map(|group| &group.people);
    let apart: HashSet<Uuid> = apart.copied().collect();
    // Whom the user has played until now may be in no cast yet.
    for persona in &roleplay.personas {
        let is_used = here.contains(&persona.id) || apart.contains(&persona.id);
        let is_known = roleplay.cast.iter().any(|one| one.piece == persona.id);
        if is_used && !is_known && persona.id != roleplay.playing {
            roleplay.cast.push(RoleplayMember {
                piece: persona.id,
                place: Presence::Away,
                muted: true,
                group: None,
                voice: VoiceSettings::default(),
            });
        }
    }
    for member in &mut roleplay.cast {
        if here.contains(&member.piece) {
            member.place = Presence::Stage;
        } else if member.place == Presence::Stage || apart.contains(&member.piece) {
            member.place = Presence::Away;
        }
    }
}

/// Keeps the place in the branch, so that positions still fit, and says nothing.
fn emptied(message: &SavedMessage) -> SavedMessage {
    let over = |change: &EventChange| {
        // An event is told where it began. It must not begin here a second time.
        let change = match change.change {
            EventStep::Missed => return None,
            EventStep::Started | EventStep::Ended { .. } => EventChange {
                event: change.event,
                change: EventStep::Ended { outcome: None },
            },
        };
        Some(change)
    };
    let mut empty = message.clone();
    empty.empty();
    empty.revision = message.revision;
    empty.events = message.events.iter().filter_map(over).collect();
    empty.begins_stretch = false;
    empty
}

/// The story as the group of whoever is asked sees it: the one on stage, or for a
/// question out of character that of the player who has asked. So no request holds
/// another group's messages, even if nobody has called [`as_group`] before.
pub(crate) fn as_seen(story: &Story, voice: Audience) -> Cow<'_, Story> {
    let saved = &story.roleplay;
    if saved.elsewhere.is_empty() {
        return Cow::Borrowed(story);
    }
    let group = group_seen(saved, &story.branch, voice);
    let view = as_group(saved, &story.branch, group);
    // Never the whole story because a group is not found.
    let on_stage = || as_group(saved, &story.branch, None);
    let Some(view) = view.or_else(on_stage) else {
        return Cow::Borrowed(story);
    };
    Cow::Owned(Story {
        roleplay: view.roleplay,
        branch: view.branch,
        user: view.user.or(story.user),
        ..story.clone()
    })
}

/// People leave their group for another place. `going` are those of one group, and
/// whoever is not in the group of the first of them stays where they are. `id` is
/// new. Whoever is left without a persona is away. Nothing changes if all of them
/// go, because then the group is still one.
pub fn split(roleplay: &SavedRoleplay, going: &[Uuid], id: Uuid) -> SavedRoleplay {
    let mut now = roleplay.clone();
    let groups = Groups::of(roleplay);
    let from = going.first().and_then(|first| groups.with(*first));
    let Some((from, people)) = from.and_then(|from| Some((from, groups.people(from)?))) else {
        return now;
    };
    let goes = |one: &Uuid| going.contains(one) && people.contains(one);
    let order = in_order(roleplay, people);
    let (going, staying): (Vec<Uuid>, Vec<Uuid>) = order.into_iter().partition(goes);
    if staying.is_empty() {
        return now;
    }
    let has_persona = |all: &[Uuid]| all.iter().any(|one| is_persona(roleplay, *one));
    let (here, apart) = match from {
        // Whom the user plays stays on their screen, also when they are the ones who go.
        None if going.contains(&roleplay.playing) => (going, staying),
        None => (staying, going),
        // Those who stay keep the group, or those who go if nobody else plays there.
        Some(group) => {
            let (kept, new) = match has_persona(&staying) {
                true => (staying, going),
                false => (going, Vec::new()),
            };
            if let Some(one) = now.elsewhere.iter_mut().find(|one| one.id == group) {
                one.people = kept;
            }
            let here = in_order(roleplay, groups.people(None).unwrap_or(&HashSet::new()));
            (here, new)
        }
    };
    if has_persona(&apart) {
        now.elsewhere.push(Elsewhere { id, people: apart });
    }
    place(&mut now, &here.into_iter().collect());
    now
}

/// In the order of the cast, the one whom the user plays first.
fn in_order(roleplay: &SavedRoleplay, people: &HashSet<Uuid>) -> Vec<Uuid> {
    let cast = roleplay.cast.iter().map(|member| member.piece);
    let personas = roleplay.personas.iter().map(|one| one.id);
    let mut seen = HashSet::new();
    std::iter::once(roleplay.playing)
        .chain(cast)
        .chain(personas)
        .filter(|id| people.contains(id) && seen.insert(*id))
        .collect()
}

/// Everybody in the group of this one, or None if they are in no group.
pub(super) fn group_of(roleplay: &SavedRoleplay, id: Uuid) -> Option<Vec<Uuid>> {
    let groups = Groups::of(roleplay);
    let people = groups.people(groups.with(id)?)?;
    Some(in_order(roleplay, people))
}

/// Two groups meet. `one` stays, and None is the group on stage, which always does.
pub fn join(roleplay: &SavedRoleplay, one: Option<Uuid>, other: Option<Uuid>) -> SavedRoleplay {
    let (one, other) = match other {
        None => (None, one),
        Some(_) => (one, other),
    };
    let mut now = roleplay.clone();
    let groups = Groups::of(roleplay);
    let (Some(first), Some(second)) = (groups.people(one), groups.people(other)) else {
        return now;
    };
    if one == other {
        return now;
    }
    let both: HashSet<Uuid> = first.union(second).copied().collect();
    now.elsewhere.retain(|group| Some(group.id) != other);
    match now.elsewhere.iter_mut().find(|group| Some(group.id) == one) {
        Some(group) => group.people = in_order(roleplay, &both),
        None => place(&mut now, &both),
    }
    now
}

/// The user plays this persona of theirs, who is in another group. That group goes
/// on stage, and the one that was there gets `id`, which is new. Unchanged if the
/// persona is in no other group.
pub fn play_elsewhere(roleplay: &SavedRoleplay, persona: Uuid, id: Uuid) -> SavedRoleplay {
    let mut now = roleplay.clone();
    let groups = Groups::of(roleplay);
    let own = roleplay.personas.iter();
    let is_own = own
        .clone()
        .any(|p| p.id == persona && p.kind != PersonaKind::Player);
    let Some(group) = groups.with(persona).flatten().filter(|_| is_own) else {
        return now;
    };
    let (Some(here), Some(there)) = (groups.people(None), groups.people(Some(group))) else {
        return now;
    };
    now.elsewhere.retain(|one| one.id != group);
    now.elsewhere.push(Elsewhere {
        id,
        people: in_order(roleplay, here),
    });
    now.playing = persona;
    place(&mut now, there);
    now
}

/// Who was where after the last of these messages, for going back in the story:
/// those whose newest message is the same one were together. A group gets the id of
/// that message. Unchanged if nobody knows who was there.
///
/// Whoever is away now and was not in a group of their own then is away.
pub fn groups_at(roleplay: &SavedRoleplay, branch: &[SavedMessage]) -> SavedRoleplay {
    let is_deleted = |one: &SavedMessage| one.hidden && one.text.expose().is_empty();
    let heard: Vec<(Uuid, &[Uuid])> = branch
        .iter()
        .rev()
        .filter(|one| !is_deleted(one))
        .map_while(|one| match &one.present {
            Present::Known(ids) => Some((one.id, ids.as_slice())),
            Present::Unknown => None,
        })
        .collect();
    let mut now = roleplay.clone();
    let Some((newest, last)) = heard.first().copied() else {
        return now;
    };
    let newest_of = |id: Uuid| {
        let mut heard = heard.iter();
        heard.find_map(|(message, ids)| ids.contains(&id).then_some(*message))
    };
    let groups = Groups::of(roleplay);
    // Without a message of their own, whoever stayed cannot be told from whoever left.
    let may_be_apart = |id: Uuid| roleplay.may_split && groups.with(id).is_some();
    // If nobody has heard the user's own yet, only others were there last, or the user
    // has taken another persona since.
    let is = |id: &Uuid, of_other: bool| {
        let mut all = roleplay.personas.iter();
        all.any(|one| {
            let is_other = matches!(one.kind, PersonaKind::Player | PersonaKind::Left);
            one.id == *id && is_other == of_other
        })
    };
    let of_others = roleplay.may_split
        && last.iter().any(|id| is(id, true))
        && !last.iter().any(|id| is(id, false));
    let here = newest_of(roleplay.playing).or((!of_others).then_some(newest));
    let mut apart: Vec<Uuid> = Vec::new();
    for persona in roleplay.personas.iter().map(|one| one.id) {
        let was_last = last.contains(&persona);
        let at = newest_of(persona).filter(|at| Some(*at) != here && !apart.contains(at));
        if let Some(at) = at.filter(|_| was_last || may_be_apart(persona)) {
            apart.push(at);
        }
    }
    let together = |message: Uuid| -> HashSet<Uuid> {
        let cast = roleplay.cast.iter().map(|member| member.piece);
        let personas = roleplay.personas.iter().map(|one| one.id);
        let all = cast.chain(personas);
        all.filter(|id| newest_of(*id) == Some(message)).collect()
    };
    now.elsewhere = apart
        .into_iter()
        .map(|at| Elsewhere {
            id: at,
            people: in_order(roleplay, &together(at)),
        })
        .collect();
    let mut on_stage = match here {
        Some(here) => together(here),
        None => {
            let unheard = groups.people(None).into_iter().flatten().copied();
            unheard.filter(|id| newest_of(*id).is_none()).collect()
        }
    };
    on_stage.insert(roleplay.playing);
    place(&mut now, &on_stage);
    now
}

/// The time and place that hold for a group, from its view of the branch. The first
/// message of a group after it has split or met carries all of it.
pub fn stamp_of(branch: &[SavedMessage]) -> Option<Stamp> {
    let mut stamps = branch.iter().rev().filter(|message| !message.hidden);
    stamps.find_map(|message| {
        let stamp = &message.stamp.as_ref()?.stamp;
        is_valid(stamp).then(|| stamp.clone())
    })
}

/// For each message the time and place that held for the group that heard it, by its
/// id. Empty for a story that never split: there each message is where the newest
/// stamp before it says.
pub fn stamps_held(roleplay: &SavedRoleplay, branch: &[SavedMessage]) -> Vec<(Uuid, Stamp)> {
    let mut has_split = !roleplay.elsewhere.is_empty();
    if !has_split && !roleplay.may_split {
        return Vec::new();
    }
    // Positions in the branch of the newest stamps.
    let mut newest: Option<usize> = None;
    let mut for_all: Option<usize> = None;
    let mut heard_in: HashMap<Uuid, usize> = HashMap::new();
    let mut held = Vec::new();
    for (at, message) in branch.iter().enumerate() {
        let here = heard_by(roleplay, message);
        let present = match &message.present {
            Present::Known(ids) => ids.as_slice(),
            Present::Unknown => &[],
        };
        if stamp_of(std::slice::from_ref(message)).is_some() {
            newest = Some(at);
            for id in here.iter().chain(present) {
                heard_in.insert(*id, at);
            }
            if message.present == Present::Unknown {
                for_all = Some(at);
            }
        }
        let among = |ids: &[Uuid]| {
            let heard = ids.iter().filter_map(|id| heard_in.get(id).copied());
            heard.chain(for_all).max()
        };
        let own = among(&here);
        // Whoever has just come in is where those are who are with them.
        let holds = match message.present {
            Present::Unknown => newest,
            Present::Known(_) => own.or_else(|| among(present)),
        };
        let Some(holds) = holds else { continue };
        let stamp = |at: usize| branch[at].stamp.as_ref().map(|one| &one.stamp);
        if let (Some(own), Some(newest)) = (own, newest) {
            // The newest one is of a group in which none of them were.
            let others = heard_by(roleplay, &branch[newest]);
            let is_apart = !here.is_empty() && !others.is_empty();
            has_split |= is_apart
                && message.present != Present::Unknown
                && !others.iter().any(|id| here.contains(id))
                && stamp(own) != stamp(newest);
        }
        held.extend(stamp(holds).map(|stamp| (message.id, stamp.clone())));
    }
    if has_split { held } else { Vec::new() }
}

#[cfg(test)]
mod tests;
