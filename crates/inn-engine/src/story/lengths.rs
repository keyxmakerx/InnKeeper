//! How long a text should be, as advice under its box. Nothing is cut or refused, and
//! no AI is asked.
//!
//! Measured with a small free model that played a made-up character whose description
//! held 16 facts: with 110 words it used 15 of them when they mattered, with 400 to
//! 800 words 11 or 12, with 2,500 words 10. Larger models lose less, but every word is
//! sent again with every reply. The numbers for a whole character come from that. How
//! they are shared among the boxes, and those for the other texts, are judgement.

use inn_protocol::{Piece, Reader};
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::text::estimate_tokens;

/// A word in English. Other scripts are counted by what they cost, or a page of
/// Chinese would count as one word.
const TOKENS_IN_TEN_WORDS: usize = 15;

/// All that is sent of somebody who speaks. Whatever else a story knows is lore.
const PERSON: Advice = Advice(100, 600, 1500);
const SECTION: Advice = Advice(20, 250, 600);
const LEAST_SECTION: usize = 60;
const SUMMARY: Advice = Advice(6, 25, 50);
const LORE: Advice = Advice(15, 120, 400);
const EXAMPLES: Advice = Advice(40, 200, 500);
const OPENING: Advice = Advice(40, 250, 600);

/// From, up to, and from where on details get lost.
#[derive(Clone, Copy)]
struct Advice(usize, usize, usize);

/// All numbers are words, about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct TextLength {
    pub text: WhichText,
    pub words: usize,
    /// From here to `good_to` works well.
    pub good_from: usize,
    pub good_to: usize,
    /// From here on an AI loses parts of it.
    pub loses_from: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum WhichText {
    /// All sections that an AI reads, together.
    Whole,
    Section(#[ts(as = "String")] Uuid),
    Summary,
    Examples,
    Opening(#[ts(as = "String")] Uuid),
}

/// One for each text of this piece that an AI may be sent, empty ones too. The more
/// sections there are, the less room each has.
pub fn text_lengths(piece: &Piece) -> Vec<TextLength> {
    let read = piece.sections.iter();
    let read = read.filter(|section| section.reader != Reader::Nobody);
    let texts: Vec<(Uuid, usize)> = read
        .map(|section| (section.id, words(section.text.expose())))
        .collect();
    let whole = if piece.voice.is_some() { PERSON } else { LORE };
    let filled = texts.iter().filter(|(_, words)| *words > 0).count();
    // The one that is being written in counts, also while it is empty.
    let share = |of: usize, most: usize, least: usize| (of / filled.max(1)).clamp(least, most);
    let Advice(from, to, loses) = SECTION;
    let good_to = share(whole.1, to, LEAST_SECTION);
    let section = Advice(
        from.min(good_to),
        good_to,
        share(whole.2, loses, LEAST_SECTION * 2),
    );

    let sum = texts.iter().map(|(_, words)| words).sum();
    let mut lengths = vec![
        advise(WhichText::Whole, sum, whole),
        advise(WhichText::Summary, words(piece.summary.expose()), SUMMARY),
    ];
    let sections = texts.into_iter();
    lengths.extend(sections.map(|(id, words)| advise(WhichText::Section(id), words, section)));
    if let Some(voice) = &piece.voice {
        let examples = words(voice.examples.expose());
        lengths.push(advise(WhichText::Examples, examples, EXAMPLES));
        lengths.extend(voice.openings.iter().map(|opening| {
            let words = words(opening.text.expose());
            advise(WhichText::Opening(opening.id), words, OPENING)
        }));
    }
    lengths
}

fn advise(text: WhichText, words: usize, Advice(from, to, loses): Advice) -> TextLength {
    TextLength {
        text,
        words,
        good_from: from,
        good_to: to,
        loses_from: loses,
    }
}

fn words(text: &str) -> usize {
    (estimate_tokens(text.trim()) * 10).div_ceil(TOKENS_IN_TEN_WORDS)
}

#[cfg(test)]
mod tests {
    use inn_protocol::Voice;

    use super::super::testing::{id, piece, section};
    use super::*;

    fn person(texts: &[&str]) -> Piece {
        let texts = texts.iter().zip(10..);
        Piece {
            voice: Some(Voice::default()),
            sections: texts
                .map(|(text, n)| section(n, "", text, Reader::Everyone))
                .collect(),
            ..piece(1, "Ilse")
        }
    }

    fn of(piece: &Piece, text: WhichText) -> TextLength {
        let mut all = text_lengths(piece).into_iter();
        all.find(|one| one.text == text).unwrap()
    }

    #[test]
    fn the_more_sections_the_less_room_for_each() {
        let two = person(&["Tall.", "Kind."]);
        let one_of_two = of(&two, WhichText::Section(id(10)));
        assert_eq!((one_of_two.good_to, one_of_two.loses_from), (250, 600));
        let six = person(&["Tall."; 6]);
        let one_of_six = of(&six, WhichText::Section(id(10)));
        assert_eq!((one_of_six.good_to, one_of_six.loses_from), (100, 250));
        let many = person(&["Tall."; 40]);
        let one = of(&many, WhichText::Section(id(10)));
        assert!(one.good_from <= one.good_to && one.good_to < one.loses_from);
        // Boxes that are still empty take nothing.
        let empty = person(&["Tall.", "Kind.", "", "", "", ""]);
        assert_eq!(of(&empty, WhichText::Section(id(10))), one_of_two);
    }

    #[test]
    fn counts_about_as_people_do_in_every_script() {
        let english = "She keeps the lamp at the end of the pier burning. ".repeat(20);
        let counted = of(&person(&[&english]), WhichText::Whole).words;
        assert!((160..=240).contains(&counted), "{counted}");
        let chinese = "她守着码头尽头的灯。".repeat(30);
        let counted = of(&person(&[&chinese]), WhichText::Whole).words;
        assert!((150..=250).contains(&counted), "{counted}");
    }

    #[test]
    fn a_note_for_people_counts_nowhere() {
        let mut one = person(&["Tall.", "A long note."]);
        one.sections[1].reader = Reader::Nobody;
        assert_eq!(
            of(&one, WhichText::Whole).words,
            of(&one, WhichText::Section(id(10))).words
        );
        assert_eq!(text_lengths(&one).len(), 4);
    }
}
