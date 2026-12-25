//! Writes what is true now into a prompt.

use std::collections::HashMap;

use inn_protocol::LedgerLine;
use uuid::Uuid;

use super::page::{Key, LedgerPage, LedgerReader, PageLine};
use super::request::line_name;
use super::{LONGEST_NAME, Ledger, LedgerPerson, told_apart};
use crate::map::{Scene, scenes, whereabouts_told};
use crate::memory::text::{Haystack, one_line, words};
use crate::memory::{Limits, when_and_where};
use crate::stamp;
use crate::turns::name_words;

/// The newest messages in which somebody who is away counts as spoken of.
const JUST_NOW: usize = 3;
/// Without it, the narrator would tell everyone.
const SECRET: &str = "nobody else knows";

const WEARING: &str = "wearing ";

/// The value is AI text, and none of it may look like a mark of ours or like
/// another line.
fn plain(text: &str) -> String {
    let text = one_line(text, usize::MAX);
    let text = text.replace('[', "(").replace(']', ")");
    text.replace(';', ",").replace('|', "/")
}

/// "The kitchen" and "Old kitchen, by the fire" are the same place. One that is not known
/// is no other.
fn is_elsewhere(one: &str, other: &str) -> bool {
    let (one, other) = (words(one), words(other));
    let shared = name_words(&one).any(|word| name_words(&other).any(|also| also == word));
    !one.is_empty() && !other.is_empty() && !shared && one != other
}

fn is_another_time(one: &str, other: &str) -> bool {
    let (one, other) = (words(one), words(other));
    !one.is_empty() && !other.is_empty() && one != other
}

/// A line with a note on who knows it, if not everybody does.
type Told<'a> = (&'a PageLine, Option<String>);

/// "kneading dough; wearing coat (torn), boots; Wound: a cut". Told as something that
/// one sees: a character who was given a form spoke of the records that are kept.
fn written(lines: &[&Told]) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut worn: Vec<String> = Vec::new();
    for (line, note) in lines {
        let (name, now) = (plain(line_name(&line.line)), plain(&line.now));
        let is_piece = matches!(line.line, LedgerLine::Piece(_));
        match note {
            None if is_piece && now.eq_ignore_ascii_case("worn") => worn.push(name),
            None if is_piece => worn.push(format!("{name} ({now})")),
            Some(note) if is_piece => worn.push(format!("{name} ({now}, {note})")),
            _ => {
                let told = match &line.line {
                    LedgerLine::Doing => now,
                    LedgerLine::Heading => format!("on the way to {now}"),
                    LedgerLine::Feeling => format!("feeling {now}"),
                    LedgerLine::Clothing => format!("{WEARING}{now}"),
                    _ if name.eq_ignore_ascii_case("carries") => format!("carrying {now}"),
                    _ => format!("{name}: {now}"),
                };
                parts.push(match note {
                    Some(note) => format!("{told} ({note})"),
                    None => told,
                });
            }
        }
    }
    if !worn.is_empty() {
        let is_doing = |(line, _): &&Told| line.line == LedgerLine::Doing;
        let after_doing = usize::from(lines.iter().any(is_doing));
        parts.insert(after_doing, format!("{WEARING}{}", worn.join(", ")));
    }
    parts.join("; ")
}

impl LedgerPage {
    /// One line about them, with as much as fits. None if nothing does.
    fn told(
        &self,
        name: &str,
        is_here: bool,
        limits: Limits,
        notes: Vec<Option<String>>,
    ) -> Option<String> {
        let name = plain(&one_line(name, LONGEST_NAME));
        let mut lines: Vec<Told> = self.lines.iter().zip(notes).collect();
        let place = self.place.as_ref().filter(|stamp| stamp::is_valid(stamp));
        let place = place.filter(|_| !is_here).map_or(String::new(), |stamp| {
            let stamp = when_and_where(std::slice::from_ref(stamp));
            format!(" ({})", plain(&stamp))
        });
        while !lines.is_empty() {
            let is_old = |(line, _): &&Told| line.last_seen || !is_here;
            let (old, new): (Vec<_>, Vec<_>) = lines.iter().partition(is_old);
            let mut told = name.clone();
            if !new.is_empty() {
                told += &format!(": {}", written(&new));
            }
            if !old.is_empty() {
                told += &format!(". When last seen{place}: {}", written(&old));
            }
            told.push('.');
            if (limits.count)(&told) <= limits.tokens {
                return Some(told);
            }
            lines.pop();
        }
        None
    }
}

impl Ledger {
    /// What somebody has on now, as "coat (torn), boots", for a picture that the user
    /// sees. Nothing secret. None if nothing is noted, or the Ledger is off.
    pub(crate) fn worn(&self, whose: Uuid) -> Option<String> {
        if self.settings.runs == inn_protocol::LedgerRuns::Off {
            return None;
        }
        let page = self.page(whose, LedgerReader::Narrator);
        let pieces = page.lines.iter();
        let pieces =
            pieces.filter(|line| matches!(line.line, LedgerLine::Piece(_)) && !line.secret);
        let pieces: Vec<Told> = pieces.map(|line| (line, None)).collect();
        let written = written(&pieces.iter().collect::<Vec<_>>());
        written.strip_prefix(WEARING).map(str::to_owned)
    }

