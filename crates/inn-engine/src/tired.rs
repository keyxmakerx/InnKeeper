//! "Not again": cuts words that the player is tired of out of a reply while it streams,
//! where somebody opens with them. "For you? I've got ten." becomes "I've got ten."
//!
//! Nothing else may ever be lost, and never a refusal. When in doubt it stays.

use serde::Serialize;
use ts_rs::TS;

use crate::story::Audience;
use crate::turns::name_words;
use crate::{Roleplay, Speaker, private_debug};

const WORDS: std::ops::RangeInclusive<usize> = 2..=8;
const MOST_PHRASES: usize = 30;
const LONGEST_PHRASE: usize = 120;
/// Letters that are held back at most.
const MOST_HELD: usize = 400;
/// Openings that are offered of one reply, or a very long one would keep the page busy.
const MOST_OFFERED: usize = 20;
/// Entries that are cut one after the other.
const MOST_IN_A_ROW: usize = 3;

/// Whoever says one of these may be refusing something, and every AI that reads on would
/// take it as a yes without them. Everything on "n't" as well, and [`REFUSED_IN_TWO`]. Some words
/// too many, such as in "right away", do no harm: then it stays.
const REFUSALS: [&str; 66] = [
    "no", "not", "never", "stop", "cannot", "nope", "nothing", "none", "neither", "nor", "without",
    "dont", "wont", "cant", "isnt", "arent", "wasnt", "werent", "didnt", "doesnt", "hasnt",
    "havent", "hadnt", "wouldnt", "couldnt", "shouldnt", "mustnt", "neednt", "aint", "shant",
    "mightnt", "darent", "nah", "nobody", "refuse", "off", "away", "leave", "wait", "enough",
    "quit", "alone", "hurt", "hurts", "hurting", "refused", "refusing", "dead", "forget", "quits",
    "stops", "unhand", "nein", "nicht", "nichts", "kein", "keine", "keinen", "nie", "niemals",
    "niemand", "non", "pas", "jamais", "nunca", "nada",
];
const REFUSED_IN_TWO: [[&str; 2]; 13] = [
    ["let", "go"],
    ["me", "go"],
    ["us", "go"],
    ["me", "down"],
    ["me", "out"],
    ["too", "much"],
    ["lass", "mich"],
    ["get", "out"],
    ["get", "back"],
    ["step", "back"],
    ["stand", "back"],
    ["stay", "back"],
    ["spare", "me"],
];
/// What begins with these after a comma cannot stand alone.
const HANGS_ON: [&str; 61] = [
    "is", "isn't", "was", "wasn't", "are", "aren't", "were", "weren't", "am", "does", "doesn't",
    "did", "didn't", "do", "don't", "has", "hasn't", "have", "haven't", "had", "hadn't", "and",
    "or", "but", "nor", "where", "when", "who", "whom", "whose", "how", "because", "if", "that",
    "which", "too", "either", "then", "than", "though", "although", "so", "as", "of", "to", "for",
    "with", "without", "in", "on", "at", "from", "by", "about", "into", "like", "until", "while",
    "unless", "since", "not",
];

const QUOTES: [char; 4] = ['"', '\u{201c}', '\u{201e}', '\u{ab}'];
const SIGNS: [char; 9] = [
    '.', '?', '!', ',', ';', ':', '\u{2014}', '\u{2013}', '\u{2026}',
];

/// Words that a player is tired of, as they stand on their list.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum TiredPhrase {
    /// As they were written, without the sign at the end.
    Ok(String),
    Error(NoPhrase),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum NoPhrase {
    TooShort,
    TooLong,
    /// It holds a no.
    Refusal,
}

private_debug!(TiredPhrase, Tired);

pub fn tired_phrase(typed: &str) -> TiredPhrase {
    match plain(typed) {
        Ok(_) => {
            let shown = typed.split_whitespace().collect::<Vec<_>>().join(" ");
            let shown = shown.trim_matches(|c| !is_in_word(c));
            TiredPhrase::Ok(shown.to_owned())
        }
        Err(why) => TiredPhrase::Error(why),
    }
}

