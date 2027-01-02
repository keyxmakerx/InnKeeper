//! What is different for good once an encounter is over: one short question to the model
//! that also writes memories, and what a yes to its answer would write.
//!
//! Nothing here changes the story. Each answer becomes a version that waits for the person,
//! as [`super::since`] writes them. The model has to quote the words that show it, and what
//! can't be found in the messages is left out. In made-up scenes this kept most of what had
//! passed again out of it. Change the wording only with new trials.

use inn_protocol::{
    Because, BuiltInKind, EventStep, KindRef, NarratorStyle, OWN_LIMITS, OwnBy, OwnChange,
    OwnContent, OwnKind, OwnPiece, OwnState, Piece, Present, Private, Reader, SavedMessage,
    Section, Speaker, Start, StoryPart, StoryProblem, Tidying,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::kinds::new_piece;
use super::own::{BranchStep, OwnBefore, OwnWrites, has_no_secret, holding_on, print_of};
use super::reading::Audience;
use super::scene::{Story, called, scene_for, usage_in};
use crate::memory::text::one_line;
use crate::private_debug;
use crate::talk::is_told_no;
use crate::text::estimate_tokens;
use crate::thoughts::ThoughtReader;

const ASK: &str = include_str!("stays.txt");
/// An answer has about 250.
const MOST_TOKENS: u32 = 700;
/// Tokens of the messages that go along, the newest first.
const MOST_READ: usize = 3_000;
const MOST: usize = 3;
const LONGEST_NAME: usize = 60;
const LONGEST_LINE: usize = 200;
/// Fewer words of a quote are found in every scene.
const LEAST_QUOTED: usize = 3;
/// The section that a yes writes into.
const TITLE: &str = "What has changed";

/// One question about what an encounter has changed.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct StaysQuestion {
    #[ts(as = "String")]
    pub instructions: Private<String>,
    #[ts(as = "String")]
    pub text: Private<String>,
    pub most_tokens: u32,
    pub event: Uuid,
    /// Not sent: the messages in it, as they were.
    pub messages: Vec<Because>,
}

private_debug!(StaysQuestion);

/// The question about an encounter that has ended on this branch. None if there is nothing
/// to ask: the person said no or stop in it, or doesn't want an AI to suggest changes, or
/// it was no encounter. `story` is from [`super::pieces_here`].
pub fn ask_what_stays(story: &Story, event: Uuid) -> Option<StaysQuestion> {
    if !may_suggest(story) {
        return None;
    }
    encounter(story, event)?;
    let lines = lines_of(story, event)?;
    if lines.len() < 2 || was_told_no(story, &lines) {
        return None;
    }

    let mut read = Vec::new();
    let mut tokens = 0;
    for line in lines.iter().rev() {
        let who = match line.name.expose().trim() {
            "" => "Narrator",
            name => name,
        };
        let text = format!("{who}: {}", line.text.expose().trim());
        tokens += estimate_tokens(&text);
        if tokens > MOST_READ && !read.is_empty() {
            break;
        }
        read.push((line, text));
    }
    read.reverse();

    let people: Vec<&str> = people(story)
        .filter(|one| !one.spoiler)
        .map(called)
        .collect();
    let scene: Vec<&str> = read.iter().map(|(_, text)| text.as_str()).collect();
    let text = format!(
        "The people: {}.\n\n# The scene\n{}",
        people.join(", "),
        scene.join("\n")
    );
    Some(StaysQuestion {
        instructions: ASK.trim().to_owned().into(),
        text: text.into(),
        most_tokens: MOST_TOKENS,
        event,
        messages: read.iter().map(|(line, _)| because(line)).collect(),
    })
}

#[derive(Deserialize)]
struct Answer {
    changes: Vec<Change>,
}

#[derive(Deserialize)]
struct Change {
    #[serde(default)]
    kind: String,
    who: String,
    now: String,
    quote: String,
    #[serde(default)]
    was: String,
    #[serde(default)]
    lasts: String,
}

