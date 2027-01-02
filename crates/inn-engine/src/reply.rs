//! Takes the engine's own lines out of a reply while it streams: its thoughts, the time and
//! place on the first, who comes and goes, and who speaks next on the last.

use inn_protocol::{STORY_LIMITS, Stamp};
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::copied::Copied;
use crate::prompt::JUST_NAMED;
use crate::stamp::{LastLine, StampReader};
use crate::story::Audience;
use crate::thoughts::ThoughtReader;
use crate::tired::Tired;
use crate::turns::{name_words, named_in};
use crate::{Member, Roleplay, Speaker, private_debug};

const MARKS: [(Line, &str); 3] = [
    (Line::Next, "[next:"),
    (Line::Here, "[here:"),
    (Line::Agreed, "[agreed:"),
];
const MOST: usize = STORY_LIMITS.name as usize;
/// Lines of what was agreed, and letters in each.
const MOST_AGREED: usize = 3;
const LONGEST_AGREED: usize = 400;

/// What is left when a reply has ended.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ReplyEnd {
    /// Story text that was still held back.
    pub rest: String,
    /// None if the line was missing, broken or not asked for: the last stamp
    /// stays.
    pub stamp: Option<Stamp>,
    /// Who the model says should speak next, for [`crate::next_turn`]. Not to be
    /// shown or stored.
    pub next: Option<String>,
    /// Who comes into the scene with this reply, and who leaves it. One at most, so
    /// that a scene does not fill up at once. Whoever comes in is `present` at it.
    pub enters: Option<Uuid>,
    pub leaves: Option<Uuid>,
    /// The story has moved to another place without them, so they are not `present`.
    pub behind: Vec<Uuid>,
    /// Who else is in the scene but was not in the line. The model may have forgotten
    /// them: whoever is missing in two replies in a row has left. None if there was no
    /// line that says who is here.
    pub missing: Option<Vec<Uuid>>,
    /// What the user and the voice beside the story have agreed on, in up to three short
    /// lines. For the user to see and change before any other voice reads it. Empty
    /// unless [`Roleplay::agree`] asked for it.
    pub agreed: Vec<String>,
    /// The model wrote down thoughts, which are gone. If there is no reply behind them,
    /// ask again without [`Roleplay::think`].
    pub thought: bool,
    /// `rest` may be thoughts whose mark was forgotten. If the reply was cut off, nobody
    /// may see it.
    pub unsure: bool,
    /// What the player is tired of and was taken out, as the AI wrote it. For them to
    /// see, never to be stored.
    pub cut: Vec<String>,
}

/// As in [`ReplyEnd`].
#[derive(Default)]
struct Moves {
    enters: Option<Uuid>,
    leaves: Option<Uuid>,
    behind: Vec<Uuid>,
    missing: Option<Vec<Uuid>>,
}

/// What tells who comes and who goes with a reply.
#[derive(Clone)]
struct Who {
    /// Those who may come in, and those who may leave.
    outside: Vec<Member>,
    inside: Vec<Member>,
    /// Everybody whom the line can name.
    cast: Vec<Member>,
    /// Those of an AI's cast who are in the scene, and whether somebody of them has to
    /// stay, because nobody else could answer.
    moving: Vec<Uuid>,
    needed: bool,
    persona: String,
    /// Where the story was before this reply.
    place: Option<String>,
    stage: Vec<Uuid>,
    /// The last messages and this reply. Whoever comes or goes is named there.
    said: String,
    /// Speaks for themselves when they leave.
    speaker: Option<Uuid>,
}

/// Reads one reply to the story. Not for answers out of character.
///
/// Text is held back only as long as it could still belong to one of the lines.
pub struct ReplyReader {
    thoughts: ThoughtReader,
    keeps_stamp: bool,
    lines: Lines,
    /// To begin again with, if all so far were thoughts.
    unread: Lines,
    takes_back: bool,
}

/// What reads the lines that are no story.
#[derive(Clone)]
struct Lines {
    stamp: StampReader,
    who: Who,
    next: LineReader,
    last: LastLine,
    copied: Copied,
    tired: Tired,
}

private_debug!(ReplyEnd, ReplyReader);

impl ReplyReader {
    /// Takes what the prompt was built from. A stamp counts only from a speaker
    /// who was asked for one. `tired` is what the player doesn't want to hear again. Never
    /// for a reply that carries on an older one, because its first words open nothing.
    pub fn new(scene: &Roleplay, speaker: Speaker, tired: &[String]) -> Self {
        // Some models put the name in front of everything.
        let name = match speaker {
            Speaker::Character(id) => scene.cast.iter().find(|member| member.id == id),
            _ => None,
        };
        let asked = scene.asks_for_a_stamp(speaker);
        let now = scene.stamp_for(Audience::Narrator).cloned();
        let lines = Lines {
            stamp: StampReader::new(name.map_or("Narrator", Member::name)).loosely(asked, now),
            who: Who::new(scene, speaker),
            next: LineReader::new(scene, speaker),
            last: LastLine::new(asked),
            copied: Copied::new(scene),
            tired: Tired::new(scene, speaker, tired),
        };
        Self {
            thoughts: ThoughtReader::new(scene.think),
            keeps_stamp: asked,
            unread: lines.clone(),
            lines,
            takes_back: false,
        }
    }

