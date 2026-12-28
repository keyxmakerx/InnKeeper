//! Whether a message says that somebody gives a thing away.
//!
//! Small models note who has a thing now and forget who had it. The words settle it,
//! in English only. If anything about them is in doubt, the answer is no: a thing that
//! two people seem to have is better than one that is taken from its owner.

use super::LedgerPerson;
use crate::memory::text::{short_name, words};

/// Whoever does this to a thing has it no longer.
const GIVES: [&str; 6] = ["give", "hand", "lend", "return", "gave", "lent"];
/// Only with where it goes, as in "passes it on" or "throws it to Tam".
const SENDS: [&str; 5] = ["pass", "throw", "toss", "threw", "slide"];
/// Only onto somebody else, as in "puts it into Tam's hand".
const PUTS: [&str; 13] = [
    "put", "place", "lay", "laid", "hang", "hung", "wrap", "drape", "tie", "slip", "press", "set",
    "drop",
];
const TAKES: [&str; 8] = [
    "take", "took", "borrow", "grab", "snatch", "keep", "kept", "get",
];
/// Then it did not happen, or not for certain.
const DOUBTS: [&str; 32] = [
    "not",
    "t",
    "never",
    "nearly",
    "almost",
    "refuse",
    "refuses",
    "refused",
    "want",
    "wants",
    "wanted",
    "would",
    "could",
    "should",
    "will",
    "may",
    "might",
    "if",
    "try",
    "tries",
    "tried",
    "offer",
    "offers",
    "offered",
    "pretends",
    "pretended",
    "remembers",
    "imagines",
    "instead",
    "without",
    "before",
    "when",
];
const PARTS: [&str; 16] = [
    "hand",
    "hands",
    "palm",
    "finger",
    "fingers",
    "head",
    "shoulders",
    "shoulder",
    "neck",
    "arm",
    "arms",
    "lap",
    "wrist",
    "ears",
    "pocket",
    "bag",
];

/// One message, and who wrote it.
pub(super) struct Told<'a> {
    pub speaker: Option<&'a LedgerPerson>,
    pub text: &'a str,
}

/// "gives" and "gave" are one of these, and "give" only if the writer does it.
fn is_one(word: &str, all: &[&str], by_writer: bool) -> bool {
    all.iter().any(|verb| {
        let is_past = ["gave", "lent", "threw", "laid", "hung", "took", "kept"].contains(verb);
        let ending = word.strip_prefix(verb);
        match ending {
            Some("") => is_past || by_writer || *verb == "put" || *verb == "set",
            Some("s" | "es" | "ed" | "d" | "ped") => true,
            // "ties" and "tied" begin with "tie", "carries" with none of them.
            _ => false,
        }
    })
}

/// What people do, without what they say. What follows an open quotation mark is left out.
fn deeds(text: &str) -> Vec<Vec<String>> {
    let mut is_speech = false;
    let told: String = text
        .chars()
        .map(|c| {
            match c {
                '"' => is_speech = !is_speech,
                '“' | '„' | '«' => is_speech = true,
                '”' | '»' => is_speech = false,
                _ if !is_speech => return c,
                _ => {}
            }
            ' '
        })
        .collect();
    let sentences = told.split(['.', '!', '?', ';', '\n', '…']);
    let sentences = sentences.map(|one| words(one).split(' ').map(str::to_owned).collect());
    sentences
        .filter(|one: &Vec<String>| one.iter().any(|word| !word.is_empty()))
        .collect()
}

/// Where somebody is named in it.
fn places(person: &LedgerPerson, sentence: &[String]) -> Vec<usize> {
    let names = std::iter::once(&person.name).chain(&person.other_names);
    let names = names.flat_map(|name| short_name(name).into_iter().chain([words(name)]));
    let names: Vec<String> = names.filter(|name| !name.is_empty()).collect();
    let is_at = |at: &usize| {
        let mut names = names.iter();
        names.any(|name| {
            let name = name.split(' ');
            name.enumerate()
                .all(|(n, word)| sentence.get(at + n).is_some_and(|other| other == word))
        })
    };
    (0..sentence.len()).filter(is_at).collect()
}