/// Whether two entries say the same. Capitals and signs do not count.
pub fn same_tired(one: &str, other: &str) -> bool {
    words(one) == words(other)
}

/// What a finished reply opens with and a player could be tired of, each once and as it is
/// written: "For you?" Whether speech stands between quotation marks or beside asterisks is
/// told by the reply alone.
pub fn openings(reply: &str) -> Vec<String> {
    let is_bare = !reply.contains(QUOTES) && reply.contains('*');
    let mut tired = Tired::with(Vec::new(), Vec::new(), true, is_bare);
    tired.push(reply);
    let mut all: Vec<String> = Vec::new();
    for one in tired.cut {
        if all.len() == MOST_OFFERED {
            break;
        }
        if !all.iter().any(|other| same_tired(other, &one)) {
            all.push(
                one.trim_end_matches([' ', ',', ';', ':', '\u{2014}', '\u{2013}'])
                    .to_owned(),
            );
        }
    }
    all
}

/// Small words and no signs, if it can be an entry.
fn plain(phrase: &str) -> Result<String, NoPhrase> {
    let words = words(phrase);
    let in_two = |two: &[String]| REFUSED_IN_TWO.iter().any(|pair| two == pair);
    if words.iter().any(|word| is_refusal(word)) || words.windows(2).any(in_two) {
        return Err(NoPhrase::Refusal);
    }
    if words.len() < *WORDS.start() {
        return Err(NoPhrase::TooShort);
    }
    let plain = words.join(" ");
    if words.len() > *WORDS.end() || plain.chars().count() > LONGEST_PHRASE {
        return Err(NoPhrase::TooLong);
    }
    Ok(plain)
}

fn is_refusal(word: &str) -> bool {
    word.ends_with("n't") || REFUSALS.contains(&word)
}

/// People and AIs write "don't" with any of these.
const APOSTROPHES: [char; 9] = [
    '\'', '\u{2019}', '\u{2018}', '\u{201b}', '\u{2bc}', '\u{b4}', '`', '\u{2032}', '\u{ff07}',
];

fn is_in_word(c: char) -> bool {
    c.is_alphanumeric() || APOSTROPHES.contains(&c)
}

fn words(text: &str) -> Vec<String> {
    text.split(|c| !is_in_word(c))
        .map(|word| {
            let plain = word.replace(APOSTROPHES, "'").to_lowercase();
            plain.trim_matches('\'').to_owned()
        })
        .filter(|word| !word.is_empty())
        .collect()
}

/// Reads letter by letter, so it makes no difference where the stream is split.
#[derive(Clone)]
pub(crate) struct Tired {
    phrases: Vec<String>,
    /// Whoever is spoken to goes with the phrase: "For you, Sam?"
    names: Vec<String>,
    /// "Edith:" as in a script. What follows it is said, with quotation marks or without.
    labels: Vec<String>,
    /// To find what could be cut.
    takes_any: bool,
    /// Speech stands bare beside what is done in asterisks.
    is_bare: bool,
    at: At,
    /// The beginning of what somebody says, for as long as it could be a phrase.
    held: String,
    /// What was taken out, as it was written.
    pub cut: Vec<String>,
}

#[derive(Clone, Copy, PartialEq)]
enum At {
    /// The beginning of a line, for as long as it could be a label.
    Line,
    /// Told, or bare speech that is past its beginning.
    Between,
    /// Bare speech begins here. After an action it has to begin with a capital, or a
    /// word in the middle of a sentence was only stressed.
    Bare {
        after_an_action: bool,
    },
    Action,
    /// Between quotation marks.
    Opens(char),
    Goes(char),
}

enum Found {
    Unsure,
    No,
    /// Up to here.
    Cut(usize),
}

