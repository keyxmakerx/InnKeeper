//! Where and when the story is. The model states it on the first line of each
//! reply, in a fixed form, and [`StampReader`] takes that line out again.

use inn_protocol::text::is_line;
use inn_protocol::{STORY_LIMITS, Stamp};
/// The most characters in the time.
const MOST_TIME: usize = STORY_LIMITS.time as usize;
/// The place can be one with a name of its own on the map.
const MOST_PLACE: usize = STORY_LIMITS.name as usize;
const MARK: &str = "[now:";
/// Some models set the line in bold or as code.
const DRESSING: [char; 3] = ['*', '_', '`'];
/// The two texts, with room for untidy spacing. A line that goes on for longer
/// without closing is story that only looks like a stamp.
const LONGEST: usize = MOST_TIME + MOST_PLACE + 20;

/// A stamp comes from a model or a shared scene, so it is untrusted. Only one
/// with two short lines that hide nothing is ever used. Either may be empty.
pub(crate) fn is_valid(stamp: &Stamp) -> bool {
    let (time, place) = (stamp.time.expose(), stamp.place.expose());
    is_line(time, 0, MOST_TIME)
        && is_line(place, 0, MOST_PLACE)
        && !(time.is_empty() && place.is_empty())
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
    let (time, place) = (without(time, "time:"), without(place, "place:"));
    if time.eq_ignore_ascii_case("time") && place.eq_ignore_ascii_case("place") {
        return None;
    }
    let stamp = Stamp {
        time: time.to_owned().into(),
        place: place.to_owned().into(),
    };
    is_valid(&stamp).then_some(stamp)
}

/// Without a label of the model's own.
fn without<'a>(text: &'a str, label: &str) -> &'a str {
    let text = text.trim();
    match text.get(..label.len()) {
        Some(begin) if begin.eq_ignore_ascii_case(label) => text[label.len()..].trim(),
        _ => text,
    }
}

