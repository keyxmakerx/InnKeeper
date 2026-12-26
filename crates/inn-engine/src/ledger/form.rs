//! Finds what changed. The AI fills in a short form for each person, as things stand
//! after the newest message, and the code compares it with the page. Small models that
//! are asked what changed mostly say "nothing", and fill in a form well.
//!
//! They also forget. So what a form leaves out only goes if the messages name it.

use std::collections::BTreeSet;

use inn_protocol::{LEDGER_LIMITS, LedgerChange, LedgerLine, LedgerValue, Private, text::is_line};
use serde_json::{Map, Value};
use uuid::Uuid;

use super::Ledger;
use super::answer::{is_named, name_of};
use super::page::{Key, Known, LedgerReader};
use super::passing::{Told, gave_away};
use super::request::{Pending, Touched, as_field, line_name};
use crate::lenient::as_text;
use crate::memory::recall::terms;
use crate::memory::text::{one_line, words};

pub(super) const CARRIES: &str = "Carries";
/// Beside it, what everyone there saw, if they do not know what is on the first one.
pub(super) const ALSO: &str = "Also carries";
pub(super) const HIDDEN: &str = "Hidden";
const WOUND: &str = "Wound";
/// Beside it, what everyone there saw, if they do not know of the first one. Its name
/// does not tell them that there is another.
const INJURY: &str = "Injury";
/// What an AI may have called a wound, or the user.
const WOUNDS: [&str; 5] = ["wound", "wounds", "injury", "injuries", "hurt"];
pub(super) const WORN: &str = "worn";
/// Somebody took it off and still has it, so that nobody writes that they wear it.
pub(super) const OFF: &str = "off";
/// Most things on one list of a form.
const MOST_THINGS: usize = 24;

pub(super) fn is_wound(name: &str) -> bool {
    WOUNDS.contains(&words(name).as_str())
}

/// Whether it speaks of wounds or of healing at all.
fn is_about_wounds(terms_of_message: &BTreeSet<String>) -> bool {
    let words = ["wound", "injury", "injuries", "healed", "healer", "cured"];
    !terms(words).is_disjoint(terms_of_message)
}

/// The form of one person, by the names that the request gives its fields.
pub(super) struct Form {
    pub whose: Uuid,
    pub fields: Map<String, Value>,
}

/// What an AI writes where the messages say nothing, or copies from the example.
fn is_nothing(text: &str) -> bool {
    const EMPTY: [&str; 15] = [
        "",
        "name",
        "topic",
        "no",
        "n a",
        "none",
        "nothing",
        "nothing yet",
        "null",
        "empty",
        "unknown",
        "unspecified",
        "not specified",
        "not mentioned",
        "not stated",
    ];
    EMPTY.contains(&words(text).as_str())
}

/// "Role" for "ROLE": some copy how the example is written. "HP" stays.
fn calmly(line: &str) -> String {
    let is_loud = line.chars().count() > 3 && !line.chars().any(char::is_lowercase);
    let mut letters = line.chars();
    match letters.next() {
        Some(first) if is_loud => first.to_string() + &letters.as_str().to_lowercase(),
        _ => line.to_owned(),
    }
}

/// Whether the name of a line only says what kind of thing stands on it, as in "Role:
/// innkeeper". Told to a voice it would read like a form.
pub(super) fn is_label(name: &str) -> bool {
    const LABELS: [&str; 20] = [
        "role",
        "occupation",
        "job",
        "profession",
        "knowledge",
        "knows",
        "possession",
        "possessions",
        "status",
        "state",
        "condition",
        "note",
        "notes",
        "info",
        "information",
        "detail",
        "details",
        "fact",
        "other",
        "misc",
    ];
    LABELS.contains(&words(name).as_str())
}

/// Takes off the mark for what nobody else there knows, as in "the chapel (secret)".
pub(super) fn without_secret(text: &str) -> (String, bool) {
    let text = text.trim();
    let parts = text.trim_end_matches([')', '）']).rsplit_once(['(', '（']);
    match parts {
        Some((text, mark)) if words(mark) == "secret" => (text.trim().to_owned(), true),
        _ => (text.to_owned(), false),
    }
}

/// "coat (torn)", or a thing in a line such as "a letter (in the boot), two torches".
#[derive(Clone)]
pub(super) struct Thing {
    name: String,
    state: Option<String>,
    terms: BTreeSet<String>,
}

