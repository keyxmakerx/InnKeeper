//! Which day of the story it is, and when on that day, read from the stamps of its
//! messages. A model writes them in its own words, so this reads only what is plain
//! (English words and clock times) and otherwise leaves everything as it was.

use inn_protocol::{DayPart, Stamp, TimeOfDay};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

const HOUR: u32 = 60;
const DAY: u32 = 24 * HOUR;
/// A night belongs to the day before it, up to here.
const DAWN: u32 = 5 * HOUR;
const NIGHT: u32 = 22 * HOUR;
/// Told a little out of order, it is still the same day. A longer way back is a new one.
const NEXT_DAY: u32 = 5 * HOUR;

/// When the story is, for the user's screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub struct StoryTime {
    /// The one on which the story began is 1, unless a stamp counts otherwise.
    pub day: u32,
    pub part: Option<DayPart>,
}

/// When the story is after a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Clock {
    day: u32,
    /// Minutes since the midnight before that day. What is told as the night of a day
    /// goes on after 24 hours. None if nobody has said.
    minute: Option<u32>,
    /// It was told as on a clock, not as "evening".
    is_exact: bool,
    /// A day whose name was told, and which one it was, from Monday as 0.
    weekday: Option<(u32, u32)>,
    /// How many days the last stamp went on, as in "Two days later". A model repeats
    /// that line in the next replies, and it does not mean two more.
    went_on: u32,
    /// Told of an earlier time.
    looks_back: bool,
}

impl Clock {
    pub fn time(&self) -> StoryTime {
        let part = self.minute.map(|minute| match minute {
            DAWN.. => [
                DayPart::Night,
                DayPart::Evening,
                DayPart::Afternoon,
                DayPart::Noon,
                DayPart::Morning,
            ]
            .into_iter()
            .find(|part| begins(*part) <= minute)
            .unwrap_or(DayPart::EarlyMorning),
            _ => DayPart::Night,
        });
        StoryTime {
            day: self.day,
            part,
        }
    }

    pub(super) fn looks_back(&self) -> bool {
        self.looks_back
    }

    pub(super) fn day(&self) -> u32 {
        self.day
    }

    /// The earliest that it can be. "Morning" may be long before nine.
    fn surely(&self) -> Option<u32> {
        let minute = self.minute?;
        Some(match self.time().part {
            _ if self.is_exact => minute,
            _ if minute >= DAY => DAY,
            Some(part) if minute >= DAWN => begins(part),
            _ => 0,
        })
    }

    /// Whether the story has come to this time of this day, or is past it.
    pub(super) fn has_come_to(&self, day: u32, time: Option<TimeOfDay>) -> bool {
        // One o'clock at night is the end of one day and the beginning of the next.
        let is_past = |of_day| {
            let now = self.surely().map(|now| from_the_first(self.day, now));
            now.is_some_and(|now| now >= from_the_first(day, of_day))
        };
        match time {
            _ if self.looks_back => false,
            None => self.day >= day,
            Some(time) => self.day > day || is_past(minute_of(time)),
        }
    }

    /// The day on which it is this time now, or for a time on the clock, already past
    /// it. None if it is another time.
    pub(super) fn day_at(&self, time: TimeOfDay) -> Option<u32> {
        // The hours after midnight are still the night of the day before.
        let minute = self.surely()?;
        let is_early = minute < DAWN;
        let is_now = !self.looks_back
            && match time {
                TimeOfDay::Part(part) => self.time().part == Some(part),
                TimeOfDay::Clock { .. } => {
                    let of_night = |minute| if minute < DAWN { minute + DAY } else { minute };
                    of_night(minute) >= of_night(minute_of(time))
                }
            };
        is_now.then(|| self.day.saturating_sub(u32::from(is_early)))
    }
}

/// In minutes, to put times of several days in order.
pub(super) fn from_the_first(day: u32, minute: u32) -> u64 {
    u64::from(day) * u64::from(DAY) + u64::from(minute)
}