/// The versions to write, each a change of its own that waits for a yes. `new_id` gives a
/// new random id. Empty if the messages are not as they were when it was asked, and None if
/// the answer can't be read, such as one that was cut off.
///
/// Nobody learns anything by a yes who was not there: beside the narrator only the one whom
/// it is about reads it, and only if they heard all of it.
pub fn read_what_stays(
    story: &Story,
    own: &[OwnPiece],
    asked: &StaysQuestion,
    answer: &str,
    now: u64,
    new_id: &mut dyn FnMut() -> Uuid,
) -> Option<Vec<OwnPiece>> {
    let mut thoughts = ThoughtReader::new(false);
    let answer = thoughts.push(answer) + &thoughts.finish();
    let json = answer.find('{').zip(answer.rfind('}'));
    let json = json.and_then(|(from, to)| answer.get(from..=to));
    let answer = json.and_then(|json| serde_json::from_str::<Answer>(json).ok())?;
    let Some(event) = encounter(story, asked.event) else {
        return Some(Vec::new());
    };
    // The person can have gone on, back or switched it off meanwhile.
    let is_as_asked = |one: &Because| {
        let mut branch = story.branch.iter();
        branch.any(|line| because(line) == *one && !line.hidden)
    };
    if !may_suggest(story) || !asked.messages.iter().all(is_as_asked) {
        return Some(Vec::new());
    }
    let Some(lines) = lines_of(story, asked.event) else {
        return Some(Vec::new());
    };
    let heard = heard_all(&lines);
    // With this one among its reasons, a page covers what whoever plays did not hear.
    let playing = story.roleplay.playing;
    let missed = lines
        .iter()
        .find(|line| !heard_all(&[line]).contains(&playing));
    let missed = missed.map(|line| because(line));
    let lines: Vec<&SavedMessage> = lines
        .into_iter()
        .filter(|line| asked.messages.contains(&because(line)))
        .collect();
    let Some(last) = lines.last().copied() else {
        return Some(Vec::new());
    };

    let mut written: Vec<OwnPiece> = Vec::new();
    let mut lines_written = 0;
    for change in &answer.changes {
        let who = one_line(&change.who, LONGEST_NAME);
        let says = one_line(&change.now, usize::MAX);
        let quote = plain(&change.quote);
        let shows = lines.iter().find(|line| {
            format!(" {} ", plain(line.text.expose())).contains(&format!(" {quote} "))
        });
        let Some(shows) = shows.filter(|_| quote.split(' ').count() >= LEAST_QUOTED) else {
            continue;
        };
        let is_lasting = change.lasts == "years" && change.kind != "other";
        let is_new = plain(&change.was) != plain(&says);
        let fits = !who.is_empty() && !says.is_empty() && says.chars().count() <= LONGEST_LINE;
        // How the player's own person is, is theirs to say.
        let mut each = who.split(" and ");
        let is_players = each.any(|one| is_about_player(story, one, &says));
        if !is_lasting || !is_new || !fits || is_players {
            continue;
        }

        let Ok(found) = find(story, &who) else {
            continue;
        };
        let mut found: Vec<_> = found.into_iter().collect();
        let mut says = says;
        if found.is_empty() {
            let each: Result<Vec<_>, _> = who.split(" and ").map(|one| find(story, one)).collect();
            let Ok(each) = each else {
                continue;
            };
            found = each.into_iter().flatten().collect();
            if !found.is_empty() {
                says = format!("{who}: {says}");
            }
        }
        let about = match found.as_slice() {
            [] => vec![new_entry(&change.kind, &who, new_id)],
            found => found
                .iter()
                .map(|(piece, book)| About::known(piece, *book))
                .collect(),
        };
        let reveals = event.plan.as_ref().and_then(|plan| plan.reveals);
        for about in about {
            let stands_there =
                change.kind == "identity" && reveals.is_some_and(|one| one.piece == about.piece.id);
            if stands_there || !about.is_new && !may_change(story, &about.piece) {
                continue;
            }
            // Some models say the same over and over.
            if lines_written == MOST {
                return Some(written);
            }
            let is_written = suggest(
                story,
                own,
                &mut written,
                about,
                &heard,
                &says,
                [Some(because(shows)), Some(because(last)), missed],
                now,
                new_id,
            );
            lines_written += usize::from(is_written);
        }
    }
    Some(written)
}

/// What a change is about, as it is in the story now.
struct About {
    piece: Piece,
    is_new: bool,
    /// None for a member of the cast, and for what is new.
    book: Option<Uuid>,
}

impl About {
    fn known(piece: &Piece, book: Option<Uuid>) -> Self {
        let piece = piece.clone();
        let is_new = false;
        Self {
            piece,
            is_new,
            book,
        }
    }

    fn is_cast(&self) -> bool {
        !self.is_new && self.book.is_none()
    }
}

/// Somebody or something that the story had nothing about.
fn new_entry(kind: &str, name: &str, new_id: &mut dyn FnMut() -> Uuid) -> About {
    let kind = match kind {
        "body" | "belongs" | "identity" => BuiltInKind::Person,
        "place" => BuiltInKind::Place,
        _ => BuiltInKind::Other,
    };
    let mut piece = new_piece(KindRef::BuiltIn(kind), &[], new_id);
    piece.name = name.to_owned().into();
    piece.sections.clear();
    About {
        piece,
        is_new: true,
        book: None,
    }
}