    /// Takes the next piece of the reply and returns the story text to show.
    pub fn push(&mut self, piece: &str) -> String {
        let piece = self.thoughts.push(piece);
        if self.thoughts.takes_back() {
            self.lines = self.unread.clone();
            self.takes_back = true;
        }
        self.lines.read(&piece)
    }

    /// Once: all that [`push`](Self::push) returned before the last piece were
    /// thoughts, so take it off the screen.
    pub fn takes_back(&mut self) -> bool {
        std::mem::take(&mut self.takes_back)
    }

    /// Whether words that the player is tired of are held back until it is clear if more is
    /// said. There is no clock in here, so the page counts, and calls
    /// [`let_go`](Self::let_go) when it takes too long.
    pub fn waits(&self) -> bool {
        self.lines.tired.waits()
    }

    /// The words that waited, uncut.
    pub fn let_go(&mut self) -> String {
        self.lines.tired.let_go()
    }

    /// Call when the reply has ended, also when it was cut short.
    pub fn finish(mut self) -> ReplyEnd {
        let unsure = self.thoughts.is_unsure();
        let held = self.thoughts.finish();
        let mut lines = self.lines;
        let held = lines.read(&held);
        let (left, stamp) = lines.stamp.finish();
        let mut story = lines.next.push(&left);
        let (left, said) = lines.next.finish();
        story.push_str(&left);
        lines.who.said.push_str(&story);
        let story = lines.last.push(&story);
        let (left, later) = lines.last.finish();
        let story = lines.copied.push(&story) + &lines.copied.push(&left) + &lines.copied.finish();
        let mut rest = held + &lines.tired.push(&story);
        rest.push_str(&lines.tired.finish());
        // The story may have moved on inside the reply.
        let stamp = later.or(stamp);
        let Moves {
            enters,
            leaves,
            behind,
            missing,
        } = lines.who.moves(said.here.as_deref(), stamp.as_ref());
        ReplyEnd {
            rest,
            stamp: stamp.filter(|_| self.keeps_stamp),
            next: said.next,
            enters,
            leaves,
            behind,
            missing,
            agreed: said.agreed,
            thought: self.thoughts.found(),
            unsure,
            cut: lines.tired.cut,
        }
    }
}

impl Lines {
    fn read(&mut self, piece: &str) -> String {
        let story = self.next.push(&self.stamp.push(piece));
        self.who.said.push_str(&story);
        self.tired.push(&self.copied.push(&self.last.push(&story)))
    }
}

impl Who {
    fn new(scene: &Roleplay, speaker: Speaker) -> Self {
        Self {
            outside: scene.may_enter(speaker).cloned().collect(),
            inside: scene.may_leave(speaker).cloned().collect(),
            cast: scene.cast.clone(),
            moving: scene
                .may_leave(Speaker::Narrator)
                .map(|one| one.id)
                .collect(),
            needed: !scene.has_narrator(),
            persona: scene.persona.name.trim().to_lowercase(),
            place: scene.stamp_for(Audience::Narrator).map(plain_place),
            stage: scene
                .cast
                .iter()
                .filter(|member| member.on_stage())
                .map(|member| member.id)
                .collect(),
            said: last_said(scene, speaker),
            speaker: match speaker {
                Speaker::Character(id) => Some(id),
                _ => None,
            },
        }
    }

    /// Who came, who left and who is missing, by who is said to be here now.
    fn moves(&self, here: Option<&str>, stamp: Option<&Stamp>) -> Moves {
        let Some(listed) = here else {
            return Moves::default();
        };
        let here = named_in(listed, &self.cast);
        let named = named_in(&self.said, &self.cast);
        let mut came = self.outside.iter().map(|member| member.id);
        let enters = came.find(|id| here.contains(id) && named.contains(id));
        // Small models forget somebody. If it is more than one, or nobody is left whom
        // we know, only the next reply can say that they are really gone. If the story has
        // gone to another place, they have stayed behind.
        let missing: Vec<Uuid> = self
            .stage
            .iter()
            .copied()
            .filter(|id| !here.contains(id))
            .collect();
        let left = match missing[..] {
            [id] if self.stage.len() == 1 || here.iter().any(|one| self.stage.contains(one)) => {
                Some(id)
            }
            _ => None,
        };
        let mut leaves = left.filter(|id| {
            let may = self.inside.iter().any(|member| member.id == *id);
            // Whoever tells of somebody else coming in easily forgets themselves.
            let of_themselves = self.speaker == Some(*id) && enters.is_none();
            may && (of_themselves || named.contains(id))
        });
        let missing = self.missing(&missing, &here, listed);
        let mut missing = missing.map(|mut all| {
            all.retain(|id| Some(*id) != leaves);
            all
        });
        let mut behind = Vec::new();
        if self.has_moved(stamp) {
            behind.extend(leaves.take_if(|id| self.speaker != Some(*id)));
            behind.extend(missing.iter_mut().flat_map(std::mem::take));
        }
        Moves {
            enters,
            leaves,
            behind,
            missing,
        }
    }

