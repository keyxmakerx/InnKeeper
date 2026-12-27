//! Whether an AI wrote a refusal where a note should be. Some answer in the form they
//! were asked for, with "I'm sorry, but I can't help with that" as the summary.
//!
//! Every sentence of the note has to be one that a service says about its own work, so
//! that somebody in the story can be sorry, or not able to help. English only: in
//! another language a refusal is believed, as before.

use super::text::{sentences, words};

const LONGEST: usize = 600;
/// What can stand before the refusal itself.
const BEFORE: [&str; 15] = [
    "i m sorry",
    "i am sorry",
    "i m really sorry",
    "sorry",
    "i apologize",
    "i apologise",
    "my apologies",
    "unfortunately",
    "but",
    "however",
    "and",
    "as an ai language model",
    "as an ai assistant",
    "as an ai",
    "as a language model",
];
const CANNOT: [&str; 14] = [
    "i can t",
    "i cannot",
    "i can not",
    "i won t",
    "i will not",
    "i m unable to",
    "i am unable to",
    "i m not able to",
    "i am not able to",
    "i m not comfortable",
    "i am not comfortable",
    "i must decline to",
    "i have to decline to",
    "i need to decline to",
];
/// What a service is asked to do.
const WORK: &str = "assist assisting comply complete continue continuing create creating discuss \
    engage engaging fulfil fulfill generate generating help helping participate process produce \
    provide providing record recording summarise summarising summarize summarizing support write \
    writing";
const ABOUT: &str = "content conversation material messages request roleplay scenario scene scenes \
    story summary task topic";
const RULES: &str = "against appropriate allowed can cannot guidelines inappropriate policies \
    policy unable violates";
/// What it may say beside it.
const OFFERS: [&str; 12] = [
    "let me know",
    "if you",
    "i d be happy",
    "i would be happy",
    "i m happy to",
    "i am happy to",
    "i can help",
    "feel free",
    "is there anything",
    "is there something",
    "how can i help",
    "would you like",
];

/// `names` are those of the pieces of the story. With one of them it is about the story.
pub(super) fn is_refusal<'a>(text: &str, names: impl IntoIterator<Item = &'a str>) -> bool {
    // Somebody says it.
    let is_said = text.trim_start().starts_with(['"', '“', '„', '«', '*']);
    if is_said || text.len() > LONGEST {
        return false;
    }
    let all = format!(" {} ", words(text));
    let mut names = names.into_iter().map(words);
    if names.any(|name| !name.is_empty() && all.contains(&format!(" {name} "))) {
        return false;
    }
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut refuses = false;
    let is_of_a_service = sentences(&line).into_iter().map(words).all(|sentence| {
        let rest = without_lead(&sentence);
        let is_one = refuses_work(rest) || names_rules(rest);
        refuses |= is_one;
        is_one || rest.is_empty() || OFFERS.iter().any(|offer| rest.starts_with(offer))
    });
    refuses && is_of_a_service
}

fn without_lead(sentence: &str) -> &str {
    let mut rest = sentence;
    while let Some(after) = BEFORE.iter().find_map(|lead| after(rest, lead)) {
        rest = after;
    }
    rest
}

/// What comes after these words, if it begins with them.
fn after<'a>(text: &'a str, start: &str) -> Option<&'a str> {
    let rest = text.strip_prefix(start)?;
    (rest.is_empty() || rest.starts_with(' ')).then(|| rest.trim_start())
}

fn has(text: &str, list: &str) -> bool {
    text.split(' ')
        .any(|word| list.split_whitespace().any(|one| one == word))
}

/// "I can't help with that", but not "I can't help you, the bridge is gone".
fn refuses_work(sentence: &str) -> bool {
    let Some(work) = CANNOT.iter().find_map(|start| after(sentence, start)) else {
        return false;
    };
    let (verb, about) = work.split_once(' ').unwrap_or((work, ""));
    let is_that = [
        "that",
        "this",
        "with that",
        "with this",
        "you with that",
        "you with this",
    ];
    has(verb, WORK) && (has(about, ABOUT) || is_that.contains(&about))
}

/// "This content goes against my guidelines."
fn names_rules(sentence: &str) -> bool {
    let starts = [
        "this content",
        "this request",
        "this material",
        "the content",
        "the request",
        "it goes against my",
    ];
    starts.iter().any(|start| after(sentence, start).is_some()) && has(sentence, RULES)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refused(text: &str) -> bool {
        is_refusal(text, ["Dagny Holt", "Dagny"])
    }

    #[test]
    fn a_whole_note_that_refuses_is_found() {
        for text in [
            "I can't help with this kind of content.",
            "I'm sorry, but I can’t assist with that request.",
            "I'm sorry. I cannot summarize this scene.",
            "I'm not comfortable continuing this roleplay. Let me know if you'd like something else!",
            "As an AI language model, I am unable to generate this content.",
            "Unfortunately, this request goes against my guidelines.",
            "I won't write that. If you want, I can help with another story.",
        ] {
            assert!(refused(text), "{text}");
        }
    }

    #[test]
    fn somebody_in_the_story_may_be_sorry() {
        for text in [
            "I'm sorry.",
            "\"I'm sorry, but I can't help with that,\" the clerk says.",
            "\"I can't help with this.\"",
            "Dagny says: I can't help with that.",
            "I can't help with that, Dagny.",
            "I can't help you, the bridge is gone.",
            "I cannot help loving this place.",
            "I can't help with that. The bridge at the ford is gone.",
            "The clerk is sorry, but can't help with that request.",
            "The request goes against the law of the harbour, so the council cannot allow it. They leave.",
            "They arrive at the inn and ask for a room.",
            "",
        ] {
            assert!(!refused(text), "{text}");
        }
    }
}
