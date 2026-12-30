//! Decides which lorebook entries belong in the next prompt.

use std::collections::HashSet;
use std::rc::Rc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::decorators;
use crate::random::Random;
use crate::text::{estimate_tokens, find_word};
use crate::work::{Pattern, Work};
use crate::{Entry, Lorebook, Macros, NoteRole, lenient, private_debug};

mod pieces;

pub use pieces::{LorePiece, PlacedText, Spot};
pub(crate) use pieces::{PieceScan, activate_pieces, calls, calls_in, come_in};

const DEFAULT_SCAN_DEPTH: usize = 4;
/// Rounds in which one entry's text can bring in another.
const MAX_ROUNDS: usize = 5;

/// A lorebook, with names for the placeholders in its text.
pub struct LoreSource<'a> {
    pub book: &'a Lorebook,
    pub macros: Macros,
}

pub struct LoreScan<'a> {
    pub sources: &'a [LoreSource<'a>],
    /// What each message contributes to the search, oldest first.
    pub lines: &'a [String],
    /// How many messages the AI side has written.
    pub replies: usize,
    /// Which greeting opened the chat, if known. 0 is the main one.
    pub greeting: Option<usize>,
    /// Tokens all entries together may use.
    pub budget: usize,
    pub seed: u32,
}

#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct ActiveEntry {
    pub text: String,
    pub place: Place,
    /// Belongs beside the character's card at the start of the prompt, because
    /// it is always there or because its author asked for exactly that place.
    /// Other entries come and go, so they sit beside the newest message.
    pub opening: bool,
    /// The entry's own title, so the user can see why it is there.
    pub title: Option<String>,
}

private_debug!(LoreSource<'_>, LoreScan<'_>, ActiveEntry);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Place {
    /// With the instructions, where rules belong.
    Instructions,
    BeforeCharacter,
    AfterCharacter,
    /// With the description of the situation.
    Scenario,
    /// The last thing the model reads.
    End,
    /// This many messages above the newest.
    AtDepth {
        depth: usize,
        role: NoteRole,
    },
}

/// Whether any entry's keys appear in this one message.
pub(crate) fn mentions(source: &LoreSource, line: &str, work: &Work) -> bool {
    let lowered = line.to_lowercase();
    source
        .book
        .entries
        .iter()
        .filter_map(|entry| Candidate::new(0, entry, source, work))
        .any(|entry| entry.matches(line, &lowered, work))
}

/// The entries to include, in prompt order.
pub fn activate(scan: &LoreScan) -> Vec<ActiveEntry> {
    activate_with(scan, &Work::new()).0
}

