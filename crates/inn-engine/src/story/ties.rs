//! Which ties go along when pieces leave the user's own records.

use std::collections::HashMap;

use inn_protocol::{Piece, Private, Reader, Tie};
use uuid::Uuid;

/// The name in a tie to whoever is played, whoever that is.
pub const WHOEVER_PLAYS: &str = "{{user}}";

/// Whether a tie leads to whoever is played and names nobody.
pub fn leads_to_whoever_plays(tie: &Tie) -> bool {
    tie.to.is_none() && tie.name.expose().trim() == WHOEVER_PLAYS
}

/// The ties of a piece that go along with it. `there` is everything that goes along.
///
/// A tie to somebody else stays behind and is named in `left_out`, because it tells of
/// a person whom the user did not choose to give away. Those in `ticked` go along all the
/// same, by name alone. What no AI may read never goes, and is not named.
pub(super) fn going_along(
    piece: &Piece,
    there: &HashMap<Uuid, &Piece>,
    ticked: &[Uuid],
    left_out: &mut Vec<Uuid>,
) -> Vec<Tie> {
    let mut ties = Vec::new();
    for tie in &piece.ties {
        if tie.reader == Reader::Nobody {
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