/// The message in which this person gave the thing away, if nothing else is told of
/// the two after that.
/// `is_worn` asks for more, because two people can wear the same kind of coat.
pub(super) fn gave_away(
    whose: &LedgerPerson,
    thing: &str,
    is_worn: bool,
    people: &[LedgerPerson],
    messages: &[Told],
) -> Option<usize> {
    let thing = words(thing);
    let noun = thing
        .split(' ')
        .next_back()
        .filter(|noun| !noun.is_empty())?;
    for (n, told) in messages.iter().enumerate().rev() {
        let deeds = deeds(told.text);
        let is_theirs = told.speaker.is_some_and(|speaker| speaker.id == whose.id);
        let is_in = is_theirs || deeds.iter().any(|one| !places(whose, one).is_empty());
        let has_noun = |one: &Vec<String>| one.iter().any(|word| word == noun);
        if !is_in || !deeds.iter().any(has_noun) {
            continue;
        }
        for (at, sentence) in deeds.iter().enumerate().rev() {
            let is_named_before = deeds[..=at].iter().any(has_noun);
            let Some(verb) = sentence.iter().enumerate().rposition(|(at, word)| {
                let by_writer = sentence[..at].iter().any(|word| word == "i");
                is_one(word, &GIVES, by_writer)
                    || is_one(word, &SENDS, by_writer)
                    || is_one(word, &PUTS, by_writer)
                    || is_one(word, &TAKES, by_writer)
            }) else {
                continue;
            };
            if !is_named_before {
                continue;
            }
            // The last thing that is done with it counts, and nothing before that.
            return Deed {
                whose,
                noun,
                people,
                told,
                earlier: &deeds[..at],
                sentence,
                verb,
            }
            .gives(is_worn)
            .then_some(n);
        }
    }
    None
}

struct Deed<'a> {
    whose: &'a LedgerPerson,
    noun: &'a str,
    people: &'a [LedgerPerson],
    told: &'a Told<'a>,
    earlier: &'a [Vec<String>],
    sentence: &'a [String],
    verb: usize,
}