/// Adds the version, unless the same is known, waits already or was turned down. The line
/// is in a section of its own, so that a yes can take it alone: see [`take_what_stays`].
#[allow(clippy::too_many_arguments)]
fn suggest(
    story: &Story,
    own: &[OwnPiece],
    written: &mut Vec<OwnPiece>,
    about: About,
    heard: &[Uuid],
    says: &str,
    messages: [Option<Because>; 3],
    now: u64,
    new_id: &mut dyn FnMut() -> Uuid,
) -> bool {
    let of = about.piece.id;
    let reader = if about.is_cast() && heard.contains(&of) {
        Reader::Character
    } else if story.roleplay.narrator.style == NarratorStyle::None {
        // Nobody would read it.
        return false;
    } else {
        Reader::Narrator
    };
    // The sheet says who else knows it, or the narrator would take it for a secret. Whoever is
    // covered is not named.
    let others: Vec<&str> = people(story)
        .filter(|one| one.id != of && !one.spoiler && heard.contains(&one.id))
        .map(called)
        .collect();
    let line = match others.as_slice() {
        [] => says.to_owned(),
        [one] => format!("{says} ({one} was there.)"),
        all => format!("{says} ({} were there.)", listed(all)),
    };

    let is_known_in = |one: &Section| one.text.expose().contains(says);
    let is_known = |one: &Piece| one.sections.iter().any(is_known_in);
    // A new entry has another id each time, so it is known by its name.
    let is_same = |one: &OwnPiece| {
        let name = one.piece_now().map(|one| plain(one.name.expose()));
        one.piece == of || about.is_new && name == Some(plain(about.piece.name.expose()))
    };
    let mut ais =
        (own.iter()).filter(|one| one.by == OwnBy::Ai && is_same(one) && one.short().is_none());
    let is_asked =
        ais.any(|one| one.state == OwnState::Waits || one.piece_now().is_some_and(is_known));
    if is_known(&about.piece) || is_asked {
        return false;
    }
    // Two about the same go together, or the second yes would take the first one back.
    if let Some(before) = written.iter_mut().find(|one| is_same(one))
        && let OwnContent::Piece(before) = &mut before.now
    {
        if before.sections.iter().any(is_known_in) {
            return false;
        }
        if let Some(section) = before.sections.last_mut() {
            section.text = format!("{}\n{line}", section.text.expose()).into();
        }
        return true;
    }

    let is_cast = about.is_cast();
    let about_is_new = about.is_new;
    let mut piece = about.piece;
    let print = print_of(&piece);
    let id = new_id();
    piece.sections.push(Section {
        id: if about_is_new { new_id() } else { id },
        title: TITLE.to_owned().into(),
        text: line.into(),
        reader,
        locked: false,
        place: None,
        shows: None,
        traits: Vec::new(),
    });
    piece.picture = None;
    piece.for_story = false;
    piece.left_empty = Vec::new();
    piece.drafted_from_private = true;

    let steps: Vec<BranchStep> = story.branch.iter().map(step).collect();
    let before = holding_on(&steps, own, of);
    let mut rests_on: Vec<Because> = Vec::new();
    let others = before.iter().flat_map(|before| &before.because).copied();
    for one in messages.into_iter().flatten().chain(others) {
        if !rests_on.iter().any(|new| new.message == one.message) {
            rests_on.push(one);
        }
    }
    if rests_on.len() > OWN_LIMITS.because as usize {
        return false;
    }
    let original = match before {
        Some(before) => before.original.clone(),
        None => (!about_is_new).then_some(print),
    };
    written.push(OwnPiece {
        id,
        piece: of,
        what: if is_cast {
            OwnKind::Character
        } else {
            OwnKind::Lore
        },
        book: about.book.filter(|book| *book != story.roleplay.id),
        now: OwnContent::Piece(Box::new(piece)),
        own_picture: false,
        from: messages[1].map(|last| last.message),
        turn: 0,
        change: new_id(),
        written: now,
        by: OwnBy::Ai,
        state: OwnState::Waits,
        // Nothing was brought up to date where there was nothing.
        did: (!about_is_new).then_some(OwnChange::Updated),
        because: rests_on,
        original,
        gone: Vec::new(),
    });
    true
}

/// The section with what a version of [`read_what_stays`] adds to a piece. It has the id of
/// the version. None for every other version, also for one with a new entry.
fn added_by(version: &OwnPiece) -> Option<&Section> {
    let is_ours = version.by == OwnBy::Ai && version.did == Some(OwnChange::Updated);
    let mut sections = version.piece_now().filter(|_| is_ours)?.sections.iter();
    sections.find(|one| one.id == version.id)
}

