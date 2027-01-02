//! Takes out of a reply, while it streams, a line in which the AI has copied what the user
//! set for close moments. Small models do so now and then: "[Ivo calls Sam sparrow]".
//!
//! Only a whole line goes, and only if it is a note: in square brackets, or with the name of
//! a field in front, as it was sent. In the story itself the same words stay.

use crate::Roleplay;

/// Letters that are held back at most.
const MOST_HELD: usize = 600;
/// So many of the words of one of them make a note of it.
const MOST_OF_IT: f32 = 0.7;

#[derive(Clone)]
pub(crate) struct Copied {
    /// Each line that may have been sent, as it stood there in small letters.
    lines: Vec<String>,
    /// What stands in front of the colon in them.
    names: Vec<String>,
    held: String,
    /// Whether what is held begins a line.
    fresh: bool,
}

impl Copied {
    pub(crate) fn new(scene: &Roleplay) -> Self {
        let here = scene.close.iter();
        let lines = here.clone().flat_map(|here| &here.lines);
        let themes = here.flat_map(|here| &here.themes);
        let macros = scene.macros("");
        let named = lines.clone().map(|line| line.name.trim().to_lowercase());
        let mut names: Vec<String> = named.filter(|name| !name.is_empty()).collect();
        // Somebody's own name in front says who speaks.
        let who = || (scene.cast.iter()).map(|one| one.name().trim().to_lowercase());
        names.retain(|name| who().all(|one| one != *name));
        let lines = (lines.map(|line| &line.text)).chain(themes.map(|theme| &theme.text));
        Self {
            lines: lines
                .map(|text| macros.expand(text).to_lowercase())
                .collect(),
            names,
            held: String::new(),
            fresh: true,
        }
    }

    /// Takes the next piece and returns what is part of the story for sure.
    pub(crate) fn push(&mut self, piece: &str) -> String {
        if self.lines.is_empty() {
            return piece.to_owned();
        }
        self.held.push_str(piece);
        let mut story = String::new();
        while let Some(end) = self.held.find('\n') {
            let rest = self.held.split_off(end + 1);
            let line = std::mem::replace(&mut self.held, rest);
            if !(self.fresh && self.is_note(&line)) {
                story.push_str(&line);
            }
            self.fresh = true;
        }
        if !(self.fresh && self.may_be_note()) {
            self.fresh &= self.held.is_empty();
            story.push_str(&std::mem::take(&mut self.held));
        }
        story
    }

    /// What was still held when the reply ended.
    pub(crate) fn finish(&mut self) -> String {
        let held = std::mem::take(&mut self.held);
        match self.fresh && self.is_note(&held) {
            true => String::new(),
            false => held,
        }
    }

    fn may_be_note(&self) -> bool {
        let small = bare(&self.held);
        self.held.len() <= MOST_HELD
            && (small.is_empty()
                || small.starts_with('[')
                || (self.names.iter())
                    .any(|name| name.starts_with(&*small) || has_in_front(&small, name)))
    }

    fn is_note(&self, line: &str) -> bool {
        let small = bare(line);
        let holds = |text: &String| {
            let words = |text: &str| -> Vec<String> {
                let words = text.split(|c: char| !c.is_alphanumeric());
                let words = words.filter(|word| !word.is_empty());
                words.map(str::to_owned).collect()
            };
            let (sent, here) = (words(text), words(&small));
            let kept = sent.iter().filter(|word| here.contains(word)).count();
            !sent.is_empty() && kept as f32 >= MOST_OF_IT * sent.len() as f32
        };
        let is_marked =
            small.starts_with('[') || self.names.iter().any(|name| has_in_front(&small, name));
        is_marked && self.lines.iter().any(holds)
    }
}

/// Without what a list or a stress puts in front.
fn bare(line: &str) -> String {
    let line = line.trim_start_matches(|c: char| c.is_whitespace() || "-*•_(".contains(c));
    line.to_lowercase()
}

fn has_in_front(line: &str, name: &str) -> bool {
    (line.strip_prefix(name))
        .is_some_and(|rest| rest.trim_start_matches(['*', '_', ' ']).starts_with(':'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::story::{CloseHere, CloseLine, HereTheme};
    use crate::testing::scene;
    use inn_protocol::CloseWhen;

    fn read(reply: &str, size: usize) -> String {
        let mut scene = scene(&["Ivo"]);
        scene.close = Some(CloseHere {
            lines: vec![
                CloseLine {
                    name: "Pet name".into(),
                    text: "Ivo calls {{user}} \"sparrow\"".into(),
                    when: CloseWhen::WhileClose,
                    every_time: false,
                },
                CloseLine {
                    name: "Ivo".into(),
                    text: "Careful. Asks before he comes closer.".into(),
                    when: CloseWhen::WhileClose,
                    every_time: true,
                },
            ],
            themes: vec![HereTheme {
                text: "a game with rules, such as a dare or a bet".into(),
                often: true,
            }],
            ..Default::default()
        });
        let mut copied = Copied::new(&scene);
        let letters: Vec<char> = reply.chars().collect();
        let mut story = String::new();
        for piece in letters.chunks(size) {
            story += &copied.push(&piece.iter().collect::<String>());
        }
        story + &copied.finish()
    }

    #[test]
    fn a_copied_note_goes_and_the_story_stays() {
        for size in [1, 4, 500] {
            for (reply, left) in [
                (
                    "\"Sparrow,\" he says.\n\n[Ivo calls Sam \"sparrow\"; Ivo hums]\n",
                    "\"Sparrow,\" he says.\n\n",
                ),
                (
                    "- Pet name: Ivo calls Sam \"sparrow\"\nHe laughs.",
                    "He laughs.",
                ),
                (
                    "He grins.\n[In this reply Ivo brings in a game with rules, such as a dare or a bet]",
                    "He grins.\n",
                ),
            ] {
                assert_eq!(read(reply, size), left, "{size}");
            }
            for story in [
                "Ivo calls Sam \"sparrow\" and laughs.\nThen he waits.",
                "[Here: Sam, Ivo]",
                "Pet names are silly, he says.\n\nPet name: none.",
                "Ivo: Careful. Asks before he comes closer, he does.",
                "*He leans back.* \"A game with rules? A dare or a bet?\"",
                "\n\n\"[\" he draws in the dust.",
            ] {
                assert_eq!(read(story, size), story, "{size}");
            }
        }
    }
}
