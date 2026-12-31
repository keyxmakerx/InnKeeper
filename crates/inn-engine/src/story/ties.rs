//! Which ties go along when pieces leave the user's own records.

use std::collections::HashMap;

use inn_protocol::{MapHome, MapPlace, Piece, Private, Reader, Tie};
use serde::Serialize;
use ts_rs::TS;
use uuid::Uuid;

use crate::private_debug;

/// The name in a tie to whoever is played, whoever that is.
pub const WHOEVER_PLAYS: &str = "{{user}}";

/// Whether a tie leads to whoever is played and names nobody.
pub fn leads_to_whoever_plays(tie: &Tie) -> bool {
    tie.to.is_none() && tie.name.expose().trim() == WHOEVER_PLAYS
}

/// The word in a tie to the place where somebody lives.
pub const LIVES_HERE: &str = "lives here";

/// Where somebody lives in a story.
#[derive(Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../engine/types/")]
pub struct Home {
    /// None for a place without a page, which there is only by name.
    pub place: Option<Uuid>,
    pub name: String,
    /// What the tie says of it. Empty if only the map knows where they live.
    pub line: String,
    /// Who may be told, as for a section of the person.
    pub reader: Reader,
}
private_debug!(Home);

/// Where this person lives in a story, or by their page alone if `homes` is empty. The
/// map, the pages and what an AI is told all ask here.
///
/// The usual place on the story's map counts before the tie, because a move in a story
/// changes only that story. `pieces` are those that the story holds.
pub fn home_of(piece: &Piece, homes: &[MapHome], pieces: &[&Piece]) -> Option<Home> {
    let page = |id: Uuid| pieces.iter().find(|one| one.id == id);
    let says = |tie: &&Tie| tie.what.expose().trim().to_lowercase() == LIVES_HERE;
    let mut ties = piece.ties.iter().filter(says);
    let usual = homes.iter().find(|home| home.who == piece.id);
    let usual = usual.and_then(|home| match &home.place {
        MapPlace::Piece(id) => page(*id).map(|page| (Some(*id), page.name.expose().clone())),
        MapPlace::Loose(name) => Some((None, name.expose().clone())),
    });
    let closed = |tie: &&Tie| match tie.reader {
        Reader::Everyone => 0,
        Reader::Character => 1,
        Reader::Narrator => 2,
        Reader::Nobody => 3,
    };
    let (place, name, tie, reader) = match usual {
        Some((place, name)) => {
            // A tie by name alone means this place too, and so does one whose page is gone.
            let same = |tie: &&Tie| match tie.to.and_then(page) {
                Some(page) if place.is_some() => Some(page.id) == place,
                Some(page) => MapPlace::loose(page.name.expose()) == MapPlace::loose(&name),
                None => MapPlace::loose(tie.name.expose()) == MapPlace::loose(&name),
            };
            // If several say it, the one that fewest may know counts.
            let tie = ties.clone().filter(same).min_by_key(|tie| 3 - closed(tie));
            // Nobody has said who may know a place that only the map holds. Somebody whose
            // home was a secret still has a secret one after a move.
            let reader = tie.map_or_else(
                || {
                    let strictest = ties.max_by_key(closed).map(|tie| tie.reader);
                    let secret = |reader: &Reader| *reader != Reader::Everyone;
                    strictest.filter(secret).unwrap_or(Reader::Character)
                },
                |tie| tie.reader,
            );
            (place, name.clone(), tie, reader)
        }
        None => {
            let tie = ties.next()?;
            let page = tie.to.and_then(page);
            let name = page.map_or(&tie.name, |page| &page.name);
            let place = page.map(|page| page.id);
            (place, name.expose().clone(), Some(tie), tie.reader)
        }
    };
    let spoiler = place.and_then(page).is_some_and(|page| page.spoiler);
    Some(Home {
        place,
        name: name.trim().to_owned(),
        line: tie.map_or_else(String::new, |tie| tie.line.expose().clone()),
        reader: match reader {
            Reader::Everyone | Reader::Character if spoiler => Reader::Narrator,
            reader => reader,
        },
    })
}