/// The yes to what an encounter has changed, or to have it back: only what it adds goes into
/// the piece as it is `here` now. The version holds a copy of the whole piece from when it
/// was asked, and the person can have taken something out since.
///
/// None if the change is no such addition. [`super::settle_change`] is for those.
pub fn take_what_stays(
    before: &OwnBefore,
    branch: &[BranchStep],
    change: Uuid,
    here: &Piece,
) -> Result<Option<OwnWrites>, StoryProblem> {
    let part = StoryPart::Own;
    let mut all = before.own.iter().filter(|one| one.change == change);
    let Some((version, added)) = all.find_map(|one| Some((one, added_by(one)?))) else {
        return Ok(None);
    };
    if version.piece != here.id {
        return Err(StoryProblem::Missing { part });
    }
    let others = before.own.iter().filter(|one| one.id != version.id);
    let others: Vec<OwnPiece> = others.cloned().collect();
    let holding = holding_on(branch, &others, here.id);

    let mut piece = here.clone();
    piece.sections.retain(|one| one.id != added.id);
    piece.sections.push(added.clone());
    piece.picture = None;
    piece.for_story = false;
    piece.left_empty = Vec::new();
    piece.wishes = Vec::new();
    piece.limits = Vec::new();
    piece.drafted_from_private = true;
    if let Some(asked) = version.piece_now() {
        piece.drafted_from_outside |= asked.drafted_from_outside;
    }

    let mut taken = version.clone();
    taken.now = OwnContent::Piece(Box::new(piece));
    taken.state = OwnState::Holds;
    let same = others.iter().filter(|one| one.piece == here.id);
    taken.turn = same.map(|one| one.turn).max().unwrap_or(0) + 1;
    taken.original = Some(print_of(here));
    if let Some(holding) = holding {
        taken.original.clone_from(&holding.original);
        for one in &holding.because {
            if !taken.because.iter().any(|new| new.message == one.message) {
                taken.because.push(*one);
            }
        }
        // It has all of that one, so it does not hold before that does.
        let at = |from: Option<Uuid>| branch.iter().position(|one| Some(one.id) == from);
        if at(holding.from) > at(taken.from) {
            taken.from = holding.from;
        }
    }
    taken.check()?;
    Ok(Some(OwnWrites {
        save: vec![taken],
        remove: Vec::new(),
    }))
}

/// Who has heard all of these. The model has read them all, so what it says can come from
/// each. Nobody has if one was imported.
fn heard_all(lines: &[&SavedMessage]) -> Vec<Uuid> {
    let heard = |line: &SavedMessage, id: Uuid| {
        let is_theirs =
            matches!(line.from, Speaker::Character(from) | Speaker::Persona(from) if from == id);
        is_theirs || matches!(&line.present, Present::Known(known) if known.contains(&id))
    };
    let mut all: Vec<Uuid> = Vec::new();
    for line in lines {
        if let Present::Known(known) = &line.present {
            all.extend(known);
        }
        if let Speaker::Character(id) | Speaker::Persona(id) = line.from {
            all.push(id);
        }
    }
    all.sort_unstable();
    all.dedup();
    all.retain(|id| lines.iter().all(|line| heard(line, *id)));
    all
}

/// While the group is at several places, what has changed is known to one of them only.
fn may_suggest(story: &Story) -> bool {
    let saved = &story.roleplay;
    saved.tidying != Tidying::Off && saved.memory.on && saved.elsewhere.is_empty()
}

/// An event that comes some time, with something that an AI may read.
fn encounter(story: &Story, event: Uuid) -> Option<&Piece> {
    let mut pieces = story.books.iter().flat_map(|from| &from.pieces);
    let piece = pieces.find(|one| one.id == event)?;
    let mut starts = piece.plan.as_ref()?.starts.iter();
    let is_one = starts.any(|start| matches!(start, Start::Sometime { .. }));
    (is_one && !has_no_secret(piece)).then_some(piece)
}

/// The messages from where it began to where it ended, without what is no part of the story.
fn lines_of(story: &Story, event: Uuid) -> Option<Vec<&SavedMessage>> {
    let at = |wanted: fn(&EventStep) -> bool| {
        story.branch.iter().rposition(|line| {
            let mut events = line.events.iter();
            events.any(|one| one.event == event && wanted(&one.change))
        })
    };
    let began = at(|step| *step == EventStep::Started)?;
    let ended = at(|step| matches!(step, EventStep::Ended { .. }))?;
    let lines = story.branch.get(began..=ended)?.iter();
    let lines = lines.filter(|line| !line.hidden && line.out_of_character.is_none());
    Some(lines.collect())
}

