//! Where and when the story is. The model states it on the first line of each
//! reply, in a fixed form, and [`StampReader`] takes that line out again.

use inn_protocol::text::is_line;
use inn_protocol::{STORY_LIMITS, Stamp};
use serde::Serialize;
use ts_rs::TS;

use crate::private_debug;

/// The most characters in each of the two texts.
const MOST: usize = STORY_LIMITS.stamp as usize;
const MARK: &str = "[now:";
/// The two texts, with room for untidy spacing. A line that goes on for longer
/// without closing is story that only looks like a stamp.
const LONGEST: usize = 2 * MOST + 20;

private_debug!(StampedReply, StampReader);

/// A stamp comes from a model or a shared scene, so it is untrusted. Only one
/// with two short lines that hide nothing is ever used. Either may be empty.
pub(crate) fn is_valid(stamp: &Stamp) -> bool {
    let texts = [&stamp.time, &stamp.place].map(|text| text.expose().as_str());
    texts.iter().all(|text| is_line(text, 0, MOST)) && texts != ["", ""]
}

/// The fixed form, in which the texts cannot be taken for the end of it.
pub(crate) fn line(stamp: &Stamp) -> String {
    let [time, place] = [&stamp.time, &stamp.place].map(|text| {
        text.expose()
            .replace('[', "(")
            .replace(']', ")")
            .replace('|', "/")
    });
    format!("[Now: {time} | {place}]")
}

/// Reads what stands between the mark and the end of the line. None if it is
/// broken, or only repeats the form.
fn parse(text: &str) -> Option<Stamp> {
    let (time, place) = text.split_once('|')?;
    let (time, place) = (time.trim(), place.trim());
    if time.eq_ignore_ascii_case("time") && place.eq_ignore_ascii_case("place") {
        return None;
    }
    let stamp = Stamp {
        time: time.to_owned().into(),
        place: place.to_owned().into(),
    };
    is_valid(&stamp).then_some(stamp)
}

/// What is left when a reply has ended.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct StampedReply {
    /// Story text that was still held back.
    pub rest: String,
    /// None if the line was missing or broken: the last stamp stays.
    pub stamp: Option<Stamp>,
}

/// Separates the stamp from a story reply while it streams.
///
/// Text is held back only as long as it could still be the stamp's line. A line
/// that turns out to be something else comes out whole.
pub struct StampReader {
    speaker: String,
    held: String,
    stage: Stage,
    stamp: Option<Stamp>,
}

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    /// Nothing has been let through yet.
    Line,
    /// The line is out, and the blank space after it is being dropped.
    Gap,
    Story,
}

enum Found {
    /// Could still become a stamp. True if part of its line is already here.
    Unsure(bool),
    Story,
    Line {
        stamp: Option<Stamp>,
        ends: usize,
    },
}

impl StampReader {
    /// `speaker` is the name some models put in front of everything.
    pub fn new(speaker: &str) -> Self {
        Self {
            speaker: speaker.trim().to_owned(),
            held: String::new(),
            stage: Stage::Line,
            stamp: None,
        }
    }

    /// Takes the next piece of the reply and returns the story text to show.
    pub fn push(&mut self, piece: &str) -> String {
        self.held.push_str(piece);
        if self.stage == Stage::Line {
            match self.look() {
                Found::Unsure(_) => return String::new(),
                Found::Story => self.stage = Stage::Story,
                Found::Line { stamp, ends } => {
                    self.stamp = stamp;
                    self.held.drain(..ends);
                    self.stage = Stage::Gap;
                }
            }
        }
        if self.stage == Stage::Gap {
            let blank = self.held.len() - self.held.trim_start().len();
            self.held.drain(..blank);
            if self.held.is_empty() {
                return String::new();
            }
            self.stage = Stage::Story;
        }
        std::mem::take(&mut self.held)
    }

    /// Call when the reply has ended, also when it was cut short.
    pub fn finish(mut self) -> StampedReply {
        // A line that was cut off part way is not story.
        let cut_line = self.stage == Stage::Line && matches!(self.look(), Found::Unsure(true));
        if cut_line {
            self.held.clear();
        }
        StampedReply {
            rest: self.held,
            stamp: self.stamp,
        }
    }

