//! Takes the engine's own lines out of a reply while it streams: the time and
//! place on the first, and who speaks next on the last.

use inn_protocol::{STORY_LIMITS, Stamp};
use serde::Serialize;
use ts_rs::TS;

use crate::stamp::{LastLine, StampReader};
use crate::story::Audience;
use crate::{Member, Roleplay, Speaker, private_debug};

const MARK: &str = "[next:";
const MOST: usize = STORY_LIMITS.name as usize;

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
}

/// Reads one reply to the story. Not for answers out of character.
///
/// Text is held back only as long as it could still belong to one of the lines.
pub struct ReplyReader {
    stamp: StampReader,
    keeps_stamp: bool,
    next: NextReader,
    last: LastLine,
}

private_debug!(ReplyEnd, ReplyReader);

impl ReplyReader {
    /// Takes what the prompt was built from. A stamp counts only from a speaker
    /// who was asked for one.
    pub fn new(scene: &Roleplay, speaker: Speaker) -> Self {
        // Some models put the name in front of everything.
        let name = match speaker {
            Speaker::Character(id) => scene.cast.iter().find(|member| member.id == id),
            _ => None,
        };
        let asked = scene.asks_for_a_stamp(speaker);
        let now = scene.stamp_for(Audience::Narrator).cloned();
        Self {
            stamp: StampReader::new(name.map_or("Narrator", Member::name)).loosely(asked, now),
            keeps_stamp: asked,
            next: NextReader::default(),
            last: LastLine::default(),
        }
    }

    /// Takes the next piece of the reply and returns the story text to show.
    pub fn push(&mut self, piece: &str) -> String {
        let story = self.next.push(&self.stamp.push(piece));
        self.last.push(&story)
    }

    /// Call when the reply has ended, also when it was cut short.
    pub fn finish(mut self) -> ReplyEnd {
        let (left, stamp) = self.stamp.finish();
        let mut story = self.next.push(&left);
        let (left, next) = self.next.finish();
        story.push_str(&left);
        let mut rest = self.last.push(&story);
        let (left, at_the_end) = self.last.finish();
        rest.push_str(&left);
        let stamp = stamp.or(at_the_end);
        ReplyEnd {
            rest,
            stamp: stamp.filter(|_| self.keeps_stamp),
            next,
        }
    }
}

#[derive(Default)]
struct NextReader {
    held: String,
}

enum Found {
    /// Nothing from here on can be the line. Blank space and decoration at the
    /// end may still come before one.
    No,
    /// Could still become the line, which would start here.
    Unsure(usize),
    /// A whole line, with nothing after it yet.
    Last { starts: usize, name: String },
    /// A whole line that the reply went on after.
    Passed { starts: usize, ends: usize },
}

impl NextReader {
    fn push(&mut self, piece: &str) -> String {
        self.held.push_str(piece);
        let mut story = String::new();
        loop {
            let keep_from = match look(&self.held) {
                Found::Passed { starts, ends } => {
                    // Not the last line after all, but not story either.
                    story.push_str(&self.held[..starts]);
                    self.held.drain(..ends);
                    continue;
                }
                Found::No => self.held.len(),
                Found::Unsure(starts) | Found::Last { starts, .. } => starts,
            };
            let keep_from = trimmed(&self.held[..keep_from]);
            story.extend(self.held.drain(..keep_from));
            return story;
        }
    }

    fn finish(self) -> (String, Option<String>) {
        let (starts, next) = match look(&self.held) {
            Found::Unsure(starts) => (starts, None),
            Found::Last { starts, name } => (starts, Some(name)),
            _ => return (self.held, None),
        };
        let story = self.held[..starts].trim_end().to_owned();
        (story, next.filter(|name| !name.is_empty()))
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

fn look(text: &str) -> Found {
    for (at, _) in text.match_indices('[') {
        let rest = &text[at..];
        let marked = rest
            .chars()
            .zip(MARK.chars())
            .take_while(|(a, b)| a.eq_ignore_ascii_case(b))
            .count();
        // Some models set the line in bold or as code.
        let bare = text[..at].trim_end_matches(is_dressing).len();
        let dressing = &text[bare..at];
        if marked < MARK.len() {
            // Matched characters are ASCII, so this counts bytes too.
            if marked == rest.len() {
                return Found::Unsure(bare);
            }
            continue;
        }
        let body = &rest[MARK.len()..];
        let end = body.find([']', '\n']);
        let name = &body[..end.unwrap_or(body.len())];
        if name.chars().count() > MOST + 20 {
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
                name: name.trim().to_owned(),
            };
        }
        return Found::Passed {
            starts,
            ends: text.len() - after.len(),
        };
    }
    Found::No
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::scene;
    use crate::{Presence, Stamps};

    fn ilse() -> ReplyReader {
        let mut scene = scene(&["Ilse"]);
        scene.stamps = Stamps::Shown;
        ReplyReader::new(&scene, Speaker::Character(scene.cast[0].id))
    }

    #[test]
    fn a_stamp_counts_only_from_who_was_asked() {
        let mut scene = scene(&["Ilse"]);
        let ilse = Speaker::Character(scene.cast[0].id);
        let stamped = |scene: &Roleplay, speaker| {
            let mut reader = ReplyReader::new(scene, speaker);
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

    #[test]
    fn text_is_shown_as_soon_as_it_cannot_be_a_line() {
        let mut reader = ilse();
        assert_eq!(reader.push("She nods"), "She nods");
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
        // Whoever was not asked for one may write what looks like it.
        let mut reader = ReplyReader::new(&scene(&["Ilse"]), Speaker::Narrator);
        let story = reader.push("[Tea | Cake]\nThe sign swings.");
        assert_eq!(
            story + &reader.finish().rest,
            "[Tea | Cake]\nThe sign swings."
        );
    }
}