/// The ties of a piece that go along with it. `there` is everything that goes along.
///
/// A tie to somebody else stays behind and is named in `left_out`, because it tells of
/// a person whom the user did not choose to give away. Those in `ticked` go along all the
/// same, by name alone. One that no AI may read stays behind unless it is in `private_too`.
/// Whoever calls this names those with the sections that no AI may read.
pub(super) fn going_along(
    piece: &Piece,
    there: &HashMap<Uuid, &Piece>,
    ticked: &[Uuid],
    private_too: &[Uuid],
    left_out: &mut Vec<Uuid>,
) -> Vec<Tie> {
    let mut ties = Vec::new();
    for tie in &piece.ties {
        if tie.reader == Reader::Nobody && !private_too.contains(&tie.id) {
            continue;
        }
        let other = tie.to.and_then(|to| there.get(&to));
        if other.is_none() && !leads_to_whoever_plays(tie) && !ticked.contains(&tie.id) {
            left_out.push(tie.id);
            continue;
        }
        ties.push(Tie {
            to: other.map(|other| other.id),
            // Whoever goes along may have another name by now than when the tie was written.
            name: other.map_or(&tie.name, |other| &other.name).clone(),
            ..tie.clone()
        });
    }
    ties
}

/// For a story that leaves: ties to the persona who is played now lead to whoever plays
/// it then.
pub(super) fn to_whoever_plays(piece: &mut Piece, playing: Uuid) {
    for tie in &mut piece.ties {
        if tie.to == Some(playing) {
            tie.to = None;
            tie.name = Private::from(WHOEVER_PLAYS.to_owned());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{id, piece, tie};
    use super::*;

    fn lives(to: Option<u128>, name: &str, reader: Reader) -> Tie {
        Tie {
            what: "Lives here ".to_owned().into(),
            reader,
            ..tie(50, to, name, "Under the roof.")
        }
    }

    #[test]
    fn the_map_of_a_story_says_first_where_somebody_lives() {
        let (inn, mill) = (piece(1, "The Last Light"), piece(2, "The mill"));
        let pieces = [&inn, &mill];
        let mut vera = piece(3, "Vera");
        assert_eq!(home_of(&vera, &[], &pieces), None);
        // Somebody she knows there is no home.
        vera.ties = vec![
            tie(49, Some(2), "The mill", "Buys flour."),
            lives(Some(1), "An older name", Reader::Everyone),
        ];
        let home = |place, name: &str, line: &str, reader| Home {
            place,
            name: name.into(),
            line: line.into(),
            reader,
        };
        let by_page = home(
            Some(id(1)),
            "The Last Light",
            "Under the roof.",
            Reader::Everyone,
        );
        assert_eq!(home_of(&vera, &[], &pieces).as_ref(), Some(&by_page));

        let usual = |place| [MapHome { who: id(3), place }];
        // She has moved in this story, and the line is about the other place.
        let moved = home_of(&vera, &usual(MapPlace::Piece(id(2))), &pieces);
        assert_eq!(
            moved,
            Some(home(Some(id(2)), "The mill", "", Reader::Character))
        );
        let loose = home_of(&vera, &usual(MapPlace::loose("The Pier")), &pieces);
        assert_eq!(loose, Some(home(None, "the pier", "", Reader::Character)));
        for same in [MapPlace::Piece(id(1)), MapPlace::Piece(id(9))] {
            // The second is a place that is gone.
            assert_eq!(
                home_of(&vera, &usual(same), &pieces).as_ref(),
                Some(&by_page)
            );
        }
    }

    #[test]
    fn a_home_is_as_secret_as_its_tie_and_its_place() {
        let mut inn = piece(1, "The Last Light");
        let mut vera = piece(3, "Vera");
        vera.ties = vec![lives(Some(1), "The Last Light", Reader::Nobody)];
        let usual = [MapHome {
            who: id(3),
            place: MapPlace::Piece(id(1)),
        }];
        let reader = |vera: &Piece, inn: &Piece| home_of(vera, &usual, &[inn]).unwrap().reader;
        assert_eq!(reader(&vera, &inn), Reader::Nobody);
        inn.spoiler = true;
        assert_eq!(reader(&vera, &inn), Reader::Nobody);
        vera.ties[0].reader = Reader::Everyone;
        assert_eq!(reader(&vera, &inn), Reader::Narrator);
        inn.spoiler = false;
        // Written by name alone, it is about the same place.
        vera.ties = vec![lives(None, "the last light", Reader::Nobody)];
        assert_eq!(reader(&vera, &inn), Reader::Nobody);
        // Where two say it, the one that fewest may know counts.
        vera.ties
            .insert(0, lives(Some(1), "The Last Light", Reader::Everyone));
        assert_eq!(reader(&vera, &inn), Reader::Nobody);
        // A secret home stays one after a move.
        vera.ties = vec![lives(None, "The mill", Reader::Narrator)];
        assert_eq!(reader(&vera, &inn), Reader::Narrator);
        vera.ties = vec![lives(Some(1), "The Last Light", Reader::Everyone)];
        // A place whose page is gone stays by its name.
        let gone = home_of(&vera, &[], &[]).unwrap();
        assert_eq!((gone.place, gone.name.as_str()), (None, "The Last Light"));
    }
}
