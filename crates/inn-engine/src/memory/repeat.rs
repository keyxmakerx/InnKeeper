//! Whether a new memory only says again what another one says. Small models copy the
//! memories that they were shown back into their answer under a new title.
//!
//! A double costs a few tokens and a lost fact is gone, so whatever may be new counts
//! as new.

use std::collections::HashSet;

use super::recall::root;
use super::text::words;

/// Words that never make a difference between two facts. The others do, small as they
/// are: somebody who was the captain may not be it now.
const NO_MATTER: &str = "a an and at by for from he her his in it its of on she that the their \
    they this to which who with";
/// Words that English cannot do without, and that other languages hardly have.
const ENGLISH: &str = "and from her his of she that the their they was with";
/// They make up a tenth or more of the words of an English memory.
const ENOUGH_ENGLISH: usize = 12;
const NOT: &str = "any barely cannot except hardly instead longer neither never no nobody none nor \
    not nothing nowhere only refused refuses stopped stops unless until without";
/// With one of these, the older one may only say that somebody thinks, wants or says so.
const PERHAPS: &str = "almost asked asks believed believes claimed claims could dreamed dreams \
    dreamt feared fears hoped hopes if imagined imagines intends lie lied lies may maybe might \
    nearly offered offers ordered orders perhaps planned plans pretended pretends promised \
    promises rumor rumour rumours said says seemed seems should suspected suspects thinks \
    thought threatened threatens told tried tries wanted wants will wished wishes would";

/// Whether `new` says nothing that is not in `old` as well. `names` are those of the
/// pieces of the story, and `others` texts in the same language.
pub(super) fn says_nothing_new<'a>(
    new: &str,
    old: &str,
    names: impl IntoIterator<Item = &'a str>,
    others: &str,
) -> bool {
    let (small, small_old) = (words(new), words(old));
    let marked = marked(new);
    // "It broke." says something else of each thing.
    if marked.is_empty() {
        return false;
    }
    if small == small_old {
        return true;
    }
    let within = |text: &str, part: &str| format!(" {text} ").contains(&format!(" {part} "));
    if !is_english(others) {
        return false;
    }
    // With a "not" in it, the order of the words can be the whole difference.
    if denies(new) || denies(old) {
        return within(&small_old, &small);
    }
    let has: HashSet<&str> = small_old.split(' ').map(root).collect();
    let matters = |word: &&str| !NO_MATTER.split_whitespace().any(|one| one == *word);
    if !small
        .split(' ')
        .filter(matters)
        .all(|word| has.contains(root(word)))
    {
        return false;
    }
    let mut perhaps = PERHAPS.split_whitespace();
    if perhaps.any(|word| within(&small_old, word) && !within(&small, word)) {
        return false;
    }
    let mut names = names.into_iter().map(words);
    if names.any(|name| within(&small, &name) && !within(&small_old, &name)) {
        return false;
    }
    // Who does what to whom: names and numbers have to come in the same order.
    let mut order = small_old.split(' ');
    marked.iter().all(|word| order.any(|old| old == *word))
}

/// The names and numbers in it, and whatever else is written large.
fn marked(text: &str) -> Vec<String> {
    let parts = text.split(|c: char| !c.is_alphanumeric());
    let is_marked = |part: &&str| {
        part.starts_with(|c: char| c.is_uppercase() || c.is_numeric())
            && !NO_MATTER
                .split_whitespace()
                .any(|one| one == part.to_lowercase())
    };
    parts.filter(is_marked).map(str::to_lowercase).collect()
}

fn denies(text: &str) -> bool {
    let text = text.to_lowercase().replace('’', "'");
    text.contains("n't")
        || words(&text)
            .split(' ')
            .any(|word| NOT.split_whitespace().any(|not| not == word))
}

fn is_english(text: &str) -> bool {
    let text = words(text);
    let all = text.split(' ').count();
    let telling = text.split(' ').filter(|word| {
        let mut english = ENGLISH.split_whitespace();
        english.any(|one| one == *word)
    });
    telling.count() * ENOUGH_ENGLISH >= all
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: &str = "Mara gave Teodor the silver key to the cellar on the third evening, \
        and he keeps it in his boot.";

    fn is_old(new: &str, old: &str) -> bool {
        says_nothing_new(new, old, ["Mara Venn", "Teodor", "grey den"], old)
    }

    #[test]
    fn what_is_said_again_is_not_new() {
        for new in [
            OLD,
            "Mara gave Teodor the silver key.",
            "MARA gave Teodor a silver key on the third evening",
            "Teodor keeps the key in his boot.",
        ] {
            assert!(is_old(new, OLD), "{new}");
        }
        let not = "Mara does not trust Teodor, and she trusts Ilse with the key.";
        assert!(is_old("Mara does not trust Teodor.", not));
        assert!(!is_old("She trusts Teodor with the key.", not));
        assert!(!is_old("Mara trusts Teodor and not Ilse.", not));
    }

    #[test]
    fn whatever_may_be_new_counts_as_new() {
        for new in [
            "Mara gave Teodor the silver key to the attic.",
            "Teodor gave Mara the silver key.",
            "Mara gave Ilse the silver key.",
            "Mara gave Teodor the silver key on the fourth evening.",
            "Mara gave Teodor 2 silver keys.",
            "Teodor kept the silver key in his boot until the evening.",
            "Teodor no longer keeps the silver key in his boot.",
            "Teodor doesn’t keep the key in his boot.",
            "Mara will give Teodor the silver key.",
            "He keeps it in his boot.",
            "",
        ] {
            assert!(!is_old(new, OLD), "{new}");
        }
        for old in [
            "Teodor believes that the duke of the harbour is dead.",
            "It is a lie that the duke of the harbour is dead.",
        ] {
            assert!(!is_old("The duke of the harbour is dead.", old));
        }
        // Small words can be a change, and so can who is meant.
        assert!(!is_old(
            "Mara was the captain of the watch.",
            "Mara is the captain of the watch."
        ));
        assert!(!is_old(
            "Mara owes Teodor 5 coins, and she knows of the debt.",
            "Teodor owes Mara 5 coins, and she knows of the debt."
        ));
        assert!(!is_old(
            "The den in the grey den is hers.",
            "The den in the hill is hers, and it is grey."
        ));
    }

    #[test]
    fn in_a_language_without_known_words_only_the_same_is_old() {
        let old = "Mara gab Teodor den silbernen Schlüssel, und er versteckt ihn im Stiefel.";
        assert!(is_old(&old.to_uppercase(), old));
        assert!(!is_old("Mara gab Teodor den silbernen Schlüssel.", old));
        assert!(!is_old("森の中で待つ。", "森の中で待つ。"));
        assert!(!is_old("森の中で", "森の中で待つ。"));
    }
}
