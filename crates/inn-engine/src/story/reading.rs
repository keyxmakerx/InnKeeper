//! Who may read what. Every prompt, whatever it is for, takes the sections it
//! sends from here.

use inn_protocol::{Piece, Reader, Section};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

/// Whom a model writes as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../engine/types/")]
pub enum Audience {
    /// One character, by the id of their piece.
    Character(Uuid),
    /// The narrator, or one model that voices everyone.
    Narrator,
    /// The AI that the user talks to out of character. It is nobody in the story
    /// and may know all of it.
    Outside,
}

/// `owner` is the character a section belongs to, from [`owner_of`]. Without
/// one, only the narrator reads what is meant for "this character".
pub fn may_read(reader: Reader, owner: Option<Uuid>, audience: Audience) -> bool {
    match (reader, audience) {
        (Reader::Nobody, _) => false,
        (Reader::Everyone, _) | (_, Audience::Narrator | Audience::Outside) => true,
        (Reader::Character, Audience::Character(who)) => owner == Some(who),
        (Reader::Narrator, Audience::Character(_)) => false,
    }
}

/// The line that sums a piece up, for a prompt that does not give its sections.
/// The "when it fits" request is the one other place that sends it.
pub fn readable_summary(piece: &Piece, audience: Audience) -> Option<&str> {
    let summary = piece.summary.expose().trim();
    let hidden = piece.spoiler && matches!(audience, Audience::Character(_));
    (!hidden && !summary.is_empty()).then_some(summary)
}

/// The character a lorebook came with. One that several characters share, or
/// none has, belongs to nobody.
///
/// `cast` is everyone in the roleplay, also those who are not on stage. Without
/// them a shared lorebook would seem to belong to one character.
pub fn book_owner<'a>(book: Uuid, cast: impl IntoIterator<Item = &'a Piece>) -> Option<Uuid> {
    let mut owners = cast.into_iter().filter(|piece| {
        let voice = piece.voice.as_ref();
        voice.is_some_and(|voice| voice.books.contains(&book))
    });
    let owner = owners.next()?;
    owners.next().is_none().then_some(owner.id)
}

/// Whom "this character" means for a piece: itself if it has a voice, or else
/// the [`book_owner`] of its lorebook.
pub fn owner_of(piece: &Piece, book_of: Option<Uuid>) -> Option<Uuid> {
    if piece.voice.is_some() {
        Some(piece.id)
    } else {
        book_of
    }
}

pub fn readable_sections(
    piece: &Piece,
    book_of: Option<Uuid>,
    audience: Audience,
) -> impl Iterator<Item = &Section> {
    let owner = owner_of(piece, book_of);
    piece
        .sections
        .iter()
        .filter(move |section| may_read(section.reader, owner, audience))
}

#[cfg(test)]
mod tests {
    use inn_protocol::Voice;

    use super::super::testing::{id, piece, section};
    use super::*;

    #[test]
    fn each_audience_reads_exactly_its_own() {
        let mut wren = piece(1, "Wren");
        wren.voice = Some(Voice::default());
        wren.sections = vec![
            section(11, "Looks", "", Reader::Everyone),
            section(12, "Fear", "", Reader::Character),
            section(13, "Fate", "", Reader::Narrator),
            section(14, "To do", "", Reader::Nobody),
        ];
        let read = |piece: &Piece, book_of, audience| {
            readable_sections(piece, book_of, audience)
                .map(|section| section.title.expose().clone())
                .collect::<Vec<_>>()
        };
        let own = Audience::Character(id(1));
        let other = Audience::Character(id(2));
        assert_eq!(read(&wren, None, own), ["Looks", "Fear"]);
        assert_eq!(read(&wren, None, other), ["Looks"]);
        assert_eq!(
            read(&wren, None, Audience::Narrator),
            ["Looks", "Fear", "Fate"]
        );
        assert_eq!(
            read(&wren, None, Audience::Outside),
            read(&wren, None, Audience::Narrator)
        );
        // A character in somebody's lorebook still keeps their own secrets.
        assert_eq!(read(&wren, Some(id(2)), other), ["Looks"]);

        // Lore has no character of its own.
        wren.voice = None;
        assert_eq!(read(&wren, None, own), ["Looks"]);
        assert_eq!(read(&wren, Some(id(2)), other), ["Looks", "Fear"]);
        assert_eq!(read(&wren, Some(id(2)), own), ["Looks"]);
    }

    #[test]
    fn a_spoilers_summary_is_the_narrators() {
        let mut wren = piece(1, "Wren");
        let other = Audience::Character(id(2));
        assert_eq!(readable_summary(&wren, other), None);
        wren.summary = "Ferry pilot".to_owned().into();
        assert_eq!(readable_summary(&wren, other), Some("Ferry pilot"));
        wren.spoiler = true;
        assert_eq!(readable_summary(&wren, other), None);
        assert_eq!(
            readable_summary(&wren, Audience::Narrator),
            Some("Ferry pilot")
        );
    }

    #[test]
    fn a_shared_lorebook_belongs_to_nobody() {
        let with_book = |number| {
            let mut someone = piece(number, "Someone");
            someone.voice = Some(Voice {
                books: vec![id(9)],
                ..Voice::default()
            });
            someone
        };
        let (wren, sam, place) = (with_book(1), with_book(2), piece(3, "Quay"));
        assert_eq!(book_owner(id(9), [&wren, &place]), Some(id(1)));
        assert_eq!(book_owner(id(9), [&wren, &sam]), None);
        assert_eq!(book_owner(id(8), [&wren]), None);
    }
}