impl Tired {
    pub(crate) fn new(scene: &Roleplay, speaker: Speaker, phrases: &[String]) -> Self {
        let is_story = matches!(speaker, Speaker::Character(_) | Speaker::Narrator);
        // The list may come from elsewhere, so nothing in it is believed.
        let phrases = phrases.iter().take(MOST_PHRASES);
        let phrases = phrases.filter_map(|one| plain(one).ok().filter(|_| is_story));
        let cast = scene
            .cast
            .iter()
            .flat_map(|member| [member.name(), &member.card.name]);
        let names = cast
            .chain([scene.persona.name.as_str()])
            .flat_map(|name| name_words(name).chain([name]))
            .map(words)
            .filter(|name| !name.is_empty() && !name.iter().any(|word| is_refusal(word)))
            .map(|name| name.join(" "));
        let mut tired = Self::with(
            phrases.collect(),
            names.collect(),
            false,
            is_bare(scene, speaker),
        );
        let speaking = scene
            .cast
            .iter()
            .find(|member| speaker == Speaker::Character(member.id));
        let labels = speaking.map(|member| {
            let name = member.name();
            std::iter::once(name).chain(name_words(name))
        });
        let labels = labels.into_iter().flatten().map(|name| format!("{name}:"));
        tired.labels = labels.collect();
        tired
    }

    fn with(phrases: Vec<String>, names: Vec<String>, takes_any: bool, is_bare: bool) -> Self {
        Self {
            phrases,
            names,
            takes_any,
            is_bare,
            labels: Vec::new(),
            at: At::Line,
            held: String::new(),
            cut: Vec::new(),
        }
    }

    pub(crate) fn push(&mut self, piece: &str) -> String {
        if self.phrases.is_empty() && !self.takes_any {
            return piece.to_owned();
        }
        let mut story = String::with_capacity(piece.len());
        for c in piece.chars() {
            self.read(c, &mut story);
        }
        story
    }

    /// The reply has ended or was stopped. What was held could have gone on, so it stays.
    pub(crate) fn finish(&mut self) -> String {
        std::mem::take(&mut self.held)
    }

    fn read(&mut self, c: char, story: &mut String) {
        if self.at == At::Line {
            self.held.push(c);
            let held = self.held.as_str();
            let begins = At::Bare {
                after_an_action: false,
            };
            if self.labels.iter().any(|label| label == held) {
                self.at = begins;
                story.push_str(&std::mem::take(&mut self.held));
            } else if !self.labels.iter().any(|label| label.starts_with(held)) {
                self.at = if self.is_bare { begins } else { At::Between };
                for c in std::mem::take(&mut self.held).chars() {
                    self.read(c, story);
                }
            }
            return;
        }
        let closing = match c {
            '"' => Some('"'),
            '\u{201c}' => Some('\u{201d}'),
            '\u{201e}' => Some('\u{201c}'),
            '\u{ab}' => Some('\u{bb}'),
            '\u{bb}' => Some('\u{ab}'),
            _ => None,
        };
        let closes = |end: char| {
            c == '\n'
                || c == end
                || (end != '\u{ab}' && end != '\u{bb}' && "\"\u{201d}".contains(c))
        };
        let told = if c == '\n' { At::Line } else { At::Between };
        match self.at {
            At::Line => {}
            At::Opens(end) if closes(end) => {
                self.settle(true, story);
                self.at = told;
            }
            At::Goes(end) if closes(end) => self.at = told,
            At::Goes(_) => {}
            At::Bare { .. } if c == '*' || c == '\n' || closing.is_some() => {
                self.settle(true, story);
                self.at = match closing {
                    Some(end) => At::Opens(end),
                    None if c == '*' => At::Action,
                    None => At::Line,
                };
            }
            At::Opens(_) | At::Bare { .. } => {
                self.held.push(c);
                self.settle(false, story);
                return;
            }
            At::Action if c == '*' => {
                self.at = At::Bare {
                    after_an_action: true,
                }
            }
            At::Action if c == '\n' => self.at = At::Line,
            At::Action => {}
            At::Between => {
                if let Some(end) = closing {
                    self.at = At::Opens(end);
                } else if self.is_bare && c == '*' {
                    self.at = At::Action;
                } else if c == '\n' {
                    self.at = told;
                }
            }
        }
        story.push(c);
    }

