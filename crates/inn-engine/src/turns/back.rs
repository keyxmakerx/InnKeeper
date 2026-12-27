//! Whether the user asks back for something that was said or given before.
//!
//! Only then is a character told that "I don't remember" is a good answer. Told it with
//! every reply, they forgot their own names and lives too, and what they make up about
//! these is how a story grows. It knows English only.

/// What can stand between "you" and what they did.
const BETWEEN: [&str; 8] = [
    "just", "already", "really", "actually", "once", "had", "have", "ever",
];
const SAY: [&str; 2] = ["say", "mention"];
const SAID: [&str; 2] = ["said", "mentioned"];
/// These count only if it was the user who was told or given something.
const TELL: [&str; 7] = ["tell", "give", "show", "read", "promise", "send", "call"];
const TOLD: [&str; 7] = [
    "told", "gave", "showed", "read", "promised", "sent", "called",
];
/// What can stand between "gave" and "me".
const IT: [&str; 6] = ["it", "that", "them", "this", "out", "to"];
const US: [&str; 2] = ["me", "us"];
const ENDS: [char; 9] = [
    '.', '!', '?', '\n', '"', '\u{201c}', '\u{201d}', '\u{ab}', '\u{bb}',
];

pub(crate) fn asks_back(message: &str) -> bool {
    let text = message.to_lowercase().replace('\u{2019}', "'");
    let mut parts = text.split_inclusive(ENDS);
    parts.any(|part| part.ends_with('?') && is_back(part))
}

fn is_back(question: &str) -> bool {
    let words = question.split(|c: char| !(c.is_alphanumeric() || c == '\''));
    let words: Vec<&str> = words.filter(|word| !word.is_empty()).collect();
    // Why somebody said something is asked about them, and "What did you say?" by
    // somebody who hasn't heard it.
    if words.contains(&"why") || words.ends_with(&["what", "did", "you", "say"]) {
        return false;
    }
    // "What was his name again?", but not "What is it like to be home again?"
    let was = |word: &str| matches!(word, "was" | "were" | "is" | "what's" | "who's");
    let is_again =
        words.len() <= 7 && words.last() == Some(&"again") && words.iter().any(|word| was(word));
    is_again
        || (0..words.len()).any(|at| {
            matches!(words[at], "you" | "you'd" | "you've")
                && has_told(&words[..at], &words[at + 1..])
        })
}

fn has_told(before: &[&str], after: &[&str]) -> bool {
    let skipped = after.iter().take_while(|word| BETWEEN.contains(word));
    let Some((did, rest)) = after[skipped.count()..].split_first() else {
        return false;
    };
    let is_asked = matches!(before.last(), Some(&("did" | "didn't")));
    let (say, tell) = if is_asked { (SAY, TELL) } else { (SAID, TOLD) };
    let between = rest.iter().take_while(|word| IT.contains(word)).count();
    let to_us = rest.get(between).is_some_and(|word| US.contains(word));
    // "What did you say to your mother?" is about them.
    let to_others = rest.first() == Some(&"to") && !to_us;
    (say.contains(did) && !to_others) || (tell.contains(did) && to_us)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asking_back_is_known_by_its_words() {
        for text in [
            "Rosa, which day did you say the plumber comes?",
            "*I look up.* \"How much did you say?\" I wait.",
            "What time did you just tell me the doctor is coming?",
            "What was the password you gave me earlier?",
            "What was the number that you\u{2019}d read out to me? I lost it.",
            "What was the film you told me about?",
            "Who was the man you mentioned?",
            "You said it was on Friday, didn't you?",
            "Didn't you promise me a book?",
            "What was his name again?",
            "What's your sister called again?",
        ] {
            assert!(asks_back(text), "{text}");
        }
    }

    #[test]
    fn a_question_about_them_or_the_world_does_not_ask_back() {
        for text in [
            "Tell me about your sister.",
            "Did you tell your sister about us?",
            "What did your mother say to that?",
            "What did you say to your mother?",
            "What did you say to that?",
            "What did you say?",
            "Why did you say that?",
            "Why didn't you tell me?",
            "How old are you?",
            "What is your sister called?",
            "What did you want to be when you were little?",
            "What does a room cost?",
            "When will I see you again?",
            "What is it like to be back at home again?",
            "Can you tell me when the market opens?",
            "Could you give me the salt?",
            "You told me about the mill. How long have you been here?",
            "You said it was Friday.",
        ] {
            assert!(!asks_back(text), "{text}");
        }
    }
}