impl Thing {
    pub(super) fn new(text: &str) -> Option<Self> {
        let text = one_line(text, usize::MAX);
        let (name, state) = match text.split_once(['(', '（']) {
            Some((name, state)) => {
                let state = state.split(['(', ')', '（', '）']).map(str::trim);
                // The second is copied from the example.
                let state = state.filter(|part| !["", "state"].contains(&words(part).as_str()));
                let state: Vec<&str> = state.collect();
                (name.trim(), (!state.is_empty()).then(|| state.join(", ")))
            }
            None => (text.trim(), None),
        };
        const ARTICLES: [&str; 8] = ["a", "an", "the", "his", "her", "their", "my", "your"];
        let name = match name.split_once(' ') {
            Some((first, rest)) if ARTICLES.contains(&first.to_lowercase().as_str()) => rest,
            _ => name,
        };
        if is_nothing(name) {
            return None;
        }
        Some(Self {
            name: name.to_owned(),
            state,
            terms: terms([name]),
        })
    }

    /// "cloak" and "wet cloak" are one, "red scarf" and "red dress" are two.
    pub(super) fn is(&self, other: &Self) -> bool {
        words(&self.name) == words(&other.name)
            || !self.terms.is_empty()
                && !other.terms.is_empty()
                && (self.terms.is_subset(&other.terms) || other.terms.is_subset(&self.terms))
    }

    fn is_among(&self, others: &[Self]) -> bool {
        others.iter().any(|other| self.is(other))
    }

    /// A small model lists what somebody just took off among what they wear.
    fn is_off(&self) -> bool {
        const ENDED: [&str; 5] = [OFF, "taken off", "took off", "removed", "not worn"];
        let state = self.state.as_deref().map(words);
        state.is_some_and(|state| ENDED.contains(&state.as_str()))
    }

    /// Whether it is one single thing, so that only one person can have it. Of "two
    /// torches" or "coins" somebody may give away a part.
    fn is_single(&self) -> bool {
        const COUNTS: [&str; 12] = [
            "one", "two", "three", "four", "five", "six", "some", "several", "many", "few", "both",
            "another",
        ];
        let name = words(&self.name);
        let is_many = name.ends_with('s') && !name.ends_with("ss");
        let is_count = |word: &str| COUNTS.contains(&word) || word.starts_with(char::is_numeric);
        !is_many && !name.split(' ').any(is_count)
    }

    /// Whether these words name all of it.
    pub(super) fn is_in(&self, text: &str) -> bool {
        !self.terms.is_empty() && self.terms.is_subset(&terms([text]))
    }

    /// What this message calls it: its whole name, or the word that says what it is, as
    /// "apron" for a "brown apron" and "tray" for a "tray of buns".
    pub(super) fn said_in(&self, text: &str) -> Option<String> {
        if self.is_in(text) {
            return Some(self.name.clone());
        }
        let mut all = self.name.split_whitespace();
        let is_joint = |word: &&str| ["of", "with", "from", "in", "for"].contains(word);
        let kind = all.by_ref().take_while(|word| !is_joint(word)).last()?;
        Self::new(kind)?.is_in(text).then(|| kind.to_owned())
    }

    pub(super) fn without_state(&self) -> Self {
        Self {
            state: None,
            ..self.clone()
        }
    }

    /// The terms of its name and of its state, such as where it is. All its words in
    /// one, if it has none.
    pub(super) fn all_terms(&self) -> BTreeSet<String> {
        let written = self.written();
        let all = terms([written.as_str()]);
        if all.is_empty() {
            return BTreeSet::from([words(&written)]);
        }
        all
    }

    pub(super) fn written(&self) -> String {
        match &self.state {
            Some(state) => format!("{} ({state})", self.name),
            None => self.name.clone(),
        }
    }
}

/// Without the wounds that have healed, as in "cut on the arm (healed)".
fn without_healed(hurt: &str) -> String {
    let is_healed = |thing: &Thing| {
        const NOT_YET: [&str; 9] = [
            "not",
            "half",
            "partly",
            "partially",
            "almost",
            "nearly",
            "mostly",
            "never",
            "badly",
        ];
        let state = words(thing.state.as_deref().unwrap_or(&thing.name));
        let has = |all: &[&str]| state.split(' ').any(|word| all.contains(&word));
        state == "as good as new" || has(&["healed", "recovered"]) && !has(&NOT_YET)
    };
    let all = things(hurt);
    let left: Vec<_> = all.iter().filter(|thing| !is_healed(thing)).collect();
    if left.len() == all.len() {
        return hurt.to_owned();
    }
    let left: Vec<_> = left.into_iter().map(Thing::written).collect();
    left.join(", ")
}

/// The things of a line, without splitting what stands in brackets.
pub(super) fn things(text: &str) -> Vec<Thing> {
    let mut depth = 0_i32;
    let parts = text.split(|c| {
        depth += i32::from(c == '(') - i32::from(c == ')');
        depth <= 0 && matches!(c, ',' | ';' | '、')
    });
    parts.filter_map(Thing::new).collect()
}