/// Separates the stamp from a story reply while it streams.
///
/// Text is held back only as long as it could still be the stamp's line. A line
/// that turns out to be something else comes out whole.
#[derive(Clone)]
pub struct StampReader {
    speaker: String,
    held: String,
    stage: Stage,
    stamp: Option<Stamp>,
    /// Whether the line may lack its mark, as in `[Evening | Kitchen]`.
    loose: bool,
    /// What holds now, for a line with a colon in place of the bar.
    now: Option<Stamp>,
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
            loose: false,
            now: None,
        }
    }

    /// For a model that was asked for the line: small ones often leave out its mark.
    /// `now` is the stamp that holds, by which `[Evening: Kitchen]` is told from
    /// story in brackets.
    pub fn loosely(mut self, loose: bool, now: Option<Stamp>) -> Self {
        self.loose = loose;
        self.now = now;
        self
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

    /// The story text still held back, and the stamp. None if the line was
    /// missing or broken: the last stamp stays.
    pub fn finish(mut self) -> (String, Option<Stamp>) {
        if self.stage == Stage::Line && self.loose && self.held.contains(']') {
            // Nothing comes behind it any more.
            self.held.push('\n');
            match self.look() {
                Found::Line { stamp, .. } => return (String::new(), stamp),
                _ => self.held.pop(),
            };
        }
        // A line that was cut off part way is not story.
        let cut_line = self.stage == Stage::Line && matches!(self.look(), Found::Unsure(true));
        if cut_line {
            self.held.clear();
        }
        (self.held, self.stamp)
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
        let bare = rest.trim_start_matches(DRESSING);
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
            } else if self.loose {
                self.look_without_mark(bare, dressing)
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
        let closing = closing(dressing);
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

    /// Two texts with a colon between them, one of which holds now already.
    fn with_a_colon(&self, text: &str) -> Option<Stamp> {
        let now = self.now.as_ref()?;
        let same = |text: &str, held: &str| {
            let held = held.trim().to_lowercase();
            !held.is_empty() && text.trim().to_lowercase() == held
        };
        // A time can hold a colon too.
        let mut colons = text.match_indices(':');
        let (at, _) = colons.find(|(at, _)| {
            same(&text[..*at], now.time.expose()) || same(&text[at + 1..], now.place.expose())
        })?;
        parse(&format!("{}|{}", &text[..at], &text[at + 1..]))
    }

    /// Two short texts with a bar between them, alone in their brackets and on their
    /// line. Anything else in brackets is story.
    fn look_without_mark(&self, bare: &str, dressing: &str) -> Found {
        let Some(body) = bare.strip_prefix('[') else {
            return self.look_without_brackets(bare);
        };
        let end = body.find([']', '\n']);
        let text = &body[..end.unwrap_or(body.len())];
        let bars = text.matches('|').count();
        if text.chars().count() > LONGEST || bars > 1 {
            return Found::Story;
        }
        let Some(end) = end else {
            return Found::Unsure(bars == 1 || self.with_a_colon(text).is_some());
        };
        if body[end..].starts_with('\n') {
            return Found::Story;
        }
        let stamp = match bars {
            0 => self.with_a_colon(text),
            _ => parse(text),
        };
        let Some(stamp) = stamp else {
            return Found::Story;
        };
        let after = &body[end + 1..];
        let line = after.split('\n').next().unwrap_or_default();
        if !closing(dressing).starts_with(line.trim()) {
            return Found::Story;
        }
        if !after.contains('\n') {
            return Found::Unsure(true);
        }
        Found::Line {
            stamp: Some(stamp),
            ends: self.held.len() - after.len() + line.len(),
        }
    }
}

impl StampReader {
    /// `Now: Evening | Kitchen`, or without its first word, alone on the first line.
    fn look_without_brackets(&self, bare: &str) -> Found {
        /// A time is short. Story is not held back for longer.
        const TIME: usize = 30;
        const WORD: &str = "now:";
        let small = bare.to_ascii_lowercase();
        if WORD.starts_with(&small) {
            return Found::Unsure(false);
        }
        let is_named = small.starts_with(WORD);
        let line = bare.split('\n').next().unwrap_or_default();
        let text = if is_named { &line[WORD.len()..] } else { line };
        let is_whole = line.len() < bare.len();
        let bars = text.matches('|').count();
        let long = if bars == 0 && !is_named {
            TIME
        } else {
            LONGEST
        };
        if bars > 1 || text.contains(['"', '\u{201c}', '\u{201e}']) || text.chars().count() > long {
            return Found::Story;
        }
        if !is_whole {
            return Found::Unsure(false);
        }
        let text = text.trim_matches(|c: char| c.is_whitespace() || DRESSING.contains(&c));
        match parse(text).filter(|_| bars == 1) {
            Some(stamp) => Found::Line {
                stamp: Some(stamp),
                ends: self.held.len() - bare.len() + line.len(),
            },
            None => Found::Story,
        }
    }
}

/// What ends the dressing that begins so.
fn closing(dressing: &str) -> String {
    dressing.chars().rev().collect()
}

/// Takes out a stamp that a model wrote at the end of its reply, and one on a line of
/// its own in the middle if it was asked for a stamp.
#[derive(Clone, Default)]
pub(crate) struct LastLine {
    held: String,
    asked: bool,
    /// The one from the middle.
    stamp: Option<Stamp>,
}

impl LastLine {
    pub(crate) fn new(asked: bool) -> Self {
        Self {
            asked,
            ..Self::default()
        }
    }

    pub(crate) fn push(&mut self, piece: &str) -> String {
        self.held.push_str(piece);
        if self.asked {
            while let Some((from, to, stamp)) = in_the_middle(&self.held) {
                self.held.replace_range(from..to, "\n\n");
                self.stamp = stamp.or(self.stamp.take());
            }
        }
        let starts = self.starts().unwrap_or(self.held.len());
        let blank = |c: char| c.is_whitespace() || DRESSING.contains(&c);
        let keep_from = self.held[..starts].trim_end_matches(blank).len();
        self.held.drain(..keep_from).collect()
    }

    /// The story text still held back, and the stamp.
    pub(crate) fn finish(self) -> (String, Option<Stamp>) {
        let Some(starts) = self.starts() else {
            return (self.held, self.stamp);
        };
        let (story, line) = self.held.split_at(starts);
        let body = line.get(MARK.len()..).unwrap_or_default();
        let (text, after) = body.split_once(']').unwrap_or((body, ""));
        let stamp = body.contains(']').then(|| parse(text)).flatten();
        let story = story.trim_end();
        let story = story.strip_suffix(&closing(after.trim())).unwrap_or(story);
        (story.trim_end().to_owned(), stamp.or(self.stamp))
    }

    /// Where the line begins, or what could still become it.
    fn starts(&self) -> Option<usize> {
        let mut brackets = self.held.match_indices('[').map(|(at, _)| at);
        brackets.find(|at| {
            let rest = &self.held[*at..];
            let Some(mark) = rest.get(..MARK.len()) else {
                return MARK.starts_with(&rest.to_lowercase());
            };
            let body = &rest[mark.len()..];
            if !mark.eq_ignore_ascii_case(MARK) {
                return false;
            }
            let end = body.find([']', '\n']);
            let text = &body[..end.unwrap_or(body.len())];
            let after = &body[end.unwrap_or(body.len())..];
            let after = after.strip_prefix(']').unwrap_or(after);
            let is_last = |c: char| c.is_whitespace() || DRESSING.contains(&c);
            text.chars().count() <= LONGEST
                && after.chars().all(is_last)
                && !body[end.unwrap_or(0)..].starts_with('\n')
        })
    }
}

/// A stamp on a line of its own with story before and behind it, and the blank around
/// it. The story before it may have been shown already. Without a stamp if the line is
/// broken, as `[Now: Thursday, market square]` is: small models write that too, and it is
/// no story either.
fn in_the_middle(text: &str) -> Option<(usize, usize, Option<Stamp>)> {
    text.match_indices('[').find_map(|(at, _)| {
        let line = text[at..].get(MARK.len()..)?;
        if !text[at..at + MARK.len()].eq_ignore_ascii_case(MARK) {
            return None;
        }
        let end = line
            .find([']', '\n'])
            .filter(|end| line[*end..].starts_with(']'))?;
        if line[..end].chars().count() > LONGEST {
            return None;
        }
        let stamp = parse(&line[..end]);
        // `**[Now: ...]**`, but not the star that ends the story before it.
        let before = text[..at].trim_end_matches(DRESSING);
        let after = &line[end + 1..];
        let after = after
            .strip_prefix(&closing(&text[before.len()..at]))
            .unwrap_or(after);
        let from = before.trim_end().len();
        let rest = after.trim_start();
        let is_alone =
            before[from..].contains('\n') && after[..after.len() - rest.len()].contains('\n');
        (is_alone && !rest.is_empty()).then(|| (from, text.len() - rest.len(), stamp))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str = "[Now: Day 3, evening | The bakery]";

    fn read(pieces: &[&str]) -> (String, Option<Stamp>) {
        let mut reader = StampReader::new("Ilse");
        let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
        let (rest, stamp) = reader.finish();
        story.push_str(&rest);
        (story, stamp)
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
    fn a_place_may_be_as_long_as_a_name() {
        let [time, place] = [MOST_TIME, MOST_PLACE].map(|most| "\u{3042}".repeat(most));
        let line = format!("[Now: {time} | {place}]");
        let (story, stamp) = read(&[&line, "\nShe nods."]);
        assert_eq!(story, "She nods.");
        let stamp = stamp.unwrap();
        assert_eq!((stamp.time.expose(), stamp.place.expose()), (&time, &place));
    }

    #[test]
    fn a_broken_line_keeps_the_last_stamp() {
        let [long, longer] = [MOST_TIME, MOST_PLACE].map(|most| "x".repeat(most + 1));
        for line in [
            "[Now: evening]".to_owned(),
            "[Now: | ]".to_owned(),
            "[Now: time | place]".to_owned(),
            format!("[Now: {long} | The bakery]"),
            format!("[Now: Day 3 | {longer}]"),
            "[Now: Day 3 | The\u{200b} bakery]".to_owned(),
        ] {
            let (story, stamp) = read(&[&line, "\nShe nods."]);
            assert_eq!((story.as_str(), stamp.is_none()), ("She nods.", true));
        }
    }

    #[test]
    fn story_text_is_never_swallowed() {
        let long = format!("[Now: Day 3 | The bakery. {}", "She waits. ".repeat(30));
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

    #[test]
    fn a_line_without_its_mark_is_taken_too() {
        let kitchen = "[Evening | The kitchen above the smithy]";
        for (line, time) in [
            (kitchen.to_owned(), "Evening"),
            (format!("**{kitchen}**"), "Evening"),
            (format!("Ilse: {kitchen}"), "Evening"),
            ("[Time: 08:15 | Place: Ferry landing]".to_owned(), "08:15"),
        ] {
            let reply = format!("{line}\n\n\"Quiet [so far].\"");
            for at in 0..=reply.len() {
                let mut reader = StampReader::new("Ilse").loosely(true, None);
                let mut story = reader.push(&reply[..at]);
                story.push_str(&reader.push(&reply[at..]));
                let (rest, stamp) = reader.finish();
                assert_eq!(story + &rest, "\"Quiet [so far].\"", "{line} at {at}");
                assert_eq!(stamp.unwrap().time.expose(), time);
            }
            // With nothing behind it.
            let mut reader = StampReader::new("Ilse").loosely(true, None);
            assert_eq!(reader.push(&line), "");
            let (story, stamp) = reader.finish();
            assert_eq!((story.as_str(), stamp.is_some()), ("", true), "{line}");
        }
        for story in [
            "[She waits.]\nHm.",
            "[A | B] she reads aloud.",
            "[one | two | three]\nHm.",
            "[ | ]\nHm.",
            "[She stops",
            "[Tea | or not\nHm.",
            "She nods.\n[Evening | Kitchen]",
        ] {
            let mut reader = StampReader::new("Ilse").loosely(true, None);
            let single = story.split_inclusive(|_: char| true);
            let seen: String = single.map(|c| reader.push(c)).collect();
            let (rest, stamp) = reader.finish();
            assert_eq!(seen + &rest, story);
            assert!(stamp.is_none(), "{story}");
        }
        // Without its brackets too, alone on the first line.
        for (line, stamp) in [
            ("Now: Nine a.m. | Pell's Books", true),
            ("**Now: Evening | Kitchen**", true),
            ("Midnight | Dining car", true),
            ("Now: she runs.", false),
            ("Nobody knows.", false),
            ("\"Tea | or not?\"", false),
        ] {
            let reply = format!("{line}\nHm.");
            for at in 0..=reply.len() {
                let mut reader = StampReader::new("Ilse").loosely(true, None);
                let mut story = reader.push(&reply[..at]);
                story.push_str(&reader.push(&reply[at..]));
                let (rest, found) = reader.finish();
                story.push_str(&rest);
                assert_eq!(story, if stamp { "Hm." } else { &reply }, "{line} at {at}");
                assert_eq!(found.is_some(), stamp, "{line} at {at}");
            }
        }
        // With a colon, only if one half of it holds already.
        let now = Some(Stamp {
            time: "Evening".to_owned().into(),
            place: "The kitchen".to_owned().into(),
        });
        for (line, stamp) in [
            ("[Evening: The kitchen above the anvil]", true),
            ("[08:15: the kitchen]", true),
            ("[Phone: a new message]", false),
            ("[The kitchen: quiet]", false),
            ("[Evening]", false),
        ] {
            let reply = format!("{line}\nHm.");
            for at in 0..=reply.len() {
                let mut reader = StampReader::new("Ilse").loosely(true, now.clone());
                let mut story = reader.push(&reply[..at]);
                story.push_str(&reader.push(&reply[at..]));
                let (rest, found) = reader.finish();
                story.push_str(&rest);
                assert_eq!(story, if stamp { "Hm." } else { &reply }, "{line} at {at}");
                assert_eq!(found.is_some(), stamp, "{line} at {at}");
            }
        }
        // Only if it was asked for.
        assert_eq!(read(&[kitchen, "\nHm."]).0, format!("{kitchen}\nHm."));
    }

    #[test]
    fn a_stamp_at_the_end_is_taken_too() {
        let last = |pieces: &[&str]| {
            let mut reader = LastLine::default();
            let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
            let (rest, stamp) = reader.finish();
            story.push_str(&rest);
            (story, stamp)
        };
        for end in [
            format!("\n\n{LINE}"),
            format!(" {LINE}\n"),
            format!("\n**{LINE}**"),
        ] {
            let reply = format!("*She nods.* [sic]{end}");
            for at in 0..=reply.len() {
                let (story, stamp) = last(&[&reply[..at], &reply[at..]]);
                assert_eq!(story, "*She nods.* [sic]", "{end} at {at}");
                assert!(stamp == bakery());
            }
        }
        for story in [
            "",
            "She nods. \n",
            &format!("She stops.\n{LINE}\nHe goes."),
            &format!("She reads {LINE} and nods."),
            "[Now: she runs.\nThe door slams.",
            "A [bracket], and [Nowhere].",
        ] {
            let single: Vec<&str> = story.split_inclusive(|_: char| true).collect();
            assert_eq!(last(&single).0, story);
            assert!(last(&[story]).1.is_none());
        }
        assert_eq!(last(&["She nods.\n[Now: Day"]).0, "She nods.");
    }

    #[test]
    fn a_stamp_in_the_middle_is_taken_out_if_it_was_asked_for() {
        for (reply, story) in [
            (
                format!("*She stops.*\n\n{LINE}\n*He goes.*"),
                "*She stops.*\n\n*He goes.*",
            ),
            (
                format!("She stops.\n**{LINE}**\n\nHe goes."),
                "She stops.\n\nHe goes.",
            ),
            (
                format!("She stops.\n{LINE}\nHe goes.\n{LINE}"),
                "She stops.\n\nHe goes.",
            ),
        ] {
            for at in 0..=reply.len() {
                let mut reader = LastLine::new(true);
                let mut read = reader.push(&reply[..at]);
                read.push_str(&reader.push(&reply[at..]));
                let (rest, stamp) = reader.finish();
                read.push_str(&rest);
                assert_eq!(read, story, "{reply} at {at}");
                assert!(stamp == bakery());
            }
        }
        let mut reader = LastLine::new(true);
        let inside = format!("She reads {LINE} and nods.");
        let read = reader.push(&inside) + &reader.finish().0;
        assert_eq!(read, inside);
    }
}