pub(super) fn minute_of(time: TimeOfDay) -> u32 {
    match time {
        TimeOfDay::Part(part) => begins(part),
        TimeOfDay::Clock { hour, minute } => u32::from(hour) * HOUR + u32::from(minute),
    }
}

fn begins(part: DayPart) -> u32 {
    match part {
        DayPart::EarlyMorning => DAWN,
        DayPart::Morning => 7 * HOUR,
        DayPart::Noon => 12 * HOUR,
        DayPart::Afternoon => 13 * HOUR,
        DayPart::Evening => 18 * HOUR,
        DayPart::Night => NIGHT,
    }
}

/// When the story is after each message. Give the stamp of each, oldest first, or None
/// for one that has none. None as long as nothing could be read.
pub fn clocks<'a>(stamps: impl IntoIterator<Item = Option<&'a Stamp>>) -> Vec<Option<Clock>> {
    let mut now: Option<Clock> = None;
    let mut last = "";
    let stamps = stamps.into_iter().map(|stamp| {
        let text = stamp.map_or("", |stamp| stamp.time.expose().trim());
        if !text.is_empty() && text != last {
            now = after(now, text).or(now);
            last = text;
        }
        now
    });
    stamps.collect()
}

fn after(before: Option<Clock>, text: &str) -> Option<Clock> {
    let words = words(text);
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let start = before.unwrap_or(Clock {
        day: 1,
        minute: None,
        is_exact: false,
        weekday: None,
        went_on: 0,
        looks_back: false,
    });
    if looks_back(&words) {
        return before.map(|before| Clock {
            looks_back: true,
            ..before
        });
    }
    let (named, rest) = day_named(&words);
    let told = time_of_day(rest.as_deref().unwrap_or(&words));
    let is_night = words.contains(&"night");

    // "First night in the city" on the fourth day counts something else.
    let named = named.filter(|named| named.is_sure || named.day >= start.day);
    let went_on = days_later(&words);
    let mut day = match named {
        Some(named) => named.day,
        None if went_on != start.went_on => start.day.saturating_add(went_on),
        None => start.day,
    };
    let weekday = words.iter().find_map(|word| weekday(word));
    if named.is_none() && weekday.is_none() && told.is_none() && went_on == 0 {
        return before.map(|before| Clock {
            looks_back: false,
            ..before
        });
    }
    if let (None, Some(new), Some((old, on))) = (&named, weekday, start.weekday) {
        let since = day.saturating_sub(on);
        day = day.saturating_add((new + 7 - (old + since % 7) % 7) % 7);
    }

    let was = start.minute.filter(|_| day == start.day);
    let says_which = named.is_some() || weekday.is_some();
    let is_exact = told.map_or(start.is_exact, |(_, is_exact)| is_exact);
    let minute = told.map(|(minute, _)| {
        // An hour after midnight: the night of this day, or before its morning.
        let is_late = match was {
            Some(was) => was >= DAWN,
            None if before.is_some() && day != start.day => !says_which && is_night,
            None => is_night || !says_which,
        };
        if minute < DAWN && is_late {
            minute + DAY
        } else {
            minute
        }
    });
    if let (Some(minute), Some(was), false) = (minute, was, says_which)
        && minute + NEXT_DAY <= was
        // "Evening" after midnight is a slip more often than the next evening.
        && minute < 18 * HOUR
    {
        day = day.saturating_add(1);
    }
    Some(Clock {
        day,
        minute: minute.or(was),
        is_exact,
        weekday: weekday.map(|which| (which, day)).or(start.weekday),
        went_on,
        looks_back: false,
    })
}

/// Small letters, without what stands between them. "9pm" is two words, "06:40" is one.
fn words(text: &str) -> Vec<String> {
    let text = text.to_lowercase().replace('\u{2019}', "'");
    let text = text.replace("p.m", "pm").replace("a.m", "am");
    let parts = text.split(|one: char| !one.is_alphanumeric() && one != ':' && one != '\'');
    let mut words = Vec::new();
    for part in parts.map(|part| part.trim_matches([':', '\''])) {
        let half = part.strip_suffix("am").or_else(|| part.strip_suffix("pm"));
        match half {
            Some(number) if number.starts_with(|one: char| one.is_ascii_digit()) => {
                words.push(number.to_owned());
                words.push(part[number.len()..].to_owned());
            }
            _ if part.is_empty() => {}
            _ => words.push(part.to_owned()),
        }
    }
    words
}