impl Form {
    fn list(&self, field: &str) -> Option<Vec<Thing>> {
        let all = match self.fields.get(field)? {
            Value::Array(items) => {
                let items = items.iter().take(MOST_THINGS).filter_map(as_text);
                items.filter_map(|item| Thing::new(&item)).collect()
            }
            Value::String(text) => things(text),
            _ => return None,
        };
        let mut once: Vec<Thing> = Vec::new();
        for thing in all {
            if !once
                .iter()
                .any(|one| words(&one.name) == words(&thing.name))
            {
                once.push(thing);
            }
        }
        Some(once)
    }

    /// Takes things off a list.
    fn drop_from(&mut self, field: &str, is_out: &dyn Fn(&Thing) -> bool) {
        let is_out = |text: &str| Thing::new(text).is_some_and(|thing| is_out(&thing));
        match self.fields.get_mut(field) {
            Some(Value::Array(items)) => {
                items.retain(|item| !as_text(item).is_some_and(|text| is_out(&text)));
            }
            Some(Value::String(text)) => {
                let left = things(text).into_iter().map(|thing| thing.written());
                let left: Vec<Value> = left.filter(|text| !is_out(text)).map(Value::from).collect();
                self.fields.insert(field.to_owned(), Value::Array(left));
            }
            _ => {}
        }
    }

    /// The names of the other lines and what is on them. None if it says nothing about them.
    pub fn more(&self) -> Option<Vec<(String, Value)>> {
        let lines: Vec<(String, Value)> = match self.fields.get("more")? {
            Value::Object(lines) => lines.clone().into_iter().collect(),
            Value::Array(lines) => {
                let lines = lines.iter().filter_map(as_text);
                let parts = |line: String| {
                    let (line, now) = line.split_once([':', '：'])?;
                    Some((line.to_owned(), now.trim().into()))
                };
                lines.filter_map(parts).collect()
            }
            _ => return None,
        };
        let says_nothing = |now: &Value| as_text(now).is_none_or(|now| is_nothing(&now));
        let lines = lines.into_iter();
        let lines = lines.filter(|(line, now)| !is_nothing(line) && !says_nothing(now));
        Some(lines.map(|(line, now)| (calmly(&line), now)).collect())
    }

    /// Whether it says that nobody else there knows it.
    fn is_secret(&self, field: &str) -> bool {
        let text = self.fields.get(field).and_then(as_text);
        // It may give their words or the names of the fields. Rather too much is secret
        // than too little: the user can open a line.
        let unnoticed = self.text("unnoticed");
        let is_unnoticed = unnoticed.is_some_and(|text| !text.is_empty());
        is_unnoticed && ["doing", "heading"].contains(&field)
            || text.is_some_and(|text| without_secret(&text).1)
    }

    /// Empty if it says that there is nothing. None if it says nothing about it.
    fn text(&self, field: &str) -> Option<String> {
        let text = match self.fields.get(field)? {
            Value::Array(items) => {
                let items: Vec<String> = items.iter().filter_map(as_text).collect();
                items.join(", ")
            }
            Value::Null => String::new(),
            other => as_text(other)?,
        };
        let (text, _) = without_secret(&one_line(&text, usize::MAX));
        if is_nothing(&text) {
            // Dots are left over from the example, and "unknown" ends nothing.
            let ends =
                ["", "empty", "no", "none", "nothing", "null"].contains(&words(&text).as_str());
            return (ends && !text.contains("..")).then(String::new);
        }
        Some(text)
    }
}

/// The messages that a request was about, for finding out which of them a change is from.
struct Read<'a> {
    /// The position and the terms of each. None in place of one that is outdated.
    messages: Vec<(usize, BTreeSet<String>)>,
    texts: Vec<(usize, Option<Uuid>, &'a str)>,
    /// The same as the request has them, without hidden ones and asides.
    stories: Vec<(usize, Option<Uuid>, String)>,
}

impl Read<'_> {
    fn last(&self) -> usize {
        self.messages.last().map_or(0, |(at, _)| *at)
    }

    /// The last message that names it.
    fn naming(&self, wanted: &BTreeSet<String>) -> Option<usize> {
        let mut messages = self.messages.iter().rev();
        let found = messages.find(|(_, terms)| !terms.is_disjoint(wanted));
        found.map(|(at, _)| *at)
    }
}

/// What the page of one person says of things before the messages.
struct Before<'a> {
    page: &'a Known<'a>,
    whose: Uuid,
    pending: &'a Pending,
}