    /// `is_whole`: nothing more comes of what is said here.
    fn settle(&mut self, is_whole: bool, story: &mut String) {
        let until = match self.look(is_whole) {
            Found::Unsure => return,
            Found::No => 0,
            Found::Cut(until) => until,
        };
        let held = std::mem::take(&mut self.held);
        let (gone, rest) = held.split_at(until);
        if gone.is_empty() {
            story.push_str(rest);
        } else {
            self.cut.push(gone.trim().to_owned());
            story.push_str(&gone[..gone.len() - gone.trim_start().len()]);
            let first = rest.find(char::is_alphanumeric).unwrap_or(0);
            let (before, rest) = rest.split_at(first);
            story.push_str(before);
            let mut rest = rest.chars();
            story.extend(rest.next().into_iter().flat_map(char::to_uppercase));
            story.push_str(rest.as_str());
        }
        self.at = match self.at {
            At::Opens(end) => At::Goes(end),
            _ => At::Between,
        };
    }

    fn look(&self, is_whole: bool) -> Found {
        let held = self.held.as_str();
        if held.len() > MOST_HELD {
            return Found::No;
        }
        let is_stressed = |c: char| c.is_lowercase();
        if self.at
            == (At::Bare {
                after_an_action: true,
            })
            && held
                .chars()
                .find(|c| c.is_alphanumeric())
                .is_some_and(is_stressed)
        {
            return Found::No;
        }
        // It is cut until here, and read until `at`.
        let (mut until, mut at) = (0, 0);
        let (mut hangs, mut entries) = (false, 0);
        loop {
            let rest = &held[at..];
            let ends = rest.find(|c: char| !is_in_word(c) && c != ' ' && c != '-');
            let clause = &held[until..at + ends.unwrap_or(rest.len())];
            let said = words(clause).join(" ");
            let known = |fits: &dyn Fn(&str) -> bool| {
                let fits = |all: &[String]| all.iter().any(|one| fits(one));
                (
                    entries < MOST_IN_A_ROW && fits(&self.phrases),
                    until > 0 && fits(&self.names),
                )
            };
            let any = (self.takes_any && until == 0).then(|| plain(clause));
            let (is_phrase, is_name) = known(&|one| one == said);
            let is_phrase = is_phrase || matches!(any, Some(Ok(_)));
            let Some(ends) = ends else {
                // Its sign is still to come.
                let (could, name) = known(&|one| one.starts_with(&said));
                if !is_whole && (could || name || any.is_some()) {
                    return Found::Unsure;
                }
                if is_whole && (said.is_empty() || is_phrase || is_name) {
                    return Found::No;
                }
                break;
            };
            let after = &rest[ends..];
            let more = after.find(|c: char| !SIGNS.contains(&c) && c != ' ');
            let sign = after[..more.unwrap_or(after.len())].trim();
            let is_soft = !sign.contains(['?', '!']) && sign != ".";
            // "Well, well" goes on after its first sign.
            let goes_on = is_soft
                && !said.is_empty()
                && (known(&|one| {
                    let rest = one.strip_prefix(said.as_str());
                    rest.is_some_and(|rest| rest.starts_with(' '))
                })
                .0 || matches!(any, Some(Err(NoPhrase::TooShort))));
            if sign.is_empty() || !(is_phrase || is_name || goes_on) {
                break;
            }
            let Some(more) = more else {
                return if is_whole { Found::No } else { Found::Unsure };
            };
            at += ends + more;
            if is_phrase || is_name {
                entries += usize::from(is_phrase);
                until = at;
                hangs = is_soft;
            }
        }
        if until == 0 {
            return Found::No;
        }
        // Something has to be left that can stand alone.
        let rest = &held[until..];
        let Some(first) = rest.find(char::is_alphanumeric) else {
            return if is_whole { Found::No } else { Found::Unsure };
        };
        if hangs {
            let word = &rest[first..];
            let ends = word.find(|c| !is_in_word(c));
            if ends.is_none() && !is_whole {
                return Found::Unsure;
            }
            let word = words(&word[..ends.unwrap_or(word.len())]);
            if word.iter().any(|word| HANGS_ON.contains(&word.as_str())) {
                return Found::No;
            }
        }
        Found::Cut(until)
    }
}

