//! Gets something of the user's own ready for the public library.

use inn_protocol::{
    Book, Kind, MAX_TAGS, Piece, Private, PublicBody, PublicStory, SavedRoleplay, Scene, tidy_label,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::story::share::{adjusted, for_no_ai, hidden, scene_of};
use crate::story::{Numbers, PublishError, Selection, Subject, publish};

/// What the user picked to publish.
#[derive(Clone, Copy)]
pub enum ToPublish<'a> {
    Character(&'a Piece),
    /// The first of the books.
    Lorebook,
    Scene(&'a Scene, &'a [Piece]),
    /// A story that is being played, as it would begin for somebody else. Its
    /// messages, personas and models are not part of that.
    Story(&'a SavedRoleplay, &'a [Piece]),
}

#[derive(Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Prepared {
    /// Show all of it to the user, and send it unchanged.
    pub story: PublicStory,
    /// The private pictures to redraw and send, in the order of their numbers.
    pub pictures: Vec<Uuid>,
    /// Keep them with the user's encrypted data, for the next revision.
    pub numbers: Numbers,
    /// Sections and ties that stay behind because no AI may read them.
    pub left_out: Vec<Uuid>,
    /// Ties to somebody who is not in the item. They stay behind unless they are ticked.
    pub ties_left_out: Vec<Uuid>,
    /// Tags that the library has no spelling or no room for.
    pub tags_left_out: Vec<String>,
}

crate::private_debug!(ToPublish<'_>, Prepared);

/// `books`, `kinds`, `characters` and `ties` as in [`Selection`]. `numbers` are those of
/// the last revision, or empty for a new item.
pub fn prepare(
    what: ToPublish,
    books: &[(&Book, &[Piece])],
    kinds: &[Kind],
    characters: &[&Piece],
    ties: &[Uuid],
    mut numbers: Numbers,
) -> Result<Prepared, PublishError> {
    if let ToPublish::Story(story, cast) = what {
        let scene = scene_of(story);
        let adjust = |piece: &Piece| adjusted(piece, story);
        let cast: Vec<Piece> = cast.iter().map(adjust).collect();
        let lore = books
            .iter()
            .map(|(book, pieces)| (*book, pieces.iter().map(adjust).collect()));
        let lore: Vec<(&Book, Vec<Piece>)> = lore.collect();
        let books: Vec<_> = lore.iter().map(|(book, all)| (*book, &all[..])).collect();
        let what = ToPublish::Scene(&scene, &cast);
        return prepare(what, &books, kinds, characters, ties, numbers);
    }
    let (subject, mut left_out): (_, Vec<Uuid>) = match what {
        ToPublish::Character(piece) => (Subject::Character(piece), for_no_ai([piece]).collect()),
        ToPublish::Lorebook | ToPublish::Story(..) => (Subject::Lorebook, Vec::new()),
        ToPublish::Scene(scene, cast) => (
            Subject::Scene(scene, cast),
            hidden(&scene.sections).chain(for_no_ai(cast)).collect(),
        ),
    };
    left_out.extend(for_no_ai(books.iter().flat_map(|(_, pieces)| *pieces)));
    let selection = Selection {
        subject,
        books,
        kinds,
        characters,
        ties,
    };
    let published = publish(selection, &mut numbers)?;
    let mut story = published.story;
    let tags = match &mut story.body {
        PublicBody::Character(piece) => Some(&mut piece.tags),
        PublicBody::Scene(scene) => Some(&mut scene.tags),
        PublicBody::Map(maps) => Some(&mut maps.tags),
        PublicBody::Lorebook => story.books.first_mut().map(|book| &mut book.tags),
    };
    let tags_left_out = tags.map(tidy).unwrap_or_default();
    Ok(Prepared {
        story,
        pictures: published.pictures,
        numbers,
        left_out,
        ties_left_out: published.ties_left_out,
        tags_left_out,
    })
}

/// Spells each tag as the library does, and returns those it cannot take.
fn tidy(tags: &mut Vec<Private<String>>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    let mut left_out = Vec::new();
    for tag in tags.drain(..) {
        match tidy_label(tag.expose()) {
            Some(label) if kept.contains(&label) => {}
            Some(label) if kept.len() < MAX_TAGS => kept.push(label),
            _ => left_out.push(tag.into_inner()),
        }
    }
    *tags = kept.into_iter().map(Private::from).collect();
    left_out
}

#[cfg(test)]
mod tests {
    use inn_protocol::{BuiltInKind, KindRef, Reader, Section};

    use super::*;
    use crate::story::new_piece;

    fn ids() -> impl FnMut() -> Uuid {
        let mut last = 0;
        move || {
            last += 1;
            Uuid::from_u128(last)
        }
    }

    fn wren() -> Piece {
        let mut piece = new_piece(KindRef::BuiltIn(BuiltInKind::Person), &[], &mut ids());
        piece.name = "Wren".to_owned().into();
        piece
    }

    #[test]
    fn tags_get_the_spelling_of_the_library() {
        let mut piece = wren();
        piece.tags = ["Slice of Life", "slice of life!", "???", "Cosy"]
            .map(|tag| tag.to_owned().into())
            .into();
        let made = prepare(
            ToPublish::Character(&piece),
            &[],
            &[],
            &[&piece],
            &[],
            Numbers::default(),
        )
        .unwrap();
        let shown = made.story.listing().unwrap();
        let tags: Vec<_> = shown.tags.iter().map(|tag| tag.expose().as_str()).collect();
        assert_eq!(tags, ["slice of life", "cosy"]);
        assert_eq!(made.tags_left_out, ["???"]);
    }

    #[test]
    fn what_no_ai_may_read_stays_behind_and_is_named() {
        let mut piece = wren();
        let secret = Uuid::from_u128(77);
        piece.sections.push(Section {
            id: secret,
            title: "Notes".to_owned().into(),
            text: "Only for me.".to_owned().into(),
            reader: Reader::Nobody,
            place: None,
            shows: None,
            traits: Vec::new(),
            locked: false,
        });
        let made = prepare(
            ToPublish::Character(&piece),
            &[],
            &[],
            &[&piece],
            &[],
            Numbers::default(),
        )
        .unwrap();
        assert_eq!(made.left_out, [secret]);
        let sent = serde_json::to_string(&made.story).unwrap();
        assert!(!sent.contains("Only for me."));
        assert!(!sent.contains(&secret.to_string()));
    }
}