impl Before<'_> {
    /// What the request said of this line. The rest is not compared, or a change could
    /// tell those who are there what only others know.
    fn words(&self, key: &Key) -> Option<String> {
        self.was_shown(key).then(|| self.unseen(key)).flatten()
    }

    /// The same, also if not everyone there knows it.
    fn unseen(&self, key: &Key) -> Option<String> {
        Some(self.page.get(key)?.now.to_string())
    }

    /// The things of theirs that not everyone there knows of, with the last message
    /// that still names them.
    fn touched<'b>(&'b self, read: &'b Read) -> impl Iterator<Item = (&'b Touched, Thing, usize)> {
        let person = self.pending.people.iter().find(|one| one.id == self.whose);
        let touched = self.pending.touched.iter();
        let touched = touched.filter(|one| one.whose == self.whose);
        touched.filter_map(move |one| {
            let said = Thing::new(&one.said)?;
            let mut stories = read.stories.iter().rev();
            let (at, ..) = stories.find(|(_, speaker, text)| {
                let is_theirs = *speaker == Some(self.whose)
                    || person.is_some_and(|person| is_named(person, text));
                is_theirs && said.is_in(text)
            })?;
            Some((one, said, *at))
        })
    }

    fn was_shown(&self, key: &Key) -> bool {
        self.pending.shown.contains(&(self.whose, key.clone()))
    }
}

impl Ledger {
    /// What the forms change, by the position of the message that it comes from.
    /// `sent` are the positions of the messages that still count.
    pub(super) fn compare(
        &self,
        forms: &mut [Form],
        pending: &Pending,
        sent: &[usize],
    ) -> Vec<(usize, LedgerChange)> {
        let texts = sent.iter().map(|at| {
            let message = &self.messages[*at];
            (*at, message.speaker, message.text.as_str())
        });
        let texts: Vec<_> = texts.collect();
        let stories = sent.iter().filter_map(|at| {
            let message = &self.messages[*at];
            Some((*at, message.speaker, message.story()?))
        });
        let read = Read {
            messages: texts
                .iter()
                .map(|(at, _, text)| (*at, terms([*text])))
                .collect(),
            texts,
            stories: stories.collect(),
        };
        let first = sent.iter().min().copied().unwrap_or_default();
        // What the request said that each of them wears and carries.
        let had = pending.people.iter().map(|person| {
            let (views, _) = self.known(person.id, &[LedgerReader::Narrator], first);
            let shown = views[0].iter().filter(|(key, entry)| {
                pending.shown.contains(&(person.id, (*key).clone())) && entry.now.to_string() != OFF
            });
            let things = shown.flat_map(|(key, entry)| match key {
                Key::Piece(name) => Thing::new(name).into_iter().collect(),
                Key::Other(_) => match &entry.change.line {
                    LedgerLine::Other(name)
                        if [CARRIES, ALSO].contains(&name.expose().as_str()) =>
                    {
                        things(&entry.now.to_string())
                    }
                    _ => Vec::new(),
                },
                _ => Vec::new(),
            });
            let touched = pending.touched.iter().filter(|one| one.whose == person.id);
            let things = things.chain(touched.map(|one| one.thing.clone()));
            (person.id, things.collect::<Vec<_>>())
        });
        let had: Vec<_> = had.collect();
        // Small models copy a list to the next person. Without a word about it, a thing
        // does not change hands.
        for form in &mut *forms {
            let is_copied = |text: &str| {
                let is_had_by = |own: bool, thing: &Thing| {
                    let mut had = had.iter().filter(|(who, _)| (*who == form.whose) == own);
                    had.any(|(_, things)| thing.is_among(things))
                };
                Thing::new(text).is_some_and(|thing| {
                    read.naming(&thing.terms).is_none()
                        && is_had_by(false, &thing)
                        && !is_had_by(true, &thing)
                })
            };
            for list in ["wears", "carries"] {
                if let Some(Value::Array(items)) = form.fields.get_mut(list) {
                    items.retain(|item| !as_text(item).is_some_and(|text| is_copied(&text)));
                }
            }
            // Nobody wears a person, nor what they have in a bag.
            let carried = form.list("carries").unwrap_or_default();
            let own = had.iter().find(|(who, _)| *who == form.whose);
            form.drop_from("wears", &|thing| {
                let same = |other: &&Thing| words(&other.name) == words(&thing.name);
                let is_person = pending
                    .people
                    .iter()
                    .any(|person| words(&person.name) == words(&thing.name));
                is_person
                    || carried.iter().find(same).is_some_and(|other| {
                        other.state.is_some()
                            || !own.is_some_and(|(_, own)| own.iter().any(|one| same(&one)))
                    })
            });
        }
        self.hand_over(forms, &had, pending, &read, first);
        let mut found = Vec::new();
        for (at, form) in forms.iter().enumerate() {
            let (views, _) = self.known(form.whose, &[LedgerReader::Narrator], first);
            let before = Before {
                page: &views[0],
                whose: form.whose,
                pending,
            };
            // What others have now, this one has no longer.
            let others = forms.iter().enumerate().filter(|(other, _)| *other != at);
            let others = others.flat_map(|(_, other)| {
                let lists = ["wears", "carries", "hidden"].into_iter();
                lists.filter_map(|field| other.list(field)).flatten()
            });
            compare_one(
                form,
                &before,
                &read,
                &others.collect::<Vec<_>>(),
                &mut found,
            );
            self.end_others(form, &before, &read, &mut found);
        }
        found
    }