/// Whether characters say things without quotation marks here, as in `*She nods.* Hello.`
/// The first message that shows it decides.
fn is_bare(scene: &Roleplay, speaker: Speaker) -> bool {
    let voice = match speaker {
        Speaker::Character(id) => Audience::Character(id),
        _ => Audience::Narrator,
    };
    let heard = scene.messages_for(voice).map(|(_, line)| line);
    heard
        .filter(|line| line.aside().is_none())
        .find_map(|line| {
            let is_quoted = line.text.contains(QUOTES);
            let is_starred = matches!(line.from, Speaker::Character(_)) && line.text.contains('*');
            (is_quoted || is_starred).then_some(!is_quoted)
        })
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ReplyReader;
    use crate::testing::{line, scene};

    const TOBIN: Speaker = Speaker::Character(uuid::Uuid::from_u128(1));

    /// What is left of a reply and what was cut, the same wherever the stream is split.
    fn read(scene: &Roleplay, tired: &[&str], reply: &str) -> (String, Vec<String>) {
        let tired: Vec<String> = tired.iter().map(|one| (*one).to_owned()).collect();
        let read = |pieces: &[&str]| {
            let mut reader = ReplyReader::new(scene, TOBIN, &tired);
            let mut story: String = pieces.iter().map(|piece| reader.push(piece)).collect();
            let end = reader.finish();
            story.push_str(&end.rest);
            (story, end.cut)
        };
        let whole = read(&[reply]);
        for (at, _) in reply.char_indices() {
            assert_eq!(
                read(&[&reply[..at], &reply[at..]]),
                whole,
                "{reply} at {at}"
            );
        }
        let letters: Vec<&str> = reply.split_inclusive(|_: char| true).collect();
        assert_eq!(read(&letters), whole, "{reply}");
        whole
    }

    const LIST: [&str; 4] = [
        "For you",
        "Now there's a question",
        "What's it to you?",
        "well now",
    ];

    #[test]
    fn what_somebody_opens_with_goes() {
        let scene = scene(&["Tobin Marsh"]);
        for (reply, left, cut) in [
            (
                "\"For you? I've got ten.\"",
                "\"I've got ten.\"",
                "For you?",
            ),
            (
                "He nods. \"For you, Sam? Sure.\"",
                "He nods. \"Sure.\"",
                "For you, Sam?",
            ),
            ("\"FOR YOU... yeah, sit.\"", "\"Yeah, sit.\"", "FOR YOU..."),
            (
                "\"For you \u{2014} ten minutes.\"",
                "\"Ten minutes.\"",
                "For you \u{2014}",
            ),
            (
                "\u{201c}For you? Sa\u{201d}",
                "\u{201c}Sa\u{201d}",
                "For you?",
            ),
            (
                "\u{201e}For you? Gern.\u{201c} Er geht.",
                "\u{201e}Gern.\u{201c} Er geht.",
                "For you?",
            ),
            (
                "\"Now there\u{2019}s a question. Ask Ada.\"",
                "\"Ask Ada.\"",
                "Now there\u{2019}s a question.",
            ),
            (
                "\"Hm.\" He looks up. \"For you? Ten.\"",
                "\"Hm.\" He looks up. \"Ten.\"",
                "For you?",
            ),
            ("\"For you? And why?\"", "\"And why?\"", "For you?"),
            ("\"For you? No.\"", "\"No.\"", "For you?"),
        ] {
            assert_eq!(read(&scene, &LIST, reply), (left.into(), vec![cut.into()]));
        }
        for reply in ["\"Well, well, Sam. Sit.\"", "\"Well well. Sit.\""] {
            assert_eq!(read(&scene, &["Well, well"], reply).0, "\"Sit.\"");
        }
        let half = "\"Well, sit. Well.\"";
        assert_eq!(read(&scene, &["Well, well"], half).0, half);
        assert_eq!(openings("\"Well, well. Sit.\""), ["Well, well."]);
        let (left, cut) = read(
            &scene,
            &LIST,
            "\"Well now. For you? Ten.\" \"For you, ten!\"",
        );
        assert_eq!(left, "\"Ten.\" \"Ten!\"");
        assert_eq!(cut, ["Well now. For you?", "For you,"]);
    }

    #[test]
    fn everything_else_stays() {
        let scene = scene(&["Tobin Marsh"]);
        for reply in [
            "\"This came for you on Saturday.\"",
            "\"For you I've got a minute.\"",
            "\"For your sister? Sure.\"",
            // Nothing would be left.
            "\"For you?\" He laughs. \"Sit.\"",
            "\"For you,\" he says, \"ten minutes.\"",
            "\"For you, Sam?\"",
            "\"For you? ...\"",
            // The rest cannot stand alone.
            "\"For you, is it?\"",
            "\"For you... and for Ada.\"",
            "\"For you, Sam, if you ask.\"",
            // Nobody says it.
            "For you? He wonders.",
            "*For you? I've got ten.*",
            "\"For you?\n\nI've got ten.\"",
            // Stopped in the middle.
            "\"For you",
            "\"For you? ",
            "\"For you, i",
        ] {
            assert_eq!(read(&scene, &LIST, reply), (reply.into(), vec![]));
        }
    }

    #[test]
    fn a_refusal_is_never_cut_whatever_the_list_holds() {
        let scene = scene(&["Tobin Marsh"]);
        let list = [
            "Don't stop",
            "Don\u{2019}t stop",
            "dont you",
            "No, wait",
            "Not across",
            "I said no",
            "I cannot",
            "Let go of me",
            "Back off",
        ];
        for reply in [
            "\"Don't stop. Listen.\"",
            "\"Don\u{2019}t stop. Listen.\"",
            "\"Dont you? Listen.\"",
            "\"No, wait. Listen.\"",
            "\"Not across \u{2014} hand it over the rail.\"",
            "\"I said no. Leave.\"",
            "\"Let go of me. Sit down.\"",
            "\"Back off. Sit down.\"",
            "\"I cannot. Leave.\"",
        ] {
            assert_eq!(read(&scene, &list, reply), (reply.into(), vec![]));
            assert!(openings(reply).is_empty(), "{reply}");
        }
    }

    #[test]
    fn stories_without_quotation_marks_have_openings_too() {
        let mut scene = scene(&["Tobin Marsh"]);
        let reply = "*He nods.* For you? I've got ten. *He sits.*\nWell now, sit.";
        assert_eq!(read(&scene, &LIST, reply).0, reply);
        scene.branch = vec![line(TOBIN, "*He waves.* Come in!")];
        let (left, cut) = read(&scene, &LIST, reply);
        assert_eq!(left, "*He nods.* I've got ten. *He sits.*\nSit.");
        assert_eq!(cut, ["For you?", "Well now,"]);
        assert_eq!(openings(reply), ["For you?", "Well now"]);
        // A stressed word, and nothing left.
        for reply in [
            "It's *really* for you? Nice.",
            "*He nods.* For you?",
            "For you? *He nods.*",
        ] {
            assert_eq!(read(&scene, &LIST, reply), (reply.into(), vec![]));
        }
        assert_eq!(read(&scene, &LIST, "\"For you? Ten.\"").0, "\"Ten.\"");
    }

    #[test]
    fn a_name_in_front_as_in_a_script_changes_nothing() {
        let scene = scene(&["Tobin Marsh"]);
        for (reply, left) in [
            (
                "Tobin: \"For you? I've got ten.\"",
                "Tobin: \"I've got ten.\"",
            ),
            // Those who write like this leave the quotation marks out.
            (
                "Tobin Marsh: For you, Sam? Two. Sit.\n\nTobin: Well now, sit.",
                "Tobin Marsh: Two. Sit.\n\nTobin: Sit.",
            ),
            ("Tobin: *He nods.* For you? Ten.", "Tobin: *He nods.* Ten."),
        ] {
            assert_eq!(read(&scene, &LIST, reply).0, left);
        }
        for reply in [
            "Tobin: For you?",
            "Tobin nods. For you? He wonders.",
            "Tob",
            "Ada: For you? Ten.",
        ] {
            assert_eq!(read(&scene, &LIST, reply), (reply.into(), vec![]));
        }
    }

    #[test]
    fn without_a_list_a_reply_is_the_same_letter_for_letter() {
        let scene = scene(&["Tobin Marsh"]);
        let mut reader = ReplyReader::new(&scene, TOBIN, &[]);
        for piece in ["\"", "For", " you?", " Ten."] {
            assert_eq!(reader.push(piece), piece);
        }
        // With one, it is shown as soon as it is clear.
        let mut reader = ReplyReader::new(&scene, TOBIN, &["for you".into()]);
        assert_eq!(reader.push("He nods. \"Fo"), "He nods. \"");
        assert_eq!(reader.push("ol"), "Fool");
        // The user's own words and what is said beside the story are not touched.
        for speaker in [Speaker::User, Speaker::Outside] {
            let mut reader = ReplyReader::new(&scene, speaker, &["for you".into()]);
            let reply = "\"For you? Ten.\"";
            assert_eq!(reader.push(reply) + &reader.finish().rest, reply);
        }
    }

    #[test]
    fn thoughts_that_are_taken_back_take_back_what_was_cut() {
        let mut scene = scene(&["Tobin Marsh"]);
        scene.think = true;
        let mut reader = ReplyReader::new(&scene, TOBIN, &["for you".into()]);
        reader.push("He could say \"For you? Ten.\" Hm.");
        let story = reader.push("</think>\"For you? Sit.\"");
        let end = reader.finish();
        assert_eq!(story + &end.rest, "\"Sit.\"");
        assert_eq!(end.cut, ["For you?"]);
    }

    #[test]
    fn what_is_offered_can_be_kept_and_is_cut() {
        let scene = scene(&["Tobin Marsh"]);
        let reply =
            "\"For you, Sam? Ten.\" He sits. \"For you! Five.\" \"Hm. Sit.\" \"Look here, sit.\"";
        let offered = openings(reply);
        assert_eq!(offered, ["For you", "Look here"]);
        for one in &offered {
            let TiredPhrase::Ok(phrase) = tired_phrase(one) else {
                panic!("{one}")
            };
            assert!(!read(&scene, &[&phrase], reply).1.is_empty());
        }
    }

    #[test]
    fn a_long_reply_offers_only_its_first_openings() {
        let reply: String = (0..3000).map(|n| format!("\"Look {n}, ten.\" ")).collect();
        let offered = openings(&reply);
        assert_eq!(offered.len(), MOST_OFFERED);
        assert_eq!(offered[0], "Look 0");
    }

    #[test]
    fn a_phrase_that_is_typed_in_has_a_few_words_and_no_no() {
        let error = |typed: &str| match tired_phrase(typed) {
            TiredPhrase::Error(error) => error,
            TiredPhrase::Ok(phrase) => panic!("{phrase}"),
        };
        let is = |typed: &str, phrase: &str| tired_phrase(typed) == TiredPhrase::Ok(phrase.into());
        assert!(is("Well,  well,", "Well, well"));
        assert!(same_tired("Well, well", "well WELL!") && !same_tired("For you", "For your"));
        assert!(is(" \u{201c}For  YOU?\u{201d} ", "For YOU"));
        assert!(is("What\u{2019}s it to you", "What\u{2019}s it to you"));
        assert_eq!(error(""), NoPhrase::TooShort);
        assert_eq!(error("Sure?"), NoPhrase::TooShort);
        assert_eq!(
            error("one two three four five six seven eight nine"),
            NoPhrase::TooLong
        );
        assert_eq!(error(&format!("so {}", "o".repeat(200))), NoPhrase::TooLong);
        for typed in [
            "No",
            "Never mind that",
            "You don\u{2019}t say",
            "dont you",
            "Let go of me",
            "Get off me",
            "Hands off",
            "Leave me alone",
            "Nobody touches me",
            "I refuse",
            "Get out of here",
            "Over my dead body",
            "Ich will nicht",
            "Wait a second",
            "Let me go",
            "Put me down",
            "Let me out",
            "You're hurting me",
            "That's too much",
            "Lass mich los",
            "You don`t say",
            "You don\u{2bc}t say",
            "You don\u{b4}t say",
            "STOP it",
        ] {
            assert_eq!(error(typed), NoPhrase::Refusal, "{typed}");
        }
    }
}