    fn look(&self) -> Found {
        let mut rest = self.held.trim_start();
        if !self.speaker.is_empty() {
            let name = format!("{}:", self.speaker);
            if let Some(after) = rest.strip_prefix(&name) {
                rest = after.trim_start();
            } else if name.starts_with(rest) {
                return Found::Unsure(false);
            }
        }
        // Some models set the line in bold or as code.
        let bare = rest.trim_start_matches(['*', '_', '`']);
        let dressing = &rest[..rest.len() - bare.len()];
        let marked = bare
            .chars()
            .zip(MARK.chars())
            .take_while(|(a, b)| a.eq_ignore_ascii_case(b))
            .count();
        if marked < MARK.len() {
            // Matched characters are ASCII, so this counts bytes too.
            return if marked == bare.len() {
                Found::Unsure(!rest.is_empty())
            } else {
                Found::Story
            };
        }

        let body = &bare[MARK.len()..];
        let end = body.find([']', '\n']);
        let text = &body[..end.unwrap_or(body.len())];
        if text.chars().count() > LONGEST {
            return Found::Story;
        }
        let Some(end) = end else {
            return Found::Unsure(true);
        };
        let stamp = parse(text);
        if body[end..].starts_with('\n') {
            // Never closed. Nothing is lost if all of it is the stamp, but
            // otherwise story may have run on in the same line.
            return match stamp {
                Some(_) => Found::Line {
                    stamp,
                    ends: self.held.len() - body.len() + end,
                },
                None => Found::Story,
            };
        }
        let after = &body[end + 1..];
        let closing: String = dressing.chars().rev().collect();
        let after = match after.strip_prefix(&closing) {
            Some(after) => after,
            // The dressing may still be on its way.
            None if closing.starts_with(after) => return Found::Unsure(true),
            None => after,
        };
        Found::Line {
            stamp,
            ends: self.held.len() - after.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str = "[Now: Day 3, evening | The bakery]";

    fn read(pieces: &[&str]) -> (String, Option<Stamp>) {
        let mut reader = StampReader::new("Ilse");
        let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
        let end = reader.finish();
        story.push_str(&end.rest);
        (story, end.stamp)
    }

    fn bakery() -> Option<Stamp> {
        Some(Stamp {
            time: "Day 3, evening".to_owned().into(),
            place: "The bakery".to_owned().into(),
        })
    }

    #[test]
    fn the_line_is_taken_out_wherever_the_stream_is_split() {
        for line in [
            LINE.to_owned(),
            format!("\n**{LINE}**"),
            format!("Ilse: {LINE}"),
            format!("`{LINE}`"),
            "[now:Day 3, evening|The bakery ]".to_owned(),
            "[Now: Day 3, evening | The bakery".to_owned(),
        ] {
            let reply = format!("{line}\r\n\n*Flour* everywhere. é [sic]");
            let ends = |at: &usize| reply.is_char_boundary(*at);
            for at in (0..=reply.len()).filter(ends) {
                let (story, stamp) = read(&[&reply[..at], &reply[at..]]);
                assert_eq!(story, "*Flour* everywhere. é [sic]", "{line} at {at}");
                assert!(stamp == bakery(), "{line} at {at}");
            }
            let single: Vec<String> = reply.chars().map(String::from).collect();
            let single: Vec<&str> = single.iter().map(String::as_str).collect();
            assert_eq!(read(&single).0, "*Flour* everywhere. é [sic]");
        }
    }

    #[test]
    fn a_reply_cut_inside_the_line_shows_none_of_it() {
        for line in [LINE.to_owned(), format!("**{LINE}**")] {
            for at in 0..=line.len() {
                let (story, stamp) = read(&[&line[..at]]);
                assert_eq!(story, "", "cut at {at}");
                assert_eq!(stamp.is_some(), at == line.len(), "{at}");
                let single: Vec<&str> = line[..at].split_inclusive(|_: char| true).collect();
                assert_eq!(read(&single).0, "", "cut at {at}");
            }
        }
        for at in "Ilse: ".len() + 1..LINE.len() {
            assert_eq!(read(&[&format!("Ilse: {LINE}")[..at]]).0, "");
        }
    }

    #[test]
    fn the_form_survives_any_text() {
        let stamp = Stamp {
            time: String::new().into(),
            place: "Room [4] | attic".to_owned().into(),
        };
        assert_eq!(line(&stamp), "[Now:  | Room (4) / attic]");
        assert_eq!(read(&[&line(&stamp)]).1.unwrap().time.expose(), "");
    }

    #[test]
    fn a_broken_line_keeps_the_last_stamp() {
        let long = "x".repeat(MOST + 1);
        for line in [
            "[Now: evening]".to_owned(),
            "[Now: | ]".to_owned(),
            "[Now: time | place]".to_owned(),
            format!("[Now: {long} | The bakery]"),
            "[Now: Day 3 | The\u{200b} bakery]".to_owned(),
        ] {
            let (story, stamp) = read(&[&line, "\nShe nods."]);
            assert_eq!((story.as_str(), stamp.is_none()), ("She nods.", true));
        }
    }

    #[test]
    fn story_text_is_never_swallowed() {
        let long = format!("[Now: Day 3 | The bakery. {}", "She waits. ".repeat(20));
        for story in [
            "",
            "Ilse",
            "Ilse: Hm.",
            "*She nods.*",
            "[Nowhere to go.]",
            "  \n Hm.",
            "[Now: she runs.\nThe door slams.",
            &format!("She stops.\n{LINE}"),
            &long,
        ] {
            let (seen, stamp) = read(&[story]);
            assert_eq!(seen, story);
            assert!(stamp.is_none());
        }
        // On the same line as the stamp.
        assert_eq!(read(&[LINE, " She nods."]).0, "She nods.");
    }
}