    /// Takes a thing from whoever gave it away, if somebody else has it now. Small
    /// models note who has it and forget who had it.
    fn hand_over(
        &self,
        forms: &mut [Form],
        had: &[(Uuid, Vec<Thing>)],
        pending: &Pending,
        read: &Read,
        first: usize,
    ) {
        let messages = read.texts.iter().map(|(_, speaker, text)| Told {
            speaker: pending.people.iter().find(|one| Some(one.id) == *speaker),
            text,
        });
        let messages: Vec<_> = messages.collect();
        let has_had = |who: Uuid, thing: &Thing| {
            let mut had = had.iter().filter(|(one, _)| *one == who);
            had.any(|(_, had)| thing.is_among(had))
        };
        // Who has what by their forms, and whether they gave it away.
        let mut all: Vec<(Uuid, Thing, Option<usize>)> = Vec::new();
        for form in &*forms {
            let Some(person) = pending.people.iter().find(|one| one.id == form.whose) else {
                continue;
            };
            let worn = form.list("wears").unwrap_or_default();
            let worn = worn.into_iter().filter(|thing| !thing.is_off());
            let carried = form.list("carries").unwrap_or_default();
            let things = worn.map(|thing| (thing, true));
            for (thing, is_worn) in things.chain(carried.into_iter().map(|thing| (thing, false))) {
                let gave = || gave_away(person, &thing.name, is_worn, &pending.people, &messages);
                let gave = thing.is_single().then(gave).flatten();
                all.push((form.whose, thing, gave));
            }
        }
        for form in forms {
            let whose = form.whose;
            let (views, _) = self.known(whose, &[LedgerReader::Narrator], first);
            // What the user wrote or locked stays where it is.
            let users = views[0].iter().filter(|(key, _)| self.is_users(whose, key));
            let users = users.flat_map(|(key, entry)| match key {
                Key::Piece(name) => Thing::new(name).into_iter().collect(),
                _ => things(&entry.now.to_string()),
            });
            let users: Vec<_> = users.collect();
            let is_given = |thing: &Thing| {
                let mut own = all
                    .iter()
                    .filter(|(who, one, _)| *who == whose && one.is(thing));
                let Some(gave) = own.find_map(|(.., gave)| *gave) else {
                    return false;
                };
                // Between two people it can go back and forth. Then the last one who gave
                // it away is without it, unless it went to a third one.
                let is_between = |other: Uuid| {
                    let mut people = pending.people.iter();
                    !people.any(|one| {
                        ![whose, other].contains(&one.id) && is_named(one, messages[gave].text)
                    })
                };
                let mut others = all.iter().filter(|(who, one, theirs)| {
                    *who != whose
                        && one.is_single()
                        && one.is(thing)
                        && theirs.is_none_or(|theirs| theirs < gave && is_between(*who))
                });
                !thing.is_among(&users)
                    // If both had one before, there are two of them.
                    && others.any(|(who, ..)| !(has_had(*who, thing) && has_had(whose, thing)))
            };
            for list in ["wears", "carries"] {
                form.drop_from(list, &is_given);
            }
        }
    }

    /// Ends the lines under "more" that the form leaves out, if the messages name them.
    /// What the user wrote stays.
    fn end_others(
        &self,
        form: &Form,
        before: &Before,
        read: &Read,
        found: &mut Vec<(usize, LedgerChange)>,
    ) {
        let Some(more) = form.more() else {
            return;
        };
        for (key, entry) in before.page.iter() {
            let line = &entry.change.line;
            let now = entry.now.to_string();
            let name = line_name(line);
            let is_still = more.iter().any(|(one, _)| words(one) == words(name));
            if as_field(line, &now).0 != "more"
                || entry.number().is_some()
                || is_still
                || !before.was_shown(key)
                || self.is_users(form.whose, key)
            {
                continue;
            }
            if let Some(at) = read.naming(&terms([name, now.as_str()])) {
                let change = LedgerChange {
                    whose: form.whose,
                    line: line.clone(),
                    now: None,
                    secret: false,
                    by_hand: false,
                };
                found.push((at, change));
            }
        }
    }
}