fn looks_back(words: &[&str]) -> bool {
    const BACK: [&str; 5] = ["ago", "earlier", "flashback", "memory", "yesterday"];
    let before = words
        .windows(2)
        .any(|two| two[1] == "before" && (length_of(two[0]).is_some() || is_part(two[0])));
    before || words.iter().any(|word| BACK.contains(word))
}

#[derive(Clone, Copy)]
struct Named {
    day: u32,
    /// "Day 3", and not "the third evening".
    is_sure: bool,
}

/// The number of the day, and the words without it, so that nobody takes the 3 in "Day 3
/// in the evening" for an hour.
fn day_named<'a>(words: &[&'a str]) -> (Option<Named>, Option<Vec<&'a str>>) {
    for (at, two) in words.windows(2).enumerate() {
        let after = words.get(at + 2).copied();
        let found = if matches!(two[0], "day" | "night") {
            // "Night, 10 o'clock" and "night 2".
            let is_hour = matches!(after, Some("o'clock" | "am" | "pm"));
            let day = number(two[1]).filter(|_| !is_hour);
            day.filter(|_| two[0] == "day" || after.is_none())
                .map(|day| Named { day, is_sure: true })
        } else if is_part(two[1]) || two[1] == "day" {
            // "Second night of the feast" says nothing about the story.
            let day = ordinal(two[0]).filter(|_| after != Some("of"));
            day.map(|day| Named {
                day,
                is_sure: false,
            })
        } else {
            None
        };
        if found.is_some() {
            let mut rest = words.to_vec();
            // "Third evening" says when, too.
            let gone = if two[0] == "day" || two[0] == "night" {
                at + 1
            } else {
                at
            };
            rest.remove(gone);
            return (found, Some(rest));
        }
    }
    (None, None)
}

/// How many days it goes on, such as 1 for "the next morning". The fewest that the words
/// can mean, and 0 if they say nothing about it.
fn days_later(words: &[&str]) -> u32 {
    if words.contains(&"tomorrow") {
        return 1;
    }
    for (at, two) in words.windows(2).enumerate() {
        let is_time = is_part(two[1]) || two[1] == "day";
        match two {
            ["next" | "following", _] if is_time => return 1,
            ["next" | "following", length] => {
                if let Some(days) = length_of(length) {
                    return days;
                }
            }
            ["morning" | "day", "after"] if words.get(at + 2).is_none() => return 1,
            [length, "later" | "after"] => {
                let Some(days) = length_of(length) else {
                    continue;
                };
                let mut before = words[..at].iter().rev().filter(|word| **word != "of");
                let many = match before.next() {
                    Some(&("few" | "several" | "some")) => 3,
                    Some(&"couple") => 2,
                    Some(&("a" | "an")) => 1,
                    Some(word) => number(word).unwrap_or(1),
                    None => 1,
                };
                let least = if length.ends_with('s') { 2 } else { 1 };
                return days.saturating_mul(many.max(least));
            }
            _ => {}
        }
    }
    0
}

/// In days.
fn length_of(word: &str) -> Option<u32> {
    Some(match word {
        "day" | "days" | "night" | "nights" => 1,
        "week" | "weeks" => 7,
        "month" | "months" => 30,
        "year" | "years" => 365,
        _ => return None,
    })
}

fn weekday(word: &str) -> Option<u32> {
    const DAYS: [&str; 7] = [
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
    ];
    (0..)
        .zip(DAYS)
        .find(|(_, day)| *day == word)
        .map(|(at, _)| at)
}