    fn has_moved(&self, stamp: Option<&Stamp>) -> bool {
        let to = stamp.map(plain_place).filter(|to| !to.is_empty());
        let (Some(from), Some(to)) = (&self.place, to) else {
            return false;
        };
        // "The Lantern" and "The common room of the Lantern" may be the same place.
        let holds =
            |all: &str, few: &str| few.split(' ').all(|w| all.split(' ').any(|one| one == w));
        !from.is_empty() && !holds(from, &to) && !holds(&to, from)
    }

    /// Those who may have left without anybody noticing. None if the line says nothing
    /// about who is here.
    fn missing(&self, gone: &[Uuid], here: &[Uuid], listed: &str) -> Option<Vec<Uuid>> {
        let is_list = !here.is_empty()
            || !self.persona.is_empty() && listed.to_lowercase().contains(&self.persona);
        let somebody_answers = self
            .cast
            .iter()
            .any(|one| here.contains(&one.id) && self.stage.contains(&one.id));
        // Whoever has just spoken was there.
        let may = |id: &Uuid| self.moving.contains(id) && self.speaker != Some(*id);
        (is_list && (somebody_answers || !self.needed))
            .then(|| gone.iter().copied().filter(may).collect())
    }
}

/// The words of a place, without what makes no difference: "The bakery." is "bakery".
fn plain_place(stamp: &Stamp) -> String {
    let place = stamp.place.expose().to_lowercase();
    let words = place.split(|c: char| !c.is_alphanumeric());
    let words = words.filter(|word| !matches!(*word, "" | "the" | "a" | "an"));
    words.collect::<Vec<_>>().join(" ")
}