fn compare_one(
    form: &Form,
    before: &Before,
    read: &Read,
    others: &[Thing],
    found: &mut Vec<(usize, LedgerChange)>,
) {
    let whose = form.whose;
    let mut add = |at: usize, line: LedgerLine, now: Option<String>, secret: bool| {
        let now = now.map(|now| LedgerValue::Words(Private::new(now)));
        let by_hand = false;
        let change = LedgerChange {
            whose,
            line,
            now,
            secret,
            by_hand,
        };
        found.push((at, change));
    };
    // The last message that they wrote or that speaks of them.
    let person = before.pending.people.iter().find(|one| one.id == whose);
    let theirs = read.texts.iter().rev().find(|(_, speaker, text)| {
        *speaker == Some(whose) || person.is_some_and(|person| is_named(person, text))
    });
    let theirs = theirs.map_or(read.last(), |(at, _, _)| *at);
    let fits = |text: &String| is_line(text, 1, LEDGER_LIMITS.value as usize);

    if before.pending.over.contains(&whose) {
        add(theirs, LedgerLine::Doing, None, false);
    }
    if let Some(doing) = form.text("doing").filter(fits)
        && before.words(&Key::Doing).map(|old| words(&old)) != Some(words(&doing))
    {
        add(
            theirs,
            LedgerLine::Doing,
            Some(doing),
            form.is_secret("doing"),
        );
    }
    match form.text("heading") {
        Some(to) if to.is_empty() => {
            if before.was_shown(&Key::Heading) {
                add(theirs, LedgerLine::Heading, None, false);
            }
        }
        Some(to)
            if fits(&to)
                && before.words(&Key::Heading).map(|old| words(&old)) != Some(words(&to)) =>
        {
            add(
                theirs,
                LedgerLine::Heading,
                Some(to),
                form.is_secret("heading"),
            );
        }
        _ => {}
    }

    let worn = form.list("wears");
    let hidden = form.list("hidden").unwrap_or_default();
    let mut carried = form.list("carries");
    if let Some(carried) = &mut carried {
        carried.retain(|thing| !thing.is_among(&hidden));
    }
    let elsewhere: Vec<Thing> = hidden
        .iter()
        .chain(carried.iter().flatten())
        .chain(others)
        .cloned()
        .collect();
    let touched: Vec<_> = before.touched(read).collect();
    if let Some(mut worn) = worn {
        // First what is gone, so that there is room for what is new.
        let is_bare = worn.is_empty();
        for (one, said, at) in &touched {
            let Some(entry) = before.page.get(&one.key) else {
                continue;
            };
            let Key::Piece(_) = &one.key else {
                continue;
            };
            let old = entry.now.to_string();
            let place = worn.iter().position(|piece| piece.is(said));
            let now = match place.map(|place| worn.remove(place)) {
                Some(piece) if piece.is_off() => Some(OFF.to_owned()),
                Some(Thing {
                    state: Some(state), ..
                }) => Some(state),
                Some(_) if old == OFF => Some(WORN.to_owned()),
                Some(_) => continue,
                None if said.is_among(&elsewhere) => None,
                None => Some(OFF.to_owned()),
            };
            if now.as_deref().map(words) == Some(words(&old))
                || now.as_deref() == Some(WORN) && old != OFF
            {
                continue;
            }
            // Its name can say more than somebody who came later has seen. So it ends,
            // which tells them nothing, and goes on under the word of the messages.
            let line = entry.change.line.clone();
            let is_whole = words(&one.said) == words(&one.thing.name);
            if !is_whole || now.is_none() {
                add(*at, line.clone(), None, false);
            }
            let line = match is_whole {
                true => Some(line),
                false => name_of(&one.said).map(LedgerLine::Piece),
            };
            if let (Some(line), Some(now)) = (line, now.filter(fits)) {
                add(*at, line, Some(now), false);
            }
        }
        compare_clothes(&worn, is_bare, &elsewhere, before, read, &mut add);
    }

    let worn = form.list("wears").unwrap_or_default();
    let is_open = |thing: &Thing| {
        let carried = carried.as_deref().unwrap_or_default();
        let all = [worn.as_slice(), carried, others];
        all.iter().any(|all| thing.is_among(all))
    };
    if let Some(mut left) = carried.clone() {
        // If not everyone there knows what is on the line, what they saw now gets one
        // of its own. On the first it would tell them the rest.
        let carries = Key::from(&LedgerLine::Other(CARRIES.to_owned().into()));
        let is_unknown = before.unseen(&carries).is_some() && !before.was_shown(&carries);
        let also = LedgerLine::Other(ALSO.to_owned().into());
        end_carried(&mut left, &touched, before, &mut add);
        let on_it = before.words(&Key::from(&also)).unwrap_or_default();
        let on_it = things(&on_it);
        let second: Vec<Thing> = left
            .extract_if(.., |thing| is_unknown || thing.is_among(&on_it))
            .collect();
        let first = (!is_unknown).then(|| LedgerLine::Other(CARRIES.to_owned().into()));
        for (line, list) in [(Some(also), second), (first, left)] {
            if let Some(line) = line
                && let Some((at, now)) = compare_list(&list, &line, &|_| false, before, read)
            {
                add(at, line, now, false);
            }
        }
    }
    let line = LedgerLine::Other(HIDDEN.to_owned().into());
    if let Some((at, now)) = compare_list(&hidden, &line, &is_open, before, read) {
        add(at, line, now, true);
    }

    if let Some(hurt) = form
        .text("hurt")
        .map(|hurt| without_healed(&hurt))
        .filter(|hurt| hurt.is_empty() || fits(hurt))
    {
        let wounds = before.page.iter().filter(|(key, _)| match key {
            Key::Other(name) => is_wound(name),
            _ => false,
        });
        let wounds: Vec<_> = wounds.collect();
        let shown = wounds.iter().filter(|(key, _)| before.was_shown(key));
        let shown = shown.map(|(_, entry)| (&entry.change.line, entry.now.to_string()));
        let shown: Vec<_> = shown.collect();
        // As the request had them.
        let old: Vec<&str> = shown.iter().map(|(_, now)| now.as_str()).collect();
        if hurt.is_empty() {
            let healed = read.texts.iter().zip(&read.messages).rev();
            let mut healed = healed.filter(|((_, speaker, text), (_, terms))| {
                is_about_wounds(terms)
                    && (*speaker == Some(whose)
                        || person.is_some_and(|person| is_named(person, text)))
            });
            let healed = healed.next().map(|((at, ..), _)| *at);
            for (line, old) in &shown {
                if let Some(at) = read.naming(&terms([old.as_str()])).or(healed) {
                    add(at, (*line).clone(), None, false);
                }
            }
        } else if words(&old.join(", ")) != words(&hurt) {
            let at = read.naming(&terms([hurt.as_str()])).unwrap_or(theirs);
            let mut shown = shown.iter().map(|(line, _)| (*line).clone());
            // Never on a line that not everyone there knows, or it would be lost.
            let free = [WOUND, INJURY].map(|name| LedgerLine::Other(name.to_owned().into()));
            let is_free = |line: &LedgerLine| {
                let key = Key::from(line);
                wounds.iter().all(|(other, _)| **other != key)
            };
            if let Some(line) = shown.next().or_else(|| free.into_iter().find(is_free)) {
                add(at, line, Some(hurt), form.is_secret("hurt"));
                // All that they have is on that one now.
                for line in shown {
                    add(at, line, None, false);
                }
            }
        }
    }
}

