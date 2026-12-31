use std::collections::HashMap;

use inn_protocol::{Piece, Reveals, Start};
use uuid::Uuid;

use super::kept::Kept;

/// Gives pieces new ids, and everything inside them too. What they say about
/// each other still holds. What they say about anything else is dropped, so
/// give all pieces that belong together at once.
pub fn renew_ids(pieces: &mut [Piece], new_id: &mut dyn FnMut() -> Uuid) {
    let mut events: HashMap<Uuid, HashMap<Uuid, Uuid>> = HashMap::new();
    let mut ids = HashMap::new();
    let mut parts = HashMap::new();
    for piece in &mut *pieces {
        let old = std::mem::replace(&mut piece.id, new_id());
        ids.insert(old, piece.id);
        let mut sections = HashMap::new();
        for section in &mut piece.sections {
            let old = std::mem::replace(&mut section.id, new_id());
            sections.insert(old, section.id);
        }
        Kept::rename_parts(piece, &sections);
        parts.insert(old, sections);
        if let Some(voice) = &mut piece.voice {
            for opening in &mut voice.openings {
                opening.id = new_id();
            }
        }
        if let Some(plan) = &mut piece.plan {
            let outcomes = events.entry(old).or_default();
            for outcome in &mut plan.outcomes {
                let old = std::mem::replace(&mut outcome.id, new_id());
                outcomes.insert(old, outcome.id);
            }
        }
    }
    for piece in pieces {
        piece.links = piece
            .links
            .iter()
            .filter_map(|link| ids.get(link).copied())
            .collect();
        for tie in &mut piece.ties {
            tie.id = new_id();
            // Whoever is not among them stays known by name.
            tie.to = tie.to.and_then(|to| ids.get(&to).copied());
        }
        let Some(plan) = &mut piece.plan else {
            continue;
        };
        plan.reveals = plan.reveals.and_then(|old| {
            Some(Reveals {
                piece: *ids.get(&old.piece)?,
                section: *parts.get(&old.piece)?.get(&old.section)?,
            })
        });
        plan.starts.retain_mut(|start| {
            let Start::AfterEvent { event, outcome } = start else {
                return true;
            };
            let (Some(new), Some(outcomes)) = (ids.get(event), events.get(event)) else {
                return false;
            };
            *event = *new;
            match outcome {
                None => true,
                Some(old) => outcomes.get(old).is_some_and(|new| {
                    *old = *new;
                    true
                }),
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use inn_protocol::{Outcome, Plan, Reader};

    use super::super::testing::{counter, id, piece, section, tie};
    use super::*;

    #[test]
    fn references_follow_the_new_ids() {
        let mut storm = piece(1, "Storm");
        storm.plan = Some(Plan {
            outcomes: vec![Outcome {
                id: id(5),
                point: "It passes.".to_owned().into(),
                watched: true,
                fact: Default::default(),
                unnoticed: false,
            }],
            ..Plan::default()
        });
        let mut calm = piece(2, "Calm");
        calm.links = vec![id(1), id(99)];
        calm.ties = vec![
            tie(41, Some(1), "Storm", ""),
            tie(42, Some(99), "Somebody", ""),
        ];
        let after = |event, outcome| Start::AfterEvent {
            event: id(event),
            outcome,
        };
        calm.plan = Some(Plan {
            starts: vec![
                after(1, Some(id(5))),
                after(1, Some(id(6))),
                after(99, None),
            ],
            ..Plan::default()
        });
        let mut wren = piece(3, "Wren");
        wren.sections = vec![section(31, "Secret", "She is the owl.", Reader::Character)];
        let secret = |piece, section| {
            Some(Reveals {
                piece: id(piece),
                section: id(section),
            })
        };
        calm.plan.as_mut().unwrap().reveals = secret(3, 31);
        storm.plan.as_mut().unwrap().reveals = secret(98, 31);
        let mut pieces = [storm, calm, wren];
        renew_ids(&mut pieces, &mut counter());

        let [storm, calm, wren] = &pieces;
        let ties: Vec<_> = calm
            .ties
            .iter()
            .map(|tie| (tie.to, tie.name.expose().as_str()))
            .collect();
        assert_eq!(ties, [(Some(storm.id), "Storm"), (None, "Somebody")]);
        assert!(
            calm.ties
                .iter()
                .all(|tie| ![id(41), id(42)].contains(&tie.id))
        );
        let reveals = calm.plan.as_ref().unwrap().reveals.unwrap();
        assert_ne!(wren.sections[0].id, id(31));
        assert_eq!(
            (reveals.piece, reveals.section),
            (wren.id, wren.sections[0].id)
        );
        assert_eq!(storm.plan.as_ref().unwrap().reveals, None);
        assert!(storm.id != id(1) && calm.id != id(2));
        assert_eq!(calm.links, [storm.id]);
        let outcome = storm.plan.as_ref().unwrap().outcomes[0].id;
        assert_ne!(outcome, id(5));
        assert_eq!(
            calm.plan.as_ref().unwrap().starts,
            [Start::AfterEvent {
                event: storm.id,
                outcome: Some(outcome)
            }]
        );
    }
}