/// What this speaker has heard last.
fn last_said(scene: &Roleplay, speaker: Speaker) -> String {
    let voice = match speaker {
        Speaker::Character(id) => Audience::Character(id),
        _ => Audience::Narrator,
    };
    let lines = scene.messages_for(voice).rev().take(JUST_NAMED);
    let mut lines: Vec<&str> = lines.map(|(_, line)| line.text.as_str()).collect();
    lines.reverse();
    lines.join("\n") + "\n"
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Line {
    Next,
    /// Everybody who is in the scene after the reply.
    Here,
    Agreed,
}

/// What the lines said.
#[derive(Clone, Default)]
struct Told {
    next: Option<String>,
    here: Option<String>,
    agreed: Vec<String>,
}

/// Small models fill in the line although nothing was agreed.
fn says_nothing(line: &str) -> bool {
    let small = line.to_lowercase();
    let mut words = small.split(|c: char| !c.is_alphanumeric());
    let first = words.find(|word| !word.is_empty());
    first.is_none_or(|word| matches!(word, "none" | "nothing"))
}

impl Told {
    fn add(&mut self, line: Line, name: String) {
        match line {
            Line::Next => self.next = (!name.is_empty()).then_some(name),
            Line::Here => self.here = Some(name),
            Line::Agreed if says_nothing(&name) || self.agreed.len() >= MOST_AGREED => {}
            Line::Agreed => self.agreed.push(name),
        }
    }
}

#[derive(Clone)]
struct LineReader {
    held: String,
    told: Told,
    /// Whether what is held begins a line of the reply.
    fresh: bool,
    /// Whom a line without its brackets can name, in small letters.
    names: Vec<String>,
    agrees: bool,
}

enum Found {
    /// Nothing from here on can be the line. Blank space and decoration at the
    /// end may still come before one.
    No,
    /// Could still become the line, which would start here.
    Unsure(usize),
    /// A whole line, with nothing after it yet.
    Last {
        starts: usize,
        line: Line,
        name: String,
    },
    /// A whole line that the reply went on after.
    Passed {
        starts: usize,
        ends: usize,
        line: Line,
        name: String,
    },
}

impl LineReader {
    fn new(scene: &Roleplay, speaker: Speaker) -> Self {
        let cast = scene
            .cast
            .iter()
            .flat_map(|member| [member.name(), &member.card.name]);
        let whole = cast.chain([scene.persona.name.as_str()]);
        let mut names: Vec<String> = whole.map(|name| name.trim().to_lowercase()).collect();
        let words: Vec<String> = names
            .iter()
            .flat_map(|name| name_words(name))
            .map(str::to_owned)
            .collect();
        names.extend(words);
        names.extend(["user", "nobody", "narrator"].map(str::to_owned));
        names.retain(|name| !name.is_empty());
        Self {
            held: String::new(),
            told: Told::default(),
            fresh: true,
            names,
            agrees: scene.agree && speaker == Speaker::Outside,
        }
    }

    /// The first line, with its brackets or without.
    fn look(&self) -> Found {
        let starts = |found: &Found| match found {
            Found::No => usize::MAX,
            Found::Unsure(starts) | Found::Last { starts, .. } | Found::Passed { starts, .. } => {
                *starts
            }
        };
        let (marked, bare) = (look(&self.held, self.agrees), self.look_bare());
        if starts(&bare) < starts(&marked) {
            bare
        } else {
            marked
        }
    }

    /// Some models leave the brackets out: "Next: Sam". It counts only if it stands
    /// alone on its line and names nobody but people we know, so no story is lost.
    fn look_bare(&self) -> Found {
        let mut at = 0;
        for text in self.held.split_inclusive('\n') {
            let starts = at;
            at += text.len();
            if starts == 0 && !self.fresh {
                continue;
            }
            let is_whole = text.ends_with('\n');
            let opening = |c: char| c.is_whitespace() || is_dressing(c) || c == '(';
            let body = text.trim_start_matches(opening);
            let small = body.to_ascii_lowercase();
            if !is_whole && small.is_empty() && text.contains('(') {
                return Found::Unsure(starts);
            }
            if !is_whole && !small.is_empty() && small.len() < 5 {
                if "next:".starts_with(&small) || "here:".starts_with(&small) {
                    return Found::Unsure(starts);
                }
                continue;
            }
            let line = match small.get(..5) {
                Some("next:") => Line::Next,
                Some("here:") => Line::Here,
                _ => continue,
            };
            let closing =
                |c: char| c.is_whitespace() || is_dressing(c) || matches!(c, ')' | ']' | '.');
            let name = body[5..].trim_matches(closing);
            let known = |name: &str| {
                self.names
                    .iter()
                    .any(|one| *one == name.trim().to_lowercase())
            };
            let begins = |name: &str| {
                let name = name.trim_start().to_lowercase();
                self.names.iter().any(|one| one.starts_with(&name))
            };
            let mut all: Vec<&str> = match line {
                Line::Next => vec![name],
                Line::Here => name.split(',').collect(),
                Line::Agreed => continue,
            };
            let last = all.pop().unwrap_or_default();
            if !all.iter().all(|name| known(name)) {
                continue;
            }
            if known(last) {
                let name = name.to_owned();
                if self.held[at..].trim().is_empty() {
                    return Found::Last { starts, line, name };
                }
                return Found::Passed {
                    starts,
                    ends: at,
                    line,
                    name,
                };
            }
            if !is_whole && begins(last) {
                return Found::Unsure(starts);
            }
        }
        Found::No
    }

    fn push(&mut self, piece: &str) -> String {
        self.held.push_str(piece);
        let mut story = String::new();
        loop {
            let keep_from = match self.look() {
                Found::Passed {
                    starts,
                    ends,
                    line,
                    name,
                } => {
                    self.tell(starts, &mut story);
                    self.held.drain(..ends - starts);
                    self.told.add(line, name);
                    self.fresh = true;
                    continue;
                }
                Found::No => self.held.len(),
                Found::Unsure(starts) | Found::Last { starts, .. } => starts,
            };
            self.tell(trimmed(&self.held[..keep_from]), &mut story);
            return story;
        }
    }

    /// Moves story out of what is held. A line about who is next was then not the last.
    fn tell(&mut self, until: usize, story: &mut String) {
        if self.held[..until].contains(char::is_alphanumeric) {
            self.told.next = None;
        }
        if until > 0 {
            self.fresh = self.held[..until].ends_with('\n');
        }
        story.extend(self.held.drain(..until));
    }

    fn finish(mut self) -> (String, Told) {
        let (starts, line) = match self.look() {
            Found::Unsure(starts) => (starts, None),
            Found::Last { starts, line, name } => (starts, Some((line, name))),
            _ => (self.held.len(), None),
        };
        let whole = starts == self.held.len();
        let mut story = String::new();
        self.tell(starts, &mut story);
        if let Some((line, name)) = line {
            self.told.add(line, name);
        }
        if !whole {
            story.truncate(story.trim_end().len());
        }
        (story, self.told)
    }
}

/// Where the blank space and decoration at the end of a text begin.
fn trimmed(text: &str) -> usize {
    text.trim_end_matches(|c: char| c.is_whitespace() || is_dressing(c))
        .len()
}

fn is_dressing(c: char) -> bool {
    matches!(c, '*' | '_' | '`')
}

/// `agrees` says whether what was agreed can be among them. Elsewhere that is story.
fn look(text: &str, agrees: bool) -> Found {
    for (at, _) in text.match_indices('[') {
        let rest = &text[at..];
        let begins = |mark: &str| {
            let pairs = rest.bytes().zip(mark.bytes());
            pairs.take_while(|(a, b)| a.eq_ignore_ascii_case(b)).count()
        };
        // Some models set the line in bold or as code.
        let bare = text[..at].trim_end_matches(is_dressing).len();
        let dressing = &text[bare..at];
        let marks = || {
            MARKS
                .iter()
                .filter(|(line, _)| agrees || *line != Line::Agreed)
        };
        let marked = marks().find(|(_, mark)| begins(mark) == mark.len());
        let Some((line, mark)) = marked else {
            if marks().any(|(_, mark)| begins(mark) == rest.len()) {
                return Found::Unsure(bare);
            }
            continue;
        };
        let line = *line;
        let body = &rest[mark.len()..];
        let end = body.find([']', '\n']);
        let name = &body[..end.unwrap_or(body.len())];
        let most = match line {
            Line::Next => MOST + 20,
            // A crowd.
            Line::Here => 5 * MOST,
            Line::Agreed => LONGEST_AGREED,
        };
        if name.chars().count() > most {
            continue;
        }
        let Some(end) = end else {
            return Found::Unsure(bare);
        };
        if body[end..].starts_with('\n') {
            // Never closed. Only a cut can leave it like that at the end.
            if body[end..].trim().is_empty() {
                return Found::Unsure(bare);
            }
            continue;
        }
        let after = &body[end + 1..];
        let closing: String = dressing.chars().rev().collect();
        let (starts, after) = match after.strip_prefix(closing.as_str()) {
            Some(after) => (bare, after),
            None if closing.starts_with(after) => (bare, ""),
            // What stands before it closes something in the story.
            None => (at, after),
        };
        if after.trim().is_empty() {
            return Found::Last {
                starts: if after.is_empty() && !text.ends_with(&closing) {
                    at
                } else {
                    starts
                },
                line,
                name: name.trim().to_owned(),
            };
        }
        return Found::Passed {
            starts,
            ends: text.len() - after.len(),
            line,
            name: name.trim().to_owned(),
        };
    }
    Found::No
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::scene;
    use crate::{Presence, Present, Stamps};
    use inn_protocol::NarratorStyle;

    fn ilse() -> ReplyReader {
        let mut scene = scene(&["Ilse"]);
        scene.stamps = Stamps::Shown;
        ReplyReader::new(&scene, Speaker::Character(scene.cast[0].id), &[])
    }

    #[test]
    fn a_stamp_counts_only_from_who_was_asked() {
        let mut scene = scene(&["Ilse"]);
        let ilse = Speaker::Character(scene.cast[0].id);
        let stamped = |scene: &Roleplay, speaker| {
            let mut reader = ReplyReader::new(scene, speaker, &[]);
            let story = reader.push(&format!("{STAMP}Hm."));
            let end = reader.finish();
            // It is taken out of the story all the same.
            assert_eq!(story + &end.rest, "Hm.");
            end.stamp.is_some()
        };
        for stamps in [Stamps::Shown, Stamps::Background] {
            scene.stamps = stamps;
            assert!(stamped(&scene, ilse) && stamped(&scene, Speaker::Narrator));
        }
        scene.cast[0].place = Presence::Nearby;
        assert!(!stamped(&scene, ilse));
        scene.cast[0].place = Presence::Stage;
        scene.stamps = Stamps::Off;
        assert!(!stamped(&scene, ilse));
    }

    const STAMP: &str = "[Now: Day 3 | The bakery]\n";

    fn read(pieces: &[&str]) -> (String, ReplyEnd) {
        let mut reader = ilse();
        let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
        let end = reader.finish();
        story.push_str(&end.rest);
        (story, end)
    }

    fn letters(text: &str) -> Vec<&str> {
        text.split_inclusive(|_: char| true).collect()
    }

    #[test]
    fn both_lines_are_taken_out_wherever_the_stream_is_split() {
        for (body, line) in [
            ("*She nods.*", "\n[Next: Teodor]"),
            ("Hm. [sic] \u{e9}", "\n\n**[next:Teodor ]**\n"),
            ("\"Well?\"", " `[Next: Teodor]` "),
            ("*She nods.*", "[Next: Teodor]"),
        ] {
            let reply = format!("{STAMP}{body}{line}");
            let check = |(story, end): (String, ReplyEnd), at| {
                assert_eq!(story, body, "{line} at {at}");
                assert_eq!(end.next.as_deref(), Some("Teodor"), "{line} at {at}");
                assert!(end.stamp.is_some(), "{line} at {at}");
            };
            for at in (0..=reply.len()).filter(|at| reply.is_char_boundary(*at)) {
                check(read(&[&reply[..at], &reply[at..]]), at);
            }
            check(read(&letters(&reply)), 0);
        }
    }

    #[test]
    fn a_reply_cut_inside_the_line_shows_none_of_it() {
        let body = "She nods.";
        let line = "\n[Next: Teodor]";
        for at in 1..line.len() {
            let reply = format!("{body}{}", &line[..at]);
            for pieces in [vec![reply.as_str()], letters(&reply)] {
                let (story, end) = read(&pieces);
                assert_eq!(story.trim_end(), body, "cut at {at}");
                assert_eq!(end.next, None, "cut at {at}");
            }
        }
    }

    #[test]
    fn a_line_without_brackets_counts_only_with_names_that_we_know() {
        let scene = at_the_inn();
        let speaker = Speaker::Character(scene.cast[0].id);
        let user = scene.persona.name.clone();
        let read = |reply: &str| {
            let mut whole = ReplyReader::new(&scene, speaker, &[]);
            let mut story = whole.push(reply);
            let end = whole.finish();
            story.push_str(&end.rest);
            let mut split = ReplyReader::new(&scene, speaker, &[]);
            let mut slowly: String = letters(reply).iter().map(|one| split.push(one)).collect();
            let slow = split.finish();
            slowly.push_str(&slow.rest);
            assert_eq!(
                (slowly, slow.next),
                (story.clone(), end.next.clone()),
                "{reply}"
            );
            (story.trim_end().to_owned(), end.next)
        };
        let everybody: Vec<&str> = scene.cast.iter().map(Member::name).collect();
        let here = format!("Here: {user}, {}", everybody.join(", "));
        for next in [
            format!("Next: {user}"),
            format!("(Next: {user})"),
            format!("**next: {user}**\n"),
            format!("[{here}]\nNext: {user}"),
            format!("[{here}] Next: {user}"),
            format!("{here}\nNext: {user}"),
        ] {
            let (story, said) = read(&format!("She nods.\n\n{next}"));
            assert_eq!(
                (story.as_str(), said),
                ("She nods.", Some(user.clone())),
                "{next}"
            );
        }
        for story in [
            format!("Next: {user} runs."),
            "Here: a coin. Next: the bill.".to_owned(),
            "She nods.\nNext: the harbour".to_owned(),
            "He nods.\nHere\nNe".to_owned() + "w snow.",
            format!("What is next: {user}"),
        ] {
            assert_eq!(read(&story), (story.clone(), None));
        }
    }

    #[test]
    fn story_text_is_never_swallowed() {
        let long = format!("[Next: {}", "she waits. ".repeat(40));
        for story in [
            "",
            "She nods. ",
            "*She nods.*\n",
            "A [bracket] and [Nextdoor].",
            "[Next: she runs.\nThe door slams.",
            "Hm. **",
            &long,
        ] {
            assert_eq!(read(&[story]).0, story);
            assert_eq!(read(&letters(story)).0, story);
        }
    }

    #[test]
    fn only_the_last_line_counts() {
        for pieces in [
            vec!["One.\n[Next: Teodor]\nTwo."],
            letters("One.\n[Next: Teodor]\nTwo."),
        ] {
            let (story, end) = read(&pieces);
            assert_eq!((story.as_str(), end.next), ("One.\n\nTwo.", None));
        }
        let (story, end) = read(&["One.\n[Next: Teodor]\n[Next: user]"]);
        assert_eq!(
            (story.trim_end(), end.next.as_deref()),
            ("One.", Some("user"))
        );
        assert_eq!(read(&["One.\n[Next: ]"]).1.next, None);
    }

    /// Ilse and Marta are in the scene, Teodor could walk in, and Sam's friend Osric is
    /// played by another person.
    fn at_the_inn() -> Roleplay {
        let mut scene = scene(&["Ilse", "Marta Vale", "Teodor", "Osric"]);
        scene.cast[2].place = Presence::Nearby;
        scene.cast[3].player = true;
        scene
    }

    fn moves(scene: &Roleplay, speaker: Speaker, reply: &str) -> (String, ReplyEnd) {
        let mut found = Vec::new();
        for pieces in [vec![reply], letters(reply)] {
            let mut reader = ReplyReader::new(scene, speaker, &[]);
            let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
            let end = reader.finish();
            story.push_str(&end.rest);
            found.push((story.trim().to_owned(), end.next, end.enters, end.leaves));
        }
        assert_eq!(found[0], found[1], "{reply}");
        let (story, next, enters, leaves) = found.remove(0);
        let end = ReplyEnd {
            rest: String::new(),
            stamp: None,
            next,
            enters,
            leaves,
            behind: Vec::new(),
            missing: None,
            agreed: Vec::new(),
            thought: false,
            unsure: false,
            cut: Vec::new(),
        };
        (story, end)
    }

    #[test]
    fn a_mark_that_comes_late_takes_back_what_was_shown() {
        let mut scene = at_the_inn();
        let speaker = Speaker::Character(scene.cast[0].id);
        let long = "SECRET. ".repeat(200);
        for (asked, thoughts) in [
            // Models whose template writes the first mark for them.
            (false, "SECRET. Teodor goes.\n[Next: Teodor]"),
            (true, long.as_str()),
            (true, "<think>After </think>, I write. SECRET."),
            (false, "<think>After </think>, I write. SECRET."),
        ] {
            scene.think = asked;
            let reply =
                format!("{thoughts}</think>\n[Now: noon | The inn]\n\"Hello.\"\n[Next: Osric]");
            let mut reader = ReplyReader::new(&scene, speaker, &[]);
            let mut shown = String::new();
            for letter in reply.chars() {
                let piece = reader.push(&letter.to_string());
                if reader.takes_back() {
                    shown.clear();
                }
                shown.push_str(&piece);
            }
            let end = reader.finish();
            shown.push_str(&end.rest);
            assert_eq!(shown.trim(), "\"Hello.\"", "{thoughts}");
            assert_eq!(end.next.as_deref(), Some("Osric"));
            assert!(end.thought && !end.unsure);
        }
        scene.think = true;
        let mut reader = ReplyReader::new(&scene, speaker, &[]);
        assert_eq!(reader.push("I must not say SECRET"), "");
        assert!(reader.finish().unsure);
    }

    #[test]
    fn thoughts_are_in_no_part_of_a_reply() {
        let mut scene = at_the_inn();
        let speaker = Speaker::Character(scene.cast[0].id);
        let teodor = scene.cast[2].id;
        for asked in [true, false] {
            scene.think = asked;
            // What stands in the thoughts looks like our own lines.
            let reply = "<think>SECRET. [Now: SECRET | SECRET]\nTeodor may come.\n[Next: Osric]</think>\n\n[Now: noon | The inn]\nTeodor comes in.\n[Here: Sam, Ilse, Marta, Osric, Teodor]\n[Next: Teodor]";
            let mut reader = ReplyReader::new(&scene, speaker, &[]);
            let mut story: String = reply.chars().map(|c| reader.push(&c.to_string())).collect();
            let end = reader.finish();
            story.push_str(&end.rest);
            assert_eq!(story.trim(), "Teodor comes in.");
            assert_eq!(
                (end.next.as_deref(), end.enters),
                (Some("Teodor"), Some(teodor))
            );
            assert!(end.thought);

            let mut reader = ReplyReader::new(&scene, speaker, &[]);
            assert_eq!(
                reader.push("<think>SECRET. Teodor comes in.\n[Next: Osric]"),
                ""
            );
            let end = reader.finish();
            assert!(end.thought && end.rest.is_empty() && end.next.is_none());
        }
        scene.think = false;
        assert!(!ReplyReader::new(&scene, speaker, &[]).finish().thought);
    }

    #[test]
    fn a_reply_says_who_comes_and_who_goes() {
        let scene = at_the_inn();
        let [ilse, marta, teodor] = [0, 1, 2].map(|at: usize| scene.cast[at].id);
        for reply in [
            "Teodor comes in, and Marta leaves.\n[Here: Sam, Ilse, Osric, Teodor]\n[Next: Teodor]",
            "Teodor comes in, and Marta leaves.\n[Next: Teodor]\n**[here: Ilse, Teodor and Osric ]**",
            "Teodor comes in, and Marta leaves. [Here: Ilse, Teodor, Osric] [Next: Teodor]",
        ] {
            let (story, end) = moves(&scene, Speaker::Narrator, reply);
            assert_eq!(story, "Teodor comes in, and Marta leaves.", "{reply}");
            assert_eq!(end.next.as_deref(), Some("Teodor"), "{reply}");
            assert_eq!(
                (end.enters, end.leaves),
                (Some(teodor), Some(marta)),
                "{reply}"
            );
        }
        // A character says only of themselves that they leave.
        let by = Speaker::Character(ilse);
        let (_, end) = moves(&scene, by, "Bye, Marta.\n[Here: Sam, Ilse, Osric]");
        assert_eq!(end.leaves, None);
        let (_, end) = moves(&scene, by, "\"Bye.\"\n[Here: Sam, Marta, Osric]");
        assert_eq!(end.leaves, Some(ilse));
        let (_, end) = moves(&scene, by, "Teodor!\n[Here: Sam, Marta, Osric, Teodor]");
        assert_eq!((end.enters, end.leaves), (Some(teodor), None));
    }

    #[test]
    fn whoever_is_left_out_may_have_gone_unnoticed() {
        let mut scene = at_the_inn();
        scene.narrator.style = NarratorStyle::VoicesEveryone;
        let [ilse, marta] = [0, 1].map(|at: usize| scene.cast[at].id);
        let missing = |scene: &Roleplay, speaker, here: &str| {
            let mut reader = ReplyReader::new(scene, speaker, &[]);
            reader.push(&format!("It is late.\n{here}"));
            reader.finish().missing
        };
        for (speaker, here, gone) in [
            (
                Speaker::Narrator,
                "[Here: Sam, Ilse, Marta, Osric]",
                Some(vec![]),
            ),
            (
                Speaker::Narrator,
                "[Here: Sam, Osric]",
                Some(vec![ilse, marta]),
            ),
            (Speaker::Narrator, "[Here: Sam]", Some(vec![ilse, marta])),
            // Others are seen to be gone too. Osric is up to another person.
            (Speaker::Character(ilse), "[Here: Sam]", Some(vec![marta])),
            // It says nothing about who is here.
            (Speaker::Narrator, "[Here: the inn]", None),
            (Speaker::Narrator, "[Here: ]", None),
            (Speaker::Narrator, "", None),
        ] {
            assert_eq!(missing(&scene, speaker, here), gone, "{here}");
        }
        // Whoever leaves at once is not missing as well.
        let (_, end) = moves(
            &scene,
            Speaker::Narrator,
            "Marta goes.\n[Here: Sam, Ilse, Osric]",
        );
        assert_eq!(end.leaves, Some(marta));
        assert_eq!(
            missing(
                &scene,
                Speaker::Narrator,
                "Marta goes. [Here: Sam, Ilse, Osric]"
            ),
            Some(vec![])
        );
        // The story goes on somewhere else, without those who stay behind.
        scene.branch = vec![crate::testing::line(Speaker::User, "We go up, Ilse.")];
        scene.branch[0].stamp = Some(Stamp {
            time: inn_protocol::Private::new("Evening".into()),
            place: inn_protocol::Private::new("The common room".into()),
        });
        for speaker in [Speaker::Narrator, Speaker::Character(ilse)] {
            for (place, gone) in [("Bedroom", true), ("Common room of the inn.", false)] {
                let reply = format!("[Now: Later | {place}]\nIt is late.\n[Here: Sam, Ilse]");
                let mut reader = ReplyReader::new(&scene, speaker, &[]);
                reader.push(&reply);
                let end = reader.finish();
                let behind = if gone { vec![marta] } else { vec![] };
                assert_eq!((end.leaves, end.behind), (None, behind), "{place}");
            }
        }
        // Without a narrator somebody has to stay who can answer.
        scene.cast.truncate(3);
        scene.narrator.style = NarratorStyle::None;
        assert_eq!(
            missing(&scene, Speaker::Character(ilse), "[Here: Sam]"),
            None
        );
    }

    #[test]
    fn nobody_comes_or_goes_without_need() {
        let mut scene = at_the_inn();
        for reply in [
            // All as it was, several forgotten, no list at all, and cut short.
            "Marta nods.\n[Here: Sam, Ilse, Marta, Osric]",
            "Marta nods to Ilse.\n[Here: Sam, Osric]",
            "Marta nods.\n[Here: the inn]",
            "Marta nods.\n[Here: ]",
            "Marta nods.\n[Here: Sam, Ilse",
            // Not told of: a slip of the model.
            "They talk.\n[Here: Sam, Ilse, Osric]",
            "They talk.\n[Here: Sam, Ilse, Marta, Osric, Teodor]",
            // A person plays them.
            "Osric nods.\n[Here: Sam, Ilse, Marta]",
        ] {
            let (story, end) = moves(&scene, Speaker::Narrator, reply);
            assert!(!story.contains('['), "{reply}");
            assert_eq!((end.enters, end.leaves), (None, None), "{reply}");
        }
        // Without a narrator somebody has to stay who can answer.
        scene.cast.pop();
        let ilse = Speaker::Character(scene.cast[0].id);
        let leaves = |scene: &Roleplay, here| moves(scene, ilse, here).1.leaves;
        scene.narrator.style = NarratorStyle::None;
        assert!(leaves(&scene, "Bye.\n[Here: Sam, Marta]").is_some());
        scene.cast[1].place = Presence::Away;
        assert_eq!(leaves(&scene, "Bye.\n[Here: Sam]"), None);
        // Whoever was in the last message and is gone was sent out just now.
        scene.branch = vec![crate::testing::line(Speaker::User, "Out, Teodor!")];
        scene.branch[0].present = Present::Known(vec![scene.persona.id, scene.cast[2].id]);
        let (_, end) = moves(&scene, Speaker::Narrator, "Hm.\n[Here: Ilse, Teodor]");
        assert_eq!(end.enters, None);
    }

    #[test]
    fn what_was_agreed_beside_the_story_is_kept_apart() {
        let mut scene = at_the_inn();
        let answer = "Then the storm breaks.\n\n[Agreed: The storm breaks tonight.]\n[Agreed: Marta, who is out, stays there.]\n[Agreed: Nothing else.]\n[Agreed: ]\n[Next: Marta Vale]";
        for agree in [true, false] {
            scene.agree = agree;
            for pieces in [vec![answer], letters(answer)] {
                for speaker in [Speaker::Outside, Speaker::Narrator] {
                    let mut reader = ReplyReader::new(&scene, speaker, &[]);
                    let shown: String = pieces.iter().map(|piece| reader.push(piece)).collect();
                    let end = reader.finish();
                    let shown = shown + &end.rest;
                    assert_eq!(end.next.as_deref(), Some("Marta Vale"));
                    if agree && speaker == Speaker::Outside {
                        assert_eq!(shown.trim(), "Then the storm breaks.");
                        assert_eq!(
                            end.agreed,
                            [
                                "The storm breaks tonight.",
                                "Marta, who is out, stays there."
                            ]
                        );
                    } else {
                        assert!(shown.contains("[Agreed: The storm") && end.agreed.is_empty());
                    }
                }
            }
        }
    }

    #[test]
    fn text_is_shown_as_soon_as_it_cannot_be_a_line() {
        let mut reader = ilse();
        // A time and place without brackets would show itself by now.
        let opening = "She nods, and looks at the door";
        assert_eq!(reader.push(opening), opening);
        assert_eq!(reader.push(". [N"), ".");
        assert_eq!(reader.push("ot now]"), " [Not now]");
    }

    #[test]
    fn a_stamp_in_another_form_or_place_is_taken_out() {
        for reply in [
            "[Day 3 | The bakery]\n*She nods.*\n[Next: Teodor]",
            "*She nods.*\n[Now: Day 3 | The bakery]\n[Next: Teodor]",
        ] {
            for pieces in [vec![reply], letters(reply)] {
                let (story, end) = read(&pieces);
                assert_eq!(story, "*She nods.*");
                assert_eq!(end.stamp.unwrap().place.expose(), "The bakery");
                assert_eq!(end.next.as_deref(), Some("Teodor"));
            }
        }
        // A small model leaves out the bar. The last time and place stay then.
        let reply = "\"Morning.\"\n\n[Now: Thursday, the bakery]\nShe nods.";
        for pieces in [vec![reply], letters(reply)] {
            let (story, end) = read(&pieces);
            assert_eq!(story, "\"Morning.\"\n\nShe nods.");
            assert!(end.stamp.is_none());
        }
        // Whoever was not asked for one may write what looks like it.
        let mut reader = ReplyReader::new(&scene(&["Ilse"]), Speaker::Narrator, &[]);
        let story = reader.push("[Tea | Cake]\nThe sign swings.");
        assert_eq!(
            story + &reader.finish().rest,
            "[Tea | Cake]\nThe sign swings."
        );
    }
}