/// What became of the carried things that not everyone there knows of. One that is still
/// there goes out of `carried`, so that nobody is told of it. A list ends once nothing on
/// it is left. Otherwise it stays, because writing down the rest would tell of it.
fn end_carried(
    carried: &mut Vec<Thing>,
    touched: &[(&Touched, Thing, usize)],
    before: &Before,
    add: &mut dyn FnMut(usize, LedgerLine, Option<String>, bool),
) {
    let mut gone: Vec<(&Touched, usize)> = Vec::new();
    for (one, said, at) in touched {
        if matches!(one.key, Key::Piece(_)) {
            continue;
        }
        match carried.iter().position(|thing| thing.is(said)) {
            Some(place)
                if carried[place].state.is_none() || carried[place].state == one.thing.state =>
            {
                carried.remove(place);
            }
            _ => gone.push((one, *at)),
        }
    }
    for name in [CARRIES, ALSO] {
        let line = LedgerLine::Other(name.to_owned().into());
        let key = Key::from(&line);
        let gone = || gone.iter().filter(|(one, _)| one.key == key);
        let Some(last) = gone().map(|(_, at)| *at).max() else {
            continue;
        };
        let all = things(&before.unseen(&key).unwrap_or_default());
        let is_gone = |thing: &Thing| {
            gone().any(|(one, _)| words(&one.thing.written()) == words(&thing.written()))
        };
        // What they hold now goes on the second list, in place of what was there.
        let is_written = name == ALSO && !carried.is_empty();
        if all.iter().all(is_gone) && !is_written {
            add(last, line, None, false);
        }
    }
}