/// Everybody in the story, on stage or not, the user's personas too.
fn people(story: &Story) -> impl Iterator<Item = &Piece> {
    let saved = &story.roleplay;
    story.characters.iter().filter(move |one| {
        let mut cast = saved.cast.iter();
        cast.any(|member| member.piece == one.id) || is_persona(story, one)
    })
}

fn is_persona(story: &Story, piece: &Piece) -> bool {
    let mut personas = story.roleplay.personas.iter();
    personas.any(|one| one.id == piece.id)
}

/// Whether the person has said no or stop in one of these, by the rule for a reply.
fn was_told_no(story: &Story, lines: &[&SavedMessage]) -> bool {
    let Some(mut scene) = scene_for(story, Audience::Narrator) else {
        return true;
    };
    let mut persons = lines.iter().rev();
    persons.any(|line| {
        let Some(at) = scene.branch.iter().position(|one| one.id == line.id) else {
            return false;
        };
        scene.branch.truncate(at + 1);
        matches!(line.from, Speaker::Persona(_)) && is_told_no(&scene)
    })
}

/// Several go by the name, so nobody can say who is meant.
struct Several;

/// A piece with the lorebook it is in, or none for a member of the cast.
type Found<'a> = (&'a Piece, Option<Uuid>);

/// The one that is meant.
fn find<'a>(story: &'a Story, who: &str) -> Result<Option<Found<'a>>, Several> {
    let cast = people(story).filter(|one| !is_persona(story, one));
    let lore = story.books.iter().flat_map(|from| {
        let pieces = from.pieces.iter().filter(|one| one.plan.is_none());
        pieces.map(|one| (one, Some(from.book.id)))
    });
    let cast: Vec<Found> = cast.map(|one| (one, None)).collect();
    let lore: Vec<Found> = lore.collect();
    let who = without_article(who);
    let whole = |piece: &Piece| {
        let names = [piece.name.expose().as_str(), called(piece)];
        names.into_iter().any(|name| without_article(name) == who)
    };
    let first = |piece: &Piece| plain(called(piece)).split(' ').next() == Some(who.as_str());
    let one_of = |all: &[Found<'a>], fits: &dyn Fn(&Piece) -> bool| {
        let mut some = all.iter().filter(|(piece, _)| fits(piece)).copied();
        match (some.next(), some.next()) {
            (Some(_), Some(_)) => Err(Several),
            (one, _) => Ok(one),
        }
    };
    if let Some(one) = one_of(&cast, &whole)? {
        return Ok(Some(one));
    }
    if let Some(one) = one_of(&lore, &whole)? {
        return Ok(Some(one));
    }
    one_of(&cast, &first)
}

/// An event has its own way to go on, and what is off or covered is not talked about.
fn may_change(story: &Story, piece: &Piece) -> bool {
    let is_event = piece.kind == KindRef::BuiltIn(BuiltInKind::Event);
    usage_in(&story.roleplay, piece).enabled && !piece.spoiler && !is_event
}

fn is_about_player(story: &Story, who: &str, says: &str) -> bool {
    let first = |text: &str| {
        let text = without_article(text);
        text.split(' ').next().unwrap_or_default().to_owned()
    };
    let firsts = [first(who), first(says)];
    let mut personas = story.characters.iter().filter(|one| is_persona(story, one));
    firsts.iter().any(|one| one == "you")
        || personas.any(|one| {
            let name = without_article(called(one));
            name.split(' ')
                .any(|word| firsts.iter().any(|one| one == word))
        })
}

fn listed(names: &[&str]) -> String {
    match names {
        [] => String::new(),
        [one] => (*one).to_owned(),
        [first @ .., last] => format!("{} and {last}", first.join(", ")),
    }
}

/// Its words in small letters, for a quote that differs only in its marks.
fn plain(text: &str) -> String {
    let words = text.split(|c: char| !c.is_alphanumeric());
    let words = words.filter(|word| !word.is_empty());
    words.map(str::to_lowercase).collect::<Vec<_>>().join(" ")
}

fn without_article(name: &str) -> String {
    let name = plain(name);
    name.strip_prefix("the ").map(str::to_owned).unwrap_or(name)
}

fn because(line: &SavedMessage) -> Because {
    Because {
        message: line.id,
        revision: line.revision,
    }
}

fn step(line: &SavedMessage) -> BranchStep {
    BranchStep {
        id: line.id,
        revision: line.revision,
        hidden: line.hidden,
    }
}

#[cfg(test)]
mod tests;