impl Deed<'_> {
    fn has(&self, all: &[&str]) -> bool {
        self.sentence
            .iter()
            .any(|word| all.contains(&word.as_str()))
    }

    fn gives(&self, is_worn: bool) -> bool {
        let Self {
            whose,
            noun,
            people,
            sentence,
            verb,
            ..
        } = *self;
        let (front, rest) = (&sentence[..verb], &sentence[verb + 1..]);
        let by_writer = front.iter().any(|word| word == "i");
        let word = sentence[verb].as_str();
        if self.has(&DOUBTS) {
            return false;
        }
        // "Tam's hands" do nothing here.
        let last = front.last().map_or("", String::as_str);
        if [
            "s", "his", "her", "their", "my", "your", "the", "a", "both", "with", "in", "to",
        ]
        .contains(&last)
        {
            return false;
        }
        // "it", and what is a new thing in place of this one.
        let object = rest.iter().position(|word| word == noun);
        let Some(object) = object.or_else(|| rest.iter().position(|word| word == "it")) else {
            return false;
        };
        let after = &rest[object + 1..];
        if after
            .first()
            .is_some_and(|word| word == "a" || word == "an")
        {
            return false;
        }
        const NEW: [&str; 8] = [
            "a", "an", "another", "spare", "second", "extra", "new", "other",
        ];
        let mut named = self.earlier.iter().map(Vec::as_slice).chain([sentence]);
        let is_new = |one: &[String]| {
            let mut nouns = (0..one.len()).filter(|at| one[*at] == noun);
            nouns.any(|at| {
                let before = &one[at.saturating_sub(3)..at];
                before.iter().any(|word| NEW.contains(&word.as_str()))
            })
        };
        if named.any(is_new) {
            return false;
        }
        if is_one(word, &TAKES, by_writer) {
            // Taken from them.
            let from = after.iter().position(|word| word == "from");
            return from.is_some_and(|from| places(whose, after).contains(&(from + 1))) && !is_worn;
        }
        if self
            .giver(by_writer)
            .is_none_or(|giver| giver.id != whose.id)
        {
            return false;
        }
        let is_said = |all: &[&str]| rest.iter().any(|word| all.contains(&word.as_str()));
        let mut others = people.iter().filter(|person| person.id != whose.id);
        let is_other_named = others.any(|person| !places(person, rest).is_empty());
        let reaches = if is_one(word, &GIVES, by_writer) {
            is_other_named || is_said(&["to", "back", "over", "him", "her", "them", "me", "you"])
        } else if is_one(word, &SENDS, by_writer) {
            is_said(&["to", "on", "over", "back"])
        } else {
            self.is_put_on_another(rest, by_writer)
        };
        reaches && (!is_worn || self.is_off(by_writer))
    }

    /// Who does it, if there is only one that it can be.
    fn giver(&self, by_writer: bool) -> Option<&LedgerPerson> {
        let front = &self.sentence[..self.verb];
        let named = |one: &[String]| -> Vec<&LedgerPerson> {
            let people = self.people.iter();
            people
                .filter(|person| !places(person, one).is_empty())
                .collect()
        };
        let mut all = named(front);
        if by_writer {
            all.extend(self.told.speaker);
        } else if all.is_empty() {
            all.extend(self.told.speaker);
            all.extend(self.earlier.iter().flat_map(|one| named(one)));
        }
        let first = *all.first()?;
        all.iter()
            .all(|person| person.id == first.id)
            .then_some(first)
    }

    /// "on Tam's head", "around Tam", and "around her shoulders" if the writer does it.
    fn is_put_on_another(&self, rest: &[String], by_writer: bool) -> bool {
        const WHERE: [&str; 7] = ["on", "onto", "around", "over", "into", "in", "round"];
        let mut others = self.people.iter().filter(|one| one.id != self.whose.id);
        others.any(|person| {
            let mut places = places(person, rest).into_iter();
            places.any(|at| at > 0 && WHERE.contains(&rest[at - 1].as_str()))
        }) || by_writer
            && rest.windows(3).any(|three| {
                WHERE.contains(&three[0].as_str())
                    && ["his", "her", "their", "your"].contains(&three[1].as_str())
                    && PARTS.contains(&three[2].as_str())
            })
    }

    /// Whether it is the piece that they wore, and not another one of its kind.
    fn is_off(&self, by_writer: bool) -> bool {
        let said = self.earlier.iter().flatten().chain(self.sentence);
        let said: Vec<&str> = said.map(String::as_str).collect();
        let has = |word: &str| said.contains(&word);
        let is_own = |owner: &str| {
            let mut nouns = (0..said.len()).filter(|at| said[*at] == self.noun);
            nouns.any(|at| said[at.saturating_sub(3)..at].contains(&owner))
        };
        ["off", "unwinds", "unties", "unwound", "untied"]
            .iter()
            .any(|word| has(word))
            || by_writer && is_own("my")
            || has("back") && is_own("the")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn people() -> Vec<LedgerPerson> {
        let people = ["Robin Lind", "Tam Oster", "Ottoline Vane", "Caspar Brand"];
        let people = people.iter().zip(1..);
        let people = people.map(|(name, id)| LedgerPerson {
            id: Uuid::from_u128(id),
            name: (*name).to_owned(),
            other_names: Vec::new(),
            nicknames: Vec::new(),
            importance: Default::default(),
            by_player: false,
        });
        people.collect()
    }

    /// Each message begins with the first letter of whoever wrote it.
    fn gave(who: &str, thing: &str, is_worn: bool, messages: &[&str]) -> bool {
        let people = people();
        let find = |name: &str| people.iter().find(|one| one.name.starts_with(name));
        let messages = messages.iter().map(|text| {
            let (speaker, text) = text.split_once(": ").unwrap();
            Told {
                speaker: find(speaker),
                text,
            }
        });
        let messages: Vec<_> = messages.collect();
        gave_away(find(who).unwrap(), thing, is_worn, &people, &messages).is_some()
    }

    #[test]
    fn a_thing_is_given_away_only_in_plain_words() {
        for (who, thing, is_worn, text) in [
            (
                "C",
                "folding knife",
                false,
                "C: Caspar gives Robin his folding knife. \"Bring it back.\"",
            ),
            (
                "R",
                "folding knife",
                false,
                "R: I cut the bread, and I pass the folding knife on to Ottoline.",
            ),
            (
                "O",
                "knife",
                false,
                "O: Ottoline peels her apple, wipes the blade and gives the folding knife back to Caspar.",
            ),
            (
                "R",
                "blue cap",
                true,
                "R: I take off my blue cap and put it on Tam's head.",
            ),
            (
                "T",
                "blue cap",
                true,
                "T: Tam takes the blue cap off again and hands it back. \"No.\"",
            ),
            (
                "R",
                "yellow coat",
                true,
                "R: I take my yellow coat off and hang it around Ottoline's shoulders.",
            ),
            (
                "O",
                "yellow coat",
                true,
                "O: Ottoline gives the yellow coat back to Robin.",
            ),
            (
                "R",
                "yellow coat",
                true,
                "R: I put the yellow coat on. Then a gust of rain comes, so I take it off once more and give it back to her.",
            ),
            (
                "T",
                "silver ring",
                false,
                "T: Tam looks at the ring and puts it into Robin's hand.",
            ),
            ("T", "ring", false, "R: I take the ring from Tam."),
            (
                "T",
                "red scarf",
                true,
                "T: Tam unwinds the red scarf and gave it back.",
            ),
            ("T", "ring", false, "T: He gave the ring to Ottoline."),
        ] {
            assert!(gave(who, thing, is_worn, &[text]), "{text}");
        }
    }

    #[test]
    fn in_doubt_a_thing_stays() {
        for (who, thing, is_worn, text) in [
            // Another one of the same kind.
            (
                "T",
                "black coat",
                true,
                "T: Tam takes a black coat from the hook and gives it to Ottoline.",
            ),
            (
                "T",
                "black coat",
                true,
                "T: Tam gives Ottoline her black coat.",
            ),
            (
                "T",
                "black coat",
                true,
                "T: Tam helps Ottoline into her black coat.",
            ),
            (
                "T",
                "coat",
                true,
                "T: Tam puts his coat on beside Ottoline.",
            ),
            ("T", "knife", false, "T: Tam gives Ottoline a knife."),
            (
                "T",
                "knife",
                false,
                "O: Ottoline takes a knife like the one that Tam has.",
            ),
            // It did not happen, or not to this thing.
            (
                "T",
                "knife",
                false,
                "T: Tam does not give the knife to Ottoline.",
            ),
            (
                "T",
                "knife",
                false,
                "T: Tam wants to give the knife to Ottoline.",
            ),
            ("T", "knife", false, "T: \"I give you my knife,\" says Tam."),
            ("T", "knife", false, "T: Tam gives the knife a look."),
            (
                "T",
                "knife",
                false,
                "T: Tam wipes the knife and gives Ottoline a nod.",
            ),
            (
                "T",
                "knife",
                false,
                "T: Tam's hands close around the knife.",
            ),
            ("T", "ring", false, "T: Tam puts the ring on his finger."),
            ("T", "ring", false, "T: Tam puts the ring into his pocket."),
            (
                "T",
                "ring",
                false,
                "T: Tam gives the ring to Ottoline, then takes it back.",
            ),
            // Somebody else does it, or it is not clear who.
            ("O", "ring", false, "T: Tam gives the ring to Ottoline."),
            (
                "T",
                "ring",
                false,
                "T: Tam watches Ottoline give the ring to Caspar.",
            ),
            (
                "T",
                "ring",
                false,
                "T: Ottoline laughs. She gives the ring to Caspar.",
            ),
        ] {
            assert!(!gave(who, thing, is_worn, &[text]), "{text}");
        }
    }

    #[test]
    fn the_last_word_on_a_thing_counts() {
        let ring = [
            "R: I pick up the silver ring and give it to her.",
            "O: \"It is not mine.\" Ottoline gives the silver ring to Caspar.",
            "C: \"Nor mine!\" Caspar throws it to Tam.",
            "T: Tam looks at the ring and puts it into Robin's hand.",
        ];
        assert!(gave("T", "silver ring", false, &ring));
        assert!(gave("O", "silver ring", false, &ring));
        assert!(!gave("R", "silver ring", false, &ring));
    }
}