/// `is_bare` if the form says that they wear nothing.
fn compare_clothes(
    worn: &[Thing],
    is_bare: bool,
    elsewhere: &[Thing],
    before: &Before,
    read: &Read,
    add: &mut dyn FnMut(usize, LedgerLine, Option<String>, bool),
) {
    let pieces = before.page.iter().filter_map(|(key, entry)| match key {
        Key::Piece(name) if before.was_shown(key) => Some((entry, Thing::new(name)?)),
        _ => None,
    });
    let mut pieces: Vec<_> = pieces.collect();
    let mut new = Vec::new();
    for piece in worn {
        let same = |(_, old): &(_, Thing)| words(&old.name) == words(&piece.name);
        let at = pieces.iter().position(same);
        let at = at.or_else(|| pieces.iter().position(|(_, old)| old.is(piece)));
        let named = read.naming(&piece.terms);
        let Some(at) = at else {
            new.push((piece, named));
            continue;
        };
        let (entry, _) = pieces.remove(at);
        let old = entry.now.to_string();
        let now = match &piece.state {
            Some(_) if piece.is_off() => OFF.to_owned(),
            Some(state) => state.clone(),
            // It is as it was, unless there is a word about it.
            None if old != OFF && named.is_none() => continue,
            None => WORN.to_owned(),
        };
        if words(&now) != words(&old) && is_line(&now, 1, LEDGER_LIMITS.value as usize) {
            let at = named.unwrap_or(read.last());
            add(at, entry.change.line.clone(), Some(now), false);
        }
    }
    // First what is gone, so that there is room for what is new.
    for (entry, old) in pieces {
        let now = entry.now.to_string();
        if now == OFF {
            continue;
        }
        let named = read.naming(&old.terms);
        // An empty list for somebody who was dressed is no oversight.
        if named.is_none() && !is_bare {
            continue;
        }
        let now = (!old.is_among(elsewhere)).then(|| OFF.to_owned());
        add(
            named.unwrap_or(read.last()),
            entry.change.line.clone(),
            now,
            false,
        );
    }
    for (piece, named) in new {
        let state = piece.state.clone().filter(|_| !piece.is_off());
        let state = state.unwrap_or_else(|| if piece.is_off() { OFF } else { WORN }.to_owned());
        if let Some(name) = name_of(&piece.name)
            && is_line(&state, 1, LEDGER_LIMITS.value as usize)
        {
            let at = named.unwrap_or(read.last());
            add(at, LedgerLine::Piece(name), Some(state), false);
        }
    }
}

/// None if nothing changed. `is_gone` says whether a thing is known to be elsewhere now.
fn compare_list(
    list: &[Thing],
    line: &LedgerLine,
    is_gone: &dyn Fn(&Thing) -> bool,
    before: &Before,
    read: &Read,
) -> Option<(usize, Option<String>)> {
    let key = Key::from(line);
    // What is hidden is told to nobody who does not know it.
    let is_secret = matches!(line, LedgerLine::Other(name) if name.expose() == HIDDEN);
    let old = if is_secret {
        before.unseen(&key)
    } else {
        before.words(&key)
    };
    let old = old.map(|old| things(&old));
    let old = old.unwrap_or_default();
    let mut at = None;
    let mut now: Vec<Thing> = Vec::new();
    let mut change = |named: Option<usize>| at = at.max(Some(named.unwrap_or(read.last())));
    for thing in list {
        let named = read.naming(&thing.terms);
        match old.iter().find(|old| old.is(thing)) {
            // Only told in other words.
            Some(old) if named.is_none() || words(&old.written()) == words(&thing.written()) => {
                now.push(old.clone());
            }
            _ => {
                change(named);
                now.push(thing.clone());
            }
        }
    }
    for thing in old.iter().filter(|old| !old.is_among(list)) {
        let named = read.naming(&thing.terms);
        let is_out = named.is_some() && before.was_shown(&key);
        if is_out || is_gone(thing) {
            change(named);
        } else {
            now.push(thing.clone());
        }
    }
    let at = at?;
    let mut written = String::new();
    let mut seen = BTreeSet::new();
    for thing in now.iter().filter(|thing| seen.insert(words(&thing.name))) {
        let start = if written.is_empty() { "" } else { ", " };
        let whole = [thing.written(), thing.name.clone()];
        let whole = whole.map(|thing| format!("{written}{start}{thing}"));
        // Without where it is, if it does not fit otherwise.
        let fits = |text: &String| is_line(text, 1, LEDGER_LIMITS.value as usize);
        if let Some(longer) = whole.into_iter().find(fits) {
            written = longer;
        }
    }
    Some((at, (!written.is_empty()).then_some(written)))
}