/// And where it stands.
fn first_part(words: &[&str]) -> Option<(usize, u32)> {
    let mut words = words.iter().enumerate();
    words.find_map(|(at, word)| Some((at, part_named(word)?)))
}

fn is_part(word: &str) -> bool {
    word == "night" || part_named(word).is_some()
}

/// A word that says the time of day by itself.
fn part_named(word: &str) -> Option<u32> {
    Some(match word {
        "dawn" | "sunrise" | "daybreak" => DAWN + 30,
        "morning" | "midmorning" | "breakfast" | "forenoon" => 9 * HOUR,
        "noon" | "midday" | "noontime" => 12 * HOUR,
        "afternoon" => 15 * HOUR,
        "evening" | "sunset" | "dusk" | "twilight" | "sundown" | "nightfall" => 18 * HOUR,
        "night" | "tonight" => NIGHT,
        _ => return None,
    })
}

/// In minutes. What comes after midnight is less than [`DAWN`], also if it is told as
/// part of the night before. And whether it was told as on a clock.
fn time_of_day(words: &[&str]) -> Option<(u32, bool)> {
    let part = first_part(words).map(|(_, part)| part);
    if let Some(minute) = clock_time(words, part) {
        return Some((minute, true));
    }
    in_words(words).map(|minute| (minute, false))
}

fn in_words(words: &[&str]) -> Option<u32> {
    if let Some(at) = words.iter().position(|word| *word == "midnight") {
        return Some(match at.checked_sub(1).map(|at| words[at]) {
            Some("before" | "to" | "toward" | "towards" | "nearly" | "almost") => 23 * HOUR,
            _ => 30,
        });
    }
    if words.windows(2).any(|two| two == ["small", "hours"]) {
        return Some(2 * HOUR);
    }
    let Some((at, minute)) = first_part(words) else {
        let is_dark = words.windows(2).any(|two| two == ["after", "dark"]);
        return is_dark.then_some(20 * HOUR);
    };
    let before = at.checked_sub(1).map(|at| words[at]);
    Some(match (before, minute) {
        (Some("early"), minute) if minute == 9 * HOUR => DAWN + HOUR,
        (Some("before"), minute) if minute < 7 * HOUR => 4 * HOUR,
        (Some("late"), minute) if minute < NIGHT => minute + 2 * HOUR,
        _ => minute,
    })
}

/// "06:40", "9 pm" or "nine in the morning". `part` is the time of day that goes with it.
fn clock_time(words: &[&str], part: Option<u32>) -> Option<u32> {
    for (at, word) in words.iter().enumerate() {
        // "Nine fifteen" has the hour first.
        let past = words.get(at + 1).and_then(|word| minutes_named(word));
        let after = at + 1 + usize::from(past.is_some());
        let next = words.get(after).copied();
        let (hour, minute) = match word.split_once(':') {
            Some((hour, rest)) => {
                let minutes = rest.split(':').next()?;
                match (hour.parse::<u32>(), minutes.parse::<u32>()) {
                    (Ok(hour), Ok(minute)) if hour < 24 && minute < 60 => (hour, minute),
                    _ => continue,
                }
            }
            None => {
                let is_hour = match next {
                    Some("o'clock" | "am" | "pm") => true,
                    Some("in" | "at") => {
                        words[after + 1..].iter().take(2).any(|word| is_part(word))
                    }
                    _ => false,
                };
                // Which half of the day it is in, nobody could say.
                let says_half = part.is_some() || matches!(next, Some("am" | "pm"));
                match number(word) {
                    Some(hour) if is_hour && says_half && (1..=12).contains(&hour) => {
                        (hour, past.unwrap_or(0))
                    }
                    _ => continue,
                }
            }
        };
        let hour = match (next, part) {
            (Some("am"), _) => hour % 12,
            (Some("pm"), _) if hour <= 12 => hour % 12 + 12,
            (_, Some(part)) if (6..=12).contains(&hour) && part >= NIGHT => (hour + 12) % 24,
            (_, Some(part)) if hour < 12 && (13 * HOUR..NIGHT).contains(&part) => hour + 12,
            _ => hour,
        };
        return Some(hour * HOUR + minute);
    }
    None
}