    /// What `reader` is told before a reply: a line about each person on stage,
    /// and one about anybody away who was just spoken of. Put them just before the
    /// newest message. Nothing is told that came only from a message in `left_out`:
    /// [`crate::story::left_out`] gives these.
    ///
    /// `people` are all characters and personas of the roleplay. A tenth of the
    /// prompt is enough room. Those who matter most come first.
    pub fn tell(
        &self,
        reader: LedgerReader,
        stage: &[Uuid],
        people: &[LedgerPerson],
        left_out: &[Uuid],
        limits: Limits,
    ) -> Vec<String> {
        let of_group = self.of_group(left_out);
        let ledger = of_group.as_ref().unwrap_or(self);
        ledger.tell_all(reader, stage, people, limits)
    }

    /// Whether what somebody was doing is over, because the story has gone on to another
    /// place or time since. The messages say what they do now, and until the next round is
    /// read, the page would say that they are still at the dishes, a night later.
    ///
    /// If a round of the new time was read, the line is as it was found then. An AI says
    /// nothing about a line that still holds, so no change would show it.
    fn is_over(&self, line: &PageLine, last_seen: Option<usize>, scenes: &[Scene]) -> bool {
        let Some(now) = last_seen.filter(|_| line.line == LedgerLine::Doing && !line.locked) else {
            return false;
        };
        if is_elsewhere(scenes[line.at].place, scenes[now].place) {
            return true;
        }
        let read = (line.at..=now).rev().find(|at| {
            let message = &self.messages[*at];
            message.is_story() && message.notes.read == Some(message.revision)
        });
        let known = read.unwrap_or(line.at);
        is_another_time(scenes[known].time, scenes[now].time)
    }

    fn tell_all(
        &self,
        reader: LedgerReader,
        stage: &[Uuid],
        people: &[LedgerPerson],
        mut limits: Limits,
    ) -> Vec<String> {
        if self.settings.runs == inn_protocol::LedgerRuns::Off {
            return Vec::new();
        }
        let people = &told_apart(people);
        let heard = self.messages.iter().rev().filter(|message| match reader {
            LedgerReader::Narrator => true,
            LedgerReader::Character(id) => message.was_there(id),
        });
        let recent: Vec<String> = heard.filter_map(|m| m.story()).take(JUST_NOW).collect();
        let recent = Haystack::new(&recent.join("\n"));
        let is_here = |person: &LedgerPerson| stage.contains(&person.id);
        let mut told: Vec<&LedgerPerson> = people
            .iter()
            .filter(|person| {
                let mut names = std::iter::once(&person.name).chain(&person.other_names);
                is_here(person) || names.any(|name| recent.has(name))
            })
            .collect();
        told.sort_by_key(|person| {
            let is_self = reader == LedgerReader::Character(person.id);
            let first = (is_self, is_here(person), person.importance);
            std::cmp::Reverse(first)
        });
        let mut lines = Vec::new();
        // The same as on the reader's map.
        let walks = match &self.map {
            Some(map) => whereabouts_told(self, map, people, reader),
            None => HashMap::new(),
        };
        let scenes = scenes(&self.messages);
        for person in told {
            let mut page = self.page(person.id, reader);
            // Of somebody away it is told when that was.
            if is_here(person) {
                let last_seen = page.last_seen;
                page.lines
                    .retain(|line| line.last_seen || !self.is_over(line, last_seen, &scenes));
            }
            // The narrator knows everything, and must not tell it to everyone.
            let others = people.iter().filter(|other| {
                let is_narrator = reader == LedgerReader::Narrator;
                is_narrator && is_here(other) && other.id != person.id
            });
            let others: Vec<&LedgerPerson> = others.collect();
            let readers: Vec<LedgerReader> = others
                .iter()
                .map(|other| LedgerReader::Character(other.id))
                .collect();
            let (views, _) = self.known(person.id, &readers, self.messages.len());
            let note = |line: &PageLine| {
                if line.secret {
                    return Some(SECRET.to_owned());
                }
                let key = Key::from(&line.line);
                let known = others.iter().zip(&views).filter(|(_, view)| {
                    let known = view.get(&key);
                    known.is_some_and(|known| known.now.to_string() == line.now)
                });
                let known: Vec<String> = known.map(|(other, _)| plain(&other.label())).collect();
                if known.len() == others.len() {
                    None
                } else if known.is_empty() {
                    Some("nobody else here knows".to_owned())
                } else {
                    Some(format!(
                        "of the others here, only known to {}",
                        known.join(", ")
                    ))
                }
            };
            let notes = page.lines.iter().map(note).collect();
            if let Some(walk) = walks.get(&person.id).filter(|_| !is_here(person)) {
                for line in &mut page.lines {
                    if line.line == LedgerLine::Heading {
                        line.now = format!("{} ({})", line.now, walk.told(&line.now, reader));
                    }
                }
            }
            let told = page.told(&person.label(), is_here(person), limits, notes);
            if let Some(line) = told {
                limits.tokens -= (limits.count)(&line);
                lines.push(line);
            }
        }
        lines
    }
}