/// Also gives the titles and costs of entries that there was no room for.
pub(crate) fn activate_with(
    scan: &LoreScan,
    work: &Work,
) -> (Vec<ActiveEntry>, Vec<(Option<String>, usize)>) {
    let mut random = Random::new(scan.seed);
    let mut waiting: Vec<Candidate> = scan
        .sources
        .iter()
        .enumerate()
        .flat_map(|(source, from)| {
            from.book
                .entries
                .iter()
                .filter_map(move |entry| Candidate::new(source, entry, from, work))
        })
        .filter(|entry| entry.allowed(scan))
        .collect();
    // Rolled once for each entry, so later rounds are not extra chances.
    waiting.retain(|entry| {
        entry.probability >= 100.0 || random.fraction() * 100.0 < entry.probability
    });

    let deepest = waiting.iter().map(|entry| entry.scan_depth).max();
    let recent = Recent::new(scan.lines, deepest.unwrap_or_default());
    let mut active: Vec<Candidate> = Vec::new();
    let mut found_text = String::new();
    for round in 0..MAX_ROUNDS {
        let lowered_found = found_text.to_lowercase();
        let (hits, rest): (Vec<_>, Vec<_>) = waiting.into_iter().partition(|entry| {
            if round == 0 {
                !entry.waits_for_others
                    && (entry.always || {
                        let (text, lowered) = recent.last(entry.scan_depth);
                        entry.matches(text, lowered, work)
                    })
            } else {
                entry.can_chain
                    && (entry.always && entry.waits_for_others
                        || entry.matches(&found_text, &lowered_found, work))
            }
        });
        waiting = rest;
        found_text = hits
            .iter()
            .filter(|entry| entry.starts_others)
            .map(|entry| entry.text.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        active.extend(hits);
        if found_text.is_empty() {
            break;
        }
    }

    let active = one_per_group(active, &mut random);
    let (mut kept, too_much) = within_budget(active, scan);
    kept.sort_by_key(|entry| entry.order);
    let kept = kept
        .into_iter()
        .map(|entry| ActiveEntry {
            text: entry.text,
            place: entry.place,
            opening: entry.steady || entry.placed_by_hand,
            title: entry.title,
        })
        .collect();
    (kept, too_much)
}

/// The recent messages, joined once. A lorebook can ask for thousands of
/// different depths, so each gets a slice and not a copy.
struct Recent {
    text: String,
    lowered: String,
    /// Where each message starts in both, the oldest first.
    starts: Vec<(usize, usize)>,
}

impl Recent {
    /// `deepest` is as far back as any entry looks.
    fn new(lines: &[String], deepest: usize) -> Self {
        let from = lines.len().saturating_sub(deepest);
        let mut recent = Self {
            text: String::new(),
            lowered: String::new(),
            starts: Vec::new(),
        };
        for line in &lines[from..] {
            if !recent.starts.is_empty() {
                recent.text.push('\n');
                recent.lowered.push('\n');
            }
            recent
                .starts
                .push((recent.text.len(), recent.lowered.len()));
            recent.text.push_str(line);
            recent.lowered.push_str(&line.to_lowercase());
        }
        recent
    }

    /// The last `depth` messages, as written and in lower case.
    fn last(&self, depth: usize) -> (&str, &str) {
        let at = self.starts.len().saturating_sub(depth);
        match self.starts.get(at) {
            Some((text, lowered)) => (&self.text[*text..], &self.lowered[*lowered..]),
            None => ("", ""),
        }
    }
}

/// An entry with its decorators and program-specific settings worked out.
struct Candidate {
    source: usize,
    text: String,
    title: Option<String>,
    place: Place,
    /// Active on every turn, with the same text.
    steady: bool,
    placed_by_hand: bool,
    order: i64,
    priority: f64,
    always: bool,
    keys: Vec<Key>,
    others: Vec<Key>,
    others_rule: OthersRule,
    /// Each list needs one match.
    required: Vec<Vec<Key>>,
    excluded: Vec<Key>,
    scan_depth: usize,
    probability: f64,
    minimum_messages: usize,
    minimum_replies: usize,
    every_replies: usize,
    greeting: Option<usize>,
    group: Option<(String, f64, bool)>,
    can_chain: bool,
    starts_others: bool,
    waits_for_others: bool,
    ignores_budget: bool,
    first_to_go: bool,
}

/// How the second list of keys counts. The numbers are SillyTavern's.
#[derive(Clone, Copy)]
enum OthersRule {
    Any,
    NotAll,
    None,
    All,
}

impl Candidate {
    fn new(source: usize, entry: &Entry, from: &LoreSource, work: &Work) -> Option<Self> {
        let number = |name: &str| entry.extensions.get(name).and_then(lenient::as_number);
        let flag = |name: &str| entry.extensions.get(name).and_then(lenient::as_bool);
        let count = |name: &str| number(name).map(|n| n as usize);

        let (lines, text) = decorators::split(&entry.content);
        let rules = decorators::parse(&lines);
        let rule = |name: &str| rules.iter().find(|(n, _)| *n == name).map(|(_, v)| *v);
        let rule_count = |name: &str| rule(name).and_then(|value| value.parse::<usize>().ok());

        let text = from.macros.expand(text).trim().to_owned();
        let forced = rule("activate").is_some();
        if !entry.enabled || text.is_empty() || (rule("dont_activate").is_some() && !forced) {
            return None;
        }

        // SillyTavern marks every entry it writes as a pattern but reads only
        // keys written /like this/ as one. Its own settings give it away.
        let from_silly_tavern = entry.extensions.contains_key("selectiveLogic");
        let style = KeyStyle {
            pattern: entry.use_regex && !from_silly_tavern,
            exact_case: entry
                .case_sensitive
                .or(flag("case_sensitive"))
                .unwrap_or(false),
            whole_words: flag("match_whole_words").unwrap_or(false),
        };
        let keys = |words: &[String]| -> Vec<Key> {
            words
                .iter()
                .filter_map(|word| Key::new(&from.macros.expand(word), style, work))
                .collect()
        };
        let listed = |value: &str| keys(&lenient::split_commas(value));

        let position = number("position").map(|n| n as i64);
        if position == Some(7) {
            // Goes only where a SillyTavern template asks for it by name.
            return None;
        }
        let role = match rule("role") {
            Some("user") => NoteRole::User,
            Some("assistant") => NoteRole::Assistant,
            Some("system") => NoteRole::System,
            _ => match number("role") {
                Some(1.0) => NoteRole::User,
                Some(2.0) => NoteRole::Assistant,
                _ => NoteRole::System,
            },
        };
        let place = match (rule("position"), rule_count("depth"), position) {
            (Some("before_desc"), ..) => Place::BeforeCharacter,
            (Some("after_desc" | "personality" | "scenario"), ..) => Place::AfterCharacter,
            (_, Some(depth), _) => Place::AtDepth { depth, role },
            // 2 and 3 sit beside the author's note, which is among the messages.
            (_, _, Some(2..=4)) => Place::AtDepth {
                depth: count("depth").unwrap_or(4),
                role,
            },
            (_, _, Some(0)) => Place::BeforeCharacter,
            (_, _, Some(_)) => Place::AfterCharacter,
            _ if entry.position.as_deref() == Some("before_char") => Place::BeforeCharacter,
            _ => Place::AfterCharacter,
        };

        let probability = if flag("useProbability") == Some(false) {
            100.0
        } else {
            number("probability").unwrap_or(100.0)
        };
        let group = entry
            .extensions
            .get("group")
            .and_then(Value::as_str)
            .filter(|group| !group.is_empty());
        let every_replies = rule_count("activate_only_every").unwrap_or(0).max(1);
        let waits_for_others = flag("delay_until_recursion") == Some(true);
        let always = entry.constant || forced;
        let lowered = entry.content.to_lowercase();
        let changes = ["{{random", "{{roll"]
            .iter()
            .any(|name| lowered.contains(name));

        Some(Self {
            source,
            steady: always
                && !changes
                && probability >= 100.0
                && group.is_none()
                && every_replies == 1
                && !waits_for_others,
            placed_by_hand: rule("position").is_some(),
            text,
            title: [&entry.comment, &entry.name]
                .into_iter()
                .flatten()
                .find(|title| !title.is_empty())
                .cloned(),
            place,
            order: entry.insertion_order,
            priority: entry.priority.unwrap_or(entry.insertion_order as f64),
            always,
            keys: keys(&entry.keys),
            others: if entry.selective && !style.pattern {
                keys(&entry.secondary_keys)
            } else {
                Vec::new()
            },
            others_rule: match count("selectiveLogic") {
                Some(1) => OthersRule::NotAll,
                Some(2) => OthersRule::None,
                Some(3) => OthersRule::All,
                _ => OthersRule::Any,
            },
            required: rules
                .iter()
                .filter(|(name, _)| *name == "additional_keys")
                .map(|(_, value)| listed(value))
                .collect(),
            excluded: rule("exclude_keys").map(listed).unwrap_or_default(),
            scan_depth: rule_count("scan_depth")
                .or(count("scan_depth"))
                .or(from.book.scan_depth.map(|n| n as usize))
                .unwrap_or(DEFAULT_SCAN_DEPTH),
            probability,
            minimum_messages: count("delay").unwrap_or(0),
            minimum_replies: rule_count("activate_only_after").unwrap_or(0),
            every_replies,
            greeting: rule_count("is_greeting"),
            group: group.map(|group| {
                (
                    group.to_owned(),
                    number("group_weight").unwrap_or(100.0).max(0.0),
                    flag("group_override") == Some(true),
                )
            }),
            can_chain: from.book.recursive_scanning == Some(true)
                && flag("exclude_recursion") != Some(true),
            starts_others: flag("prevent_recursion") != Some(true),
            waits_for_others,
            ignores_budget: flag("ignore_budget") == Some(true),
            first_to_go: rule("ignore_on_max_context").is_some(),
        })
    }

    /// Conditions that do not depend on the text of the chat.
    fn allowed(&self, scan: &LoreScan) -> bool {
        scan.lines.len() >= self.minimum_messages
            && scan.replies >= self.minimum_replies
            && scan.replies.is_multiple_of(self.every_replies)
            && (self.greeting.is_none()
                || scan.greeting.is_none()
                || self.greeting == scan.greeting)
    }

    fn matches(&self, text: &str, lowered: &str, work: &Work) -> bool {
        let hit = |key: &Key| key.matches(text, lowered, work);
        let others = self.others.is_empty()
            || match self.others_rule {
                OthersRule::Any => self.others.iter().any(hit),
                OthersRule::All => self.others.iter().all(hit),
                OthersRule::None => !self.others.iter().any(hit),
                OthersRule::NotAll => !self.others.iter().all(hit),
            };
        self.keys.iter().any(hit)
            && others
            && self.required.iter().all(|list| list.iter().any(hit))
            && !self.excluded.iter().any(hit)
    }
}

#[derive(Clone, Copy)]
struct KeyStyle {
    pattern: bool,
    exact_case: bool,
    whole_words: bool,
}

enum Key {
    Pattern(Rc<Pattern>),
    Text { text: String, style: KeyStyle },
}

impl Key {
    /// None for a blank key or a pattern that cannot be used, which match
    /// nothing.
    fn new(key: &str, style: KeyStyle, work: &Work) -> Option<Self> {
        let key = key.trim();
        if key.is_empty() {
            return None;
        }
        let slashed = key
            .strip_prefix('/')
            .and_then(|rest| rest.rsplit_once('/'))
            .filter(|(pattern, flags)| {
                !pattern.is_empty() && flags.chars().all(|c| "gimsuy".contains(c))
            });
        let (pattern, flags) = match slashed {
            Some(parts) => parts,
            None if style.pattern => (key, if style.exact_case { "" } else { "i" }),
            None => {
                let text = if style.exact_case {
                    key.to_owned()
                } else {
                    key.to_lowercase()
                };
                return Some(Self::Text { text, style });
            }
        };
        work.pattern(&pattern.replace("\\/", "/"), flags)
            .map(Self::Pattern)
    }

    fn matches(&self, text: &str, lowered: &str, work: &Work) -> bool {
        match self {
            Self::Pattern(pattern) => work.matches(pattern, text),
            Self::Text { text: key, style } => {
                let text = if style.exact_case { text } else { lowered };
                work.may_search(text)
                    && if style.whole_words {
                        find_word(text, key).is_some()
                    } else {
                        text.contains(key.as_str())
                    }
            }
        }
    }
}

/// What an entry takes up, with what it costs to set it apart.
pub(crate) fn lore_cost(text: &str) -> usize {
    estimate_tokens(text) + 5
}

/// Entries sharing a group name are alternatives: one is used.
fn one_per_group(active: Vec<Candidate>, random: &mut Random) -> Vec<Candidate> {
    let mut chosen: Vec<(String, usize)> = Vec::new();
    for entry in &active {
        let Some((group, ..)) = &entry.group else {
            continue;
        };
        if chosen.iter().any(|(name, _)| name == group) {
            continue;
        }
        let members: Vec<(usize, f64, bool, i64)> = active
            .iter()
            .enumerate()
            .filter_map(|(at, other)| match &other.group {
                Some((name, weight, first)) if name == group => {
                    Some((at, *weight, *first, other.order))
                }
                _ => None,
            })
            .collect();
        let forced = members
            .iter()
            .filter(|(_, _, first, _)| *first)
            .max_by_key(|(.., order)| *order);
        let winner = forced.map(|(at, ..)| *at).unwrap_or_else(|| {
            let total: f64 = members.iter().map(|(_, weight, ..)| weight).sum();
            let mut left = random.fraction() * total;
            members
                .iter()
                .find(|(_, weight, ..)| {
                    left -= weight;
                    left < 0.0
                })
                .unwrap_or(&members[0])
                .0
        });
        chosen.push((group.clone(), winner));
    }
    active
        .into_iter()
        .enumerate()
        .filter(|(at, entry)| entry.group.is_none() || chosen.iter().any(|(_, w)| w == at))
        .map(|(_, entry)| entry)
        .collect()
}

/// Keeps the most important entries that fit, and drops repeated text, which
/// happens when a character's book is also a shared one.
fn within_budget(
    mut active: Vec<Candidate>,
    scan: &LoreScan,
) -> (Vec<Candidate>, Vec<(Option<String>, usize)>) {
    let mut too_much = Vec::new();
    active.sort_by(|a, b| {
        let rank = |entry: &Candidate| {
            (
                entry.steady,
                entry.ignores_budget,
                !entry.first_to_go,
                entry.always,
            )
        };
        rank(b)
            .cmp(&rank(a))
            .then(b.priority.total_cmp(&a.priority))
    });
    let mut left = scan.budget;
    let mut left_in_book: Vec<usize> = scan
        .sources
        .iter()
        .map(|source| {
            source
                .book
                .token_budget
                .filter(|budget| *budget > 0.0)
                .map_or(usize::MAX, |budget| budget as usize)
        })
        .collect();
    let mut seen = HashSet::new();
    active.retain(|entry| {
        let cost = lore_cost(&entry.text);
        let book = &mut left_in_book[entry.source];
        if seen.contains(&entry.text) {
            return false;
        }
        // The overall limit protects the chat itself, so nothing ignores it.
        if cost > left || (cost > *book && !entry.ignores_budget) {
            too_much.push((entry.title.clone(), cost));
            return false;
        }
        seen.insert(entry.text.clone());
        left -= cost;
        *book = book.saturating_sub(cost);
        true
    });
    (active, too_much)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn book(value: Value) -> Lorebook {
        Lorebook::from_json(value.to_string().as_bytes()).unwrap()
    }

    fn entry(content: &str, extra: Value) -> Value {
        let mut entry = json!({ "keys": ["tide"], "content": content, "insertion_order": 1 });
        for (name, value) in extra.as_object().unwrap() {
            entry[name] = value.clone();
        }
        entry
    }

    fn run_with(
        book: &Lorebook,
        lines: &[&str],
        change: impl Fn(&mut LoreScan),
    ) -> Vec<ActiveEntry> {
        let sources = [LoreSource {
            book,
            macros: macros(),
        }];
        let lines: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
        let mut scan = LoreScan {
            sources: &sources,
            lines: &lines,
            replies: 0,
            greeting: None,
            budget: 1000,
            seed: 7,
        };
        change(&mut scan);
        activate(&scan)
    }

    fn macros() -> Macros {
        Macros {
            char: "Ilse".into(),
            user: "Sam".into(),
            turn_seed: 1,
            chat_seed: 1,
        }
    }

    fn run(entries: Value, lines: &[&str]) -> Vec<String> {
        run_with(&book(json!({ "entries": entries })), lines, |_| {})
            .into_iter()
            .map(|entry| entry.text)
            .collect()
    }

    #[test]
    fn keys_match_recent_messages_only() {
        let entries = json!([entry("{{char}} fears it.", json!({}))]);
        assert_eq!(
            run(entries.clone(), &["The TIDE turns"]),
            ["Ilse fears it."]
        );
        assert!(run(entries.clone(), &["tide", "a", "b", "c", "d"]).is_empty());
        assert!(run(entries, &["the sea"]).is_empty());
    }

    #[test]
    fn case_words_and_patterns() {
        let hit = |extra: Value, line: &str| !run(json!([entry("x", extra)]), &[line]).is_empty();
        assert!(!hit(json!({"case_sensitive": true}), "Tide"));
        assert!(!hit(
            json!({"extensions": {"match_whole_words": true}}),
            "tides"
        ));
        assert!(hit(json!({}), "tides"));
        assert!(hit(json!({"keys": ["/^the \\w+ BELL/i"]}), "The tide bell"));
        assert!(hit(json!({"keys": ["b.ll"], "use_regex": true}), "BELL"));
        // SillyTavern's own entries are plain unless written with slashes.
        let st = json!({"keys": ["b.ll"], "use_regex": true, "extensions": {"selectiveLogic": 0}});
        assert!(!hit(st, "bell"));
        assert!(!hit(
            json!({"keys": ["(", ""], "use_regex": true}),
            "( bell"
        ));
        assert!(hit(json!({"keys": ["{{user}}"]}), "Sam waves"));
    }

    #[test]
    fn hostile_patterns_finish() {
        let line = "a".repeat(50_000) + "!";
        let slow = json!([
            entry("x", json!({"keys": ["(a+)+$"], "use_regex": true})),
            entry(
                "y",
                json!({"keys": ["((a{1000}){1000}){1000}"], "use_regex": true})
            ),
        ]);
        assert!(run(slow, &[&line]).is_empty());
    }

    #[test]
    fn second_keys_follow_their_rule() {
        let hit = |rule: u8, line: &str| {
            let extra = json!({"selective": true, "secondary_keys": ["bell", "boat"],
                "extensions": {"selectiveLogic": rule}});
            !run(json!([entry("x", extra)]), &[line]).is_empty()
        };
        let lines = ["tide", "tide bell", "tide bell boat"];
        assert_eq!(lines.map(|line| hit(0, line)), [false, true, true], "any");
        assert_eq!(
            lines.map(|line| hit(1, line)),
            [true, true, false],
            "not all"
        );
        assert_eq!(lines.map(|line| hit(2, line)), [true, false, false], "none");
        assert_eq!(lines.map(|line| hit(3, line)), [false, false, true], "all");
    }

    #[test]
    fn decorators_change_behaviour() {
        let hit = |content: &str, line: &str, replies: usize| {
            let book = book(json!({"entries": [entry(content, json!({}))]}));
            !run_with(&book, &[line], |scan| scan.replies = replies).is_empty()
        };
        assert!(hit("@@activate\nx", "nothing", 0));
        assert!(!hit("@@dont_activate\nx", "tide", 0));
        assert!(!hit("@@activate_only_after 3\nx", "tide", 2));
        assert!(hit("@@activate_only_after 3\nx", "tide", 3));
        assert!(!hit("@@activate_only_every 2\nx", "tide", 3));
        assert!(!hit("@@exclude_keys low,ebb\nx", "low tide", 0));
        assert!(!hit("@@additional_keys bell\nx", "tide", 0));
        // An unknown decorator hands over to its fallback.
        assert!(!hit("@@other_app 1\n@@@dont_activate\nx", "tide", 0));
        assert!(hit("@@role user\n@@@dont_activate\nx", "tide", 0));
    }

    #[test]
    fn places() {
        let place = |content: &str, extra: Value| {
            let book = book(json!({"entries": [entry(content, extra)]}));
            run_with(&book, &["tide"], |_| {})[0].place
        };
        let at = |depth, role| Place::AtDepth { depth, role };
        assert_eq!(place("x", json!({})), Place::AfterCharacter);
        assert_eq!(
            place("x", json!({"position": "before_char"})),
            Place::BeforeCharacter
        );
        assert_eq!(
            place("@@depth 2\n@@role user\nx", json!({})),
            at(2, NoteRole::User)
        );
        assert_eq!(
            place("@@depth 2\n@@position before_desc\nx", json!({})),
            Place::BeforeCharacter
        );
        assert_eq!(
            place(
                "x",
                json!({"extensions": {"position": 4, "depth": 1, "role": 2}})
            ),
            at(1, NoteRole::Assistant)
        );
    }

    #[test]
    fn entries_can_bring_in_others_when_allowed() {
        let entries = json!([
            entry("The bell rings.", json!({})),
            entry("The bell is cracked.", json!({"keys": ["bell"]})),
            entry(
                "Bells cost money.",
                json!({"keys": ["bell"], "extensions": {"exclude_recursion": true}})
            ),
        ]);
        assert_eq!(run(entries.clone(), &["tide"]).len(), 1);
        let chained = book(json!({"recursive_scanning": true, "entries": entries}));
        let texts: Vec<_> = run_with(&chained, &["tide"], |_| {})
            .into_iter()
            .map(|entry| entry.text)
            .collect();
        assert_eq!(texts, ["The bell rings.", "The bell is cracked."]);
    }

    #[test]
    fn the_budget_drops_the_least_important_and_keeps_order() {
        let long = "word ".repeat(20);
        let book = book(json!({"entries": [
            entry(&format!("c {long}"), json!({"insertion_order": 3, "priority": 1})),
            entry(&format!("b {long}"), json!({"insertion_order": 2, "priority": 9})),
            entry(&format!("a {long}"), json!({"insertion_order": 1, "constant": true})),
        ]}));
        let first = |budget| -> String {
            run_with(&book, &["tide"], |scan| scan.budget = budget)
                .iter()
                .map(|entry| entry.text.chars().next().unwrap())
                .collect()
        };
        assert_eq!(first(1000), "abc");
        assert_eq!(first(70), "ab");
        assert_eq!(first(35), "a");
        assert_eq!(first(0), "");
    }

    #[test]
    fn groups_give_one_and_chances_are_repeatable() {
        let grouped = |extra: Value| json!({"extensions": extra});
        let entries = json!([
            entry("a", grouped(json!({"group": "weather"}))),
            entry("b", grouped(json!({"group": "weather"}))),
            entry("c", json!({})),
        ]);
        let result = run(entries.clone(), &["tide"]);
        assert_eq!(result.len(), 2);
        assert_eq!(result, run(entries, &["tide"]));

        let certain = json!([
            entry("a", grouped(json!({"group": "weather"}))),
            entry(
                "b",
                grouped(json!({"group": "weather", "group_override": true}))
            ),
        ]);
        assert_eq!(run(certain, &["tide"]), ["b"]);

        let never = json!([entry(
            "x",
            grouped(json!({"probability": 0, "useProbability": true}))
        )]);
        assert!(run(never, &["tide"]).is_empty());
    }

    #[test]
    fn repeated_text_is_used_once() {
        assert_eq!(
            run(
                json!([entry("x", json!({})), entry("x", json!({}))]),
                &["tide"]
            ),
            ["x"]
        );
    }

    #[test]
    fn every_scan_depth_sees_exactly_its_messages() {
        const MOST: usize = 2_000;
        // \u{130} is longer in lower case.
        let lines: Vec<String> = (0..MOST).map(|n| format!("\u{130} Word{n}.")).collect();
        let entry = |depth: usize, word: usize, content: &str| {
            serde_json::json!({
                "keys": [format!("word{word}.")],
                "content": format!("{content} {depth}"),
                "extensions": { "scan_depth": depth },
            })
        };
        let entries: Vec<serde_json::Value> = (1..MOST)
            .flat_map(|depth| {
                [
                    entry(depth, MOST - depth, "OLDEST"),
                    entry(depth, MOST - depth - 1, "TOO OLD"),
                ]
            })
            .collect();
        let file = serde_json::json!({ "entries": entries }).to_string();
        let book = Lorebook::from_json(file.as_bytes()).unwrap();
        let sources = [LoreSource {
            book: &book,
            macros: macros(),
        }];
        let active = activate(&LoreScan {
            sources: &sources,
            lines: &lines,
            replies: 0,
            greeting: None,
            budget: 1_000_000,
            seed: 1,
        });
        assert_eq!(active.len(), MOST - 1);
        assert!(active.iter().all(|entry| entry.text.starts_with("OLDEST")));
    }

    #[test]
    fn a_hostile_lorebook_cannot_freeze_the_app() {
        let entries: Vec<serde_json::Value> = (0..5_000)
            .map(|n| {
                let key = match n % 5 {
                    0 => format!(r"/\w{{200}}{n}/"),
                    1 => format!(r"/\w{{10}}{n}/i"),
                    2 => format!(r"/(?:.?){{250}}{n}/s"),
                    3 => format!(r"/[^z]{{100}}{n}/"),
                    _ => format!(r"/{}{n}/i", r"[\w\d\s]".repeat(200)),
                };
                serde_json::json!({ "keys": [key], "content": format!("HEAVY {n}") })
            })
            .chain([serde_json::json!({ "keys": ["ferry"], "content": "PLAIN" })])
            .collect();
        let file = serde_json::json!({ "entries": entries, "scan_depth": 100 }).to_string();
        let book = Lorebook::from_json(file.as_bytes()).unwrap();
        let source = LoreSource {
            book: &book,
            macros: macros(),
        };
        let lines = vec!["She waits for the ferry. ".repeat(200); 20];
        // The estimates are checked where they are made. This only has to tell
        // a pause from minutes, in a build that is not optimised.
        let start = std::time::Instant::now();
        let active = activate(&LoreScan {
            sources: std::slice::from_ref(&source),
            lines: &lines,
            replies: 10,
            greeting: None,
            budget: 1_000,
            seed: 1,
        });
        let texts: Vec<_> = active.iter().map(|entry| entry.text.as_str()).collect();
        assert_eq!(texts, ["PLAIN"], "plain keys still work");
        assert!(!mentions(&source, "Hello.", &Work::new()));
        assert!(start.elapsed().as_secs() < 180, "{:?}", start.elapsed());
    }
}