fn minutes_named(word: &str) -> Option<u32> {
    Some(match word {
        "five" => 5,
        "ten" => 10,
        "fifteen" => 15,
        "twenty" => 20,
        "thirty" => 30,
        "forty" => 40,
        "fifty" => 50,
        _ => return None,
    })
}

const NUMBERS: [(&str, &str); 12] = [
    ("one", "first"),
    ("two", "second"),
    ("three", "third"),
    ("four", "fourth"),
    ("five", "fifth"),
    ("six", "sixth"),
    ("seven", "seventh"),
    ("eight", "eighth"),
    ("nine", "ninth"),
    ("ten", "tenth"),
    ("eleven", "eleventh"),
    ("twelve", "twelfth"),
];

fn number(word: &str) -> Option<u32> {
    let named = (1..).zip(NUMBERS).find(|(_, (name, _))| *name == word);
    named.map_or_else(|| word.parse().ok(), |(number, _)| Some(number))
}

fn ordinal(word: &str) -> Option<u32> {
    let named = (1..).zip(NUMBERS).find(|(_, (_, name))| *name == word);
    let digits = || {
        let ends = ["st", "nd", "rd", "th"];
        ends.iter()
            .find_map(|end| word.strip_suffix(end)?.parse().ok())
    };
    named.map(|(number, _)| number).or_else(digits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use DayPart::{Afternoon, EarlyMorning, Evening, Morning, Night, Noon};

    fn stamp(time: &str) -> Stamp {
        Stamp {
            time: time.to_owned().into(),
            place: String::new().into(),
        }
    }

    /// The day and the time of day after each of these.
    fn read(times: &[&str]) -> Vec<(u32, Option<DayPart>)> {
        let stamps: Vec<Stamp> = times.iter().map(|time| stamp(time)).collect();
        let clocks = clocks(stamps.iter().map(Some));
        let times = clocks.iter().map(|clock| clock.unwrap().time());
        times.map(|time| (time.day, time.part)).collect()
    }

    #[track_caller]
    fn reads(times: &[(&str, u32, DayPart)]) {
        let texts: Vec<&str> = times.iter().map(|one| one.0).collect();
        let wanted: Vec<_> = times.iter().map(|one| (one.1, Some(one.2))).collect();
        assert_eq!(read(&texts), wanted, "{texts:?}");
    }

    #[test]
    fn reads_the_ways_in_which_a_time_is_written() {
        for (text, day, part) in [
            ("Day 3, evening", 3, Evening),
            ("Day 3 in the evening", 3, Evening),
            ("Day three, late afternoon", 3, Afternoon),
            ("First evening, after dark", 1, Evening),
            ("First night, past midnight", 1, Night),
            ("Second night, three in the morning", 2, Night),
            ("First night, ten o'clock", 1, Night),
            ("Second night, very late", 2, Night),
            ("Night shift, 01:10", 1, Night),
            ("Day 22, 06:40", 22, EarlyMorning),
            ("Day 1, nine in the morning", 1, Morning),
            ("Sunday, ten in the morning", 1, Morning),
            ("Shortly before midnight", 1, Night),
            ("Dusk", 1, Evening),
            ("Midday", 1, Noon),
            ("Day 2, 9pm", 2, Evening),
            ("Day 2, 11:30 p.m.", 2, Night),
            ("Day 2, 12 pm", 2, Noon),
            ("3rd day, two in the afternoon", 3, Afternoon),
            ("Early morning", 1, EarlyMorning),
            ("Night 2", 2, Night),
            // As small models have written it.
            ("Nine AM", 1, Morning),
            ("7:05 am", 1, Morning),
            ("ten-thirty am", 1, Morning),
            ("Tuesday, seven in the morning", 1, Morning),
            ("Day 1, eleven-fifteen in the evening", 1, Night),
            ("mid-morning rain", 1, Morning),
            ("dark evening", 1, Evening),
        ] {
            reads(&[(text, day, part)]);
        }
        for text in [
            "Stardate 4123.7",
            "Half past one, after a tunnel",
            "Abends",
            "Dark",
            "Music room",
            "time",
        ] {
            let stamp = stamp(text);
            assert_eq!(clocks([Some(&stamp)]), [None], "{text}");
        }
    }

    #[test]
    fn counts_the_days_that_nobody_numbers() {
        reads(&[
            ("Evening", 1, Evening),
            ("Late evening", 1, Evening),
            ("Night", 1, Night),
            ("After midnight", 1, Night),
            ("03:00", 1, Night),
            ("Dawn", 2, EarlyMorning),
            ("Morning", 2, Morning),
            ("The next morning", 3, Morning),
            // Repeated in the next reply.
            ("The next morning, still raining", 3, Morning),
            ("Noon", 3, Noon),
            ("Three days later, evening", 6, Evening),
            ("Three days later, night", 6, Night),
            ("A week later, morning", 13, Morning),
            ("Weeks later, noon", 27, Noon),
        ]);
    }

    #[test]
    fn a_little_out_of_order_is_the_same_day() {
        reads(&[
            ("Evening", 1, Evening),
            ("Late afternoon", 1, Afternoon),
            ("Evening", 1, Evening),
        ]);
    }

    #[test]
    fn goes_by_the_names_of_the_days() {
        reads(&[
            ("Sunday evening", 1, Evening),
            ("Monday, 01:00", 2, Night),
            ("Monday morning", 2, Morning),
            ("Evening", 2, Evening),
            ("Morning", 3, Morning),
            ("Tuesday, noon", 3, Noon),
            ("Friday, noon", 6, Noon),
        ]);
    }

    #[test]
    fn a_number_goes_before_everything_else() {
        reads(&[
            ("Day 1, night", 1, Night),
            ("Day 2, 01:00", 2, Night),
            ("Day 2, morning", 2, Morning),
            ("Day 5, morning", 5, Morning),
            // It counts something else.
            ("First evening in the city", 5, Evening),
            ("Second night of the feast", 5, Night),
            // The user has corrected it.
            ("Day 4, noon", 4, Noon),
        ]);
    }

    #[test]
    fn a_look_back_changes_nothing_and_begins_nothing() {
        let stamps = ["Day 2, evening", "Ten years ago, morning", "Evening"];
        let stamps = stamps.map(stamp);
        let clocks = clocks(stamps.iter().map(Some));
        let come = clocks.iter().map(|one| one.unwrap().has_come_to(2, None));
        assert_eq!(come.collect::<Vec<_>>(), [true, false, true]);
        assert_eq!(clocks[2].unwrap().time().day, 2);
    }

    #[test]
    fn a_time_on_the_clock_is_reached_only_when_that_is_sure() {
        let nine = TimeOfDay::Clock { hour: 9, minute: 0 };
        let one = TimeOfDay::Clock { hour: 1, minute: 0 };
        for (text, time, has_come) in [
            ("Day 2, morning", nine, false),
            ("Day 2, 08:59", nine, false),
            ("Day 2, nine in the morning", nine, true),
            ("Day 2, noon", nine, true),
            ("Day 2", nine, false),
            ("Day 3, dawn", nine, true),
            // The night between the first day and the second.
            ("Day 1, night", one, false),
            ("Night, 01:10", one, true),
        ] {
            let stamp = stamp(text);
            let clock = clocks([Some(&stamp)])[0].unwrap();
            assert_eq!(clock.has_come_to(2, Some(time)), has_come, "{text}");
        }
    }

    #[test]
    fn odd_numbers_break_nothing() {
        for text in [
            "Day 4294967295, evening",
            "Day 99999999999999, 99:99",
            "4294967295 years later",
            ":",
            "am pm",
            "1:",
            "\u{130}am 5\u{e9}pm",
        ] {
            read(&["Day 4294967295", text, "The next day", "Monday", "Friday"]);
        }
    }
}
