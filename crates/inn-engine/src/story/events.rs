//! Events. What happened to them is stored with each message, so the same
//! functions give the right answer on any branch and after any rewind.

use std::collections::HashMap;

use inn_protocol::{
    Again, EventChange, EventState, EventStep, Outcome, Piece, Plan, Start, Triggers,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

/// A described point that the story has come to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
#[ts(export, export_to = "../engine/types/")]
pub enum Reached {
    /// The one that starts this event.
    Start { event: Uuid },
    /// The end that a running event has come to.
    Outcome { event: Uuid, outcome: Uuid },
}

/// How each event stands after the last of these messages. Give the changes
/// stored with every message of the story on the branch, oldest first, also when
/// there are none. Leave out what was said out of character. An event that is missing from the answer has not started.
pub fn event_states<'a>(
    branch: impl IntoIterator<Item = &'a [EventChange]>,
) -> HashMap<Uuid, EventState> {
    let mut states = HashMap::new();
    for changes in branch {
        for state in states.values_mut() {
            match state {
                EventState::Running { messages } | EventState::Ended { messages, .. } => {
                    *messages += 1;
                }
                EventState::NotStarted => {}
            }
        }
        for change in changes {
            apply(&mut states, change);
        }
    }
    states
}

fn apply(states: &mut HashMap<Uuid, EventState>, change: &EventChange) {
    let state = match change.change {
        EventStep::Started => EventState::Running { messages: 0 },
        EventStep::Ended { outcome } => EventState::Ended {
            messages: 0,
            outcome,
        },
        EventStep::Missed => return,
    };
    states.insert(change.event, state);
}

/// The moment after a message was added, or after the user started or ended an
/// event by hand.
pub struct EventTurn<'a> {
    /// Every event of the roleplay. Pieces without a plan are passed over.
    pub events: &'a [&'a Piece],
    /// The changes stored with each message, as for [`event_states`]. What
    /// the user did by hand is already in the last one.
    pub branch: &'a [&'a [EventChange]],
    /// What the scene director noticed, if there is one.
    pub found: &'a [Reached],
}

/// The changes to add to the newest message, after those it has. Calling it
/// again once they are stored gives none.
///
/// `appears` says whether the newest messages hold the words, and `roll` gives
/// a number from 0 up to but not including 100.
pub fn advance_events(
    turn: &EventTurn,
    appears: &dyn Fn(&Triggers) -> bool,
    roll: &mut dyn FnMut() -> f64,
) -> Vec<EventChange> {
    let Some(newest) = turn.branch.last() else {
        return Vec::new();
    };
    let mut states = event_states(turn.branch.iter().copied());
    let plans = || {
        turn.events
            .iter()
            .filter_map(|piece| Some((*piece, piece.plan.as_ref()?)))
    };
    let mut changes = Vec::new();

    for (piece, plan) in plans() {
        let Some(EventState::Running { messages }) = states.get(&piece.id) else {
            continue;
        };
        let reached = plan.outcomes.iter().find(|outcome| {
            turn.found.contains(&Reached::Outcome {
                event: piece.id,
                outcome: outcome.id,
            })
        });
        // One that has only just started cannot be over. Otherwise what was
        // found could end it at once.
        let over = *messages > 0
            && (reached.is_some() || plan.lasts.is_some_and(|lasts| *messages >= lasts));
        if over {
            changes.push(EventChange {
                event: piece.id,
                change: EventStep::Ended {
                    outcome: reached.map(|outcome| outcome.id),
                },
            });
        }
    }
    for change in &changes {
        apply(&mut states, change);
    }
    let ended: Vec<(Uuid, Option<Uuid>)> = newest
        .iter()
        .chain(&changes)
        .filter_map(|change| match change.change {
            EventStep::Ended { outcome } => Some((change.event, outcome)),
            _ => None,
        })
        .collect();

    // Otherwise all of them would begin at once in a story that is long already.
    let mut one_by_count = false;
    for (piece, plan) in plans() {
        let state = states.get(&piece.id).copied().unwrap_or_default();
        if !piece.usage.enabled || !may_start(plan, state) {
            continue;
        }
        let missed = newest
            .iter()
            .any(|change| change.event == piece.id && change.change == EventStep::Missed);
        let sure = plan.starts.iter().any(|start| match start {
            Start::Words(words) => appears(words),
            Start::AfterEvent { event, outcome } => ended
                .iter()
                .any(|(which, how)| which == event && (outcome.is_none() || outcome == how)),
            Start::Reached { .. } => turn.found.contains(&Reached::Start { event: piece.id }),
            Start::Chance { .. } | Start::AfterMessages { .. } => false,
        });
        let count = turn.branch.len();
        let by_count = !sure
            && !one_by_count
            && plan.starts.iter().any(|start| {
                matches!(start, Start::AfterMessages { messages } if count >= *messages as usize)
            });
        one_by_count |= by_count;
        let mut chances = plan
            .starts
            .iter()
            .filter_map(|start| match start {
                Start::Chance { percent } => Some(f64::from(*percent)),
                _ => None,
            })
            .peekable();
        let change = if sure || by_count {
            EventStep::Started
        } else if missed || chances.peek().is_none() {
            continue;
        } else if chances.any(|percent| roll() < percent) {
            EventStep::Started
        } else {
            EventStep::Missed
        };
        changes.push(EventChange {
            event: piece.id,
            change,
        });
    }
    changes
}

/// Whether an event may start by itself. By hand it always may.
pub(super) fn may_start(plan: &Plan<Uuid>, state: EventState) -> bool {
    match (state, plan.again) {
        (EventState::NotStarted, _) => true,
        // At least one message, or it would start again where it ended.
        (EventState::Ended { messages, .. }, Again::AfterPause { messages: pause }) => {
            messages >= pause.max(1)
        }
        _ => false,
    }
}

/// What to remember once an event has ended this way.
pub fn remembered(outcome: &Outcome<Uuid>) -> &str {
    let fact = outcome.fact.expose();
    if fact.trim().is_empty() {
        outcome.point.expose()
    } else {
        fact
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{id, piece};
    use super::*;

    const STORM: u128 = 1;
    const CALM: u128 = 2;
    const PASSES: u128 = 5;

    fn event(number: u128, starts: Vec<Start<Uuid>>) -> Piece {
        let mut event = piece(number, "Event");
        event.plan = Some(Plan {
            starts,
            outcomes: vec![Outcome {
                id: id(PASSES),
                point: "The storm passes.".to_owned().into(),
                watched: true,
                fact: Default::default(),
                unnoticed: false,
            }],
            ..Plan::default()
        });
        event
    }

    fn set(piece: &mut Piece, lasts: Option<u32>, again: Again) {
        let plan = piece.plan.as_mut().unwrap();
        plan.lasts = lasts;
        plan.again = again;
    }

    fn change(event: u128, change: EventStep) -> EventChange {
        EventChange {
            event: id(event),
            change,
        }
    }

    /// Adds one message and stores what happens there.
    fn add(
        branch: &mut Vec<Vec<EventChange>>,
        events: &[&Piece],
        by_hand: &[EventChange],
        found: &[Reached],
        rolled: f64,
    ) -> Vec<EventChange> {
        branch.push(by_hand.to_vec());
        let step = |branch: &[Vec<EventChange>]| {
            let branch: Vec<&[EventChange]> = branch.iter().map(Vec::as_slice).collect();
            let turn = EventTurn {
                events,
                branch: &branch,
                found,
            };
            advance_events(&turn, &|words| !words.any.is_empty(), &mut || rolled)
        };
        let changes = step(branch);
        branch.last_mut().unwrap().extend(changes.clone());
        assert_eq!(step(branch), [], "nothing happens twice at one message");
        changes
    }

    fn states(branch: &[Vec<EventChange>]) -> HashMap<Uuid, EventState> {
        event_states(branch.iter().map(Vec::as_slice))
    }

    const START: EventStep = EventStep::Started;
    const OVER: EventStep = EventStep::Ended { outcome: None };

    #[test]
    fn starts_after_a_number_of_messages_and_runs_out() {
        let mut storm = event(STORM, vec![Start::AfterMessages { messages: 2 }]);
        set(&mut storm, Some(2), Again::Never);
        let mut branch = Vec::new();
        let mut next = || add(&mut branch, &[&storm], &[], &[], 0.0);
        assert_eq!(next(), []);
        assert_eq!(next(), [change(STORM, START)]);
        assert_eq!(next(), []);
        assert_eq!(next(), [change(STORM, OVER)]);
        assert_eq!(next(), [], "only once");
    }

    #[test]
    fn can_start_again_after_a_pause() {
        let mut storm = event(STORM, vec![Start::AfterMessages { messages: 1 }]);
        set(&mut storm, Some(1), Again::AfterPause { messages: 2 });
        let mut branch = Vec::new();
        let started: Vec<bool> = (0..8)
            .map(|_| add(&mut branch, &[&storm], &[], &[], 0.0) == [change(STORM, START)])
            .collect();
        assert_eq!(
            started,
            [true, false, false, true, false, false, true, false]
        );
    }

    #[test]
    fn rewinding_and_branching_undo_what_happened() {
        let mut storm = event(STORM, vec![Start::AfterMessages { messages: 2 }]);
        set(&mut storm, Some(1), Again::Never);
        let mut branch = Vec::new();
        for _ in 0..3 {
            add(&mut branch, &[&storm], &[], &[], 0.0);
        }
        assert!(matches!(
            states(&branch)[&id(STORM)],
            EventState::Ended { .. }
        ));
        assert_eq!(
            states(&branch[..2])[&id(STORM)],
            EventState::Running { messages: 0 }
        );
        assert!(states(&branch[..1]).is_empty());

        // Another branch from the first message goes its own way.
        let mut other = branch[..1].to_vec();
        add(&mut other, &[], &[], &[], 0.0);
        assert!(states(&other).is_empty());
    }

    #[test]
    fn a_missed_chance_is_kept() {
        let storm = event(STORM, vec![Start::Chance { percent: 30 }]);
        let mut branch = Vec::new();
        let mut next = |rolled| add(&mut branch, &[&storm], &[], &[], rolled);
        assert_eq!(next(30.0), [change(STORM, EventStep::Missed)]);
        assert_eq!(next(29.9), [change(STORM, START)]);
        assert_eq!(next(0.0), []);

        let never = event(STORM, vec![Start::Chance { percent: 0 }]);
        let missed = add(&mut Vec::new(), &[&never], &[], &[], 0.0);
        assert_eq!(missed, [change(STORM, EventStep::Missed)]);
    }

    #[test]
    fn one_event_leads_to_another() {
        let storm = event(STORM, Vec::new());
        let after = |outcome| {
            event(
                CALM,
                vec![Start::AfterEvent {
                    event: id(STORM),
                    outcome,
                }],
            )
        };
        let calm = after(Some(id(PASSES)));
        let passes = EventStep::Ended {
            outcome: Some(id(PASSES)),
        };
        let found = [Reached::Outcome {
            event: id(STORM),
            outcome: id(PASSES),
        }];

        // The outcome is reached. The order of the events does not matter.
        let mut branch = Vec::new();
        let events = [&calm, &storm];
        let by_hand = [change(STORM, START)];
        assert_eq!(add(&mut branch, &events, &by_hand, &found, 0.0), []);
        assert_eq!(
            add(&mut branch, &events, &[], &found, 0.0),
            [change(STORM, passes), change(CALM, START)]
        );

        // Ended by hand with no outcome: that is not what `calm` waits for.
        let by_hand = [change(STORM, START), change(STORM, OVER)];
        assert_eq!(add(&mut Vec::new(), &events, &by_hand, &[], 0.0), []);
        let any = after(None);
        assert_eq!(
            add(&mut Vec::new(), &[&any], &by_hand, &[], 0.0),
            [change(CALM, START)]
        );
    }

    #[test]
    fn starts_on_words_or_a_point_in_the_story_unless_switched_off() {
        let words = |any: &[&str]| {
            Start::Words(Triggers {
                any: any.iter().map(|word| word.to_string().into()).collect(),
                ..Triggers::default()
            })
        };
        let mut storm = event(STORM, vec![words(&["thunder"])]);
        let started = [change(STORM, START)];
        let add = |storm: &Piece, found: &[Reached]| {
            super::tests::add(&mut Vec::new(), &[storm], &[], found, 0.0)
        };
        assert_eq!(add(&storm, &[]), started);
        assert_eq!(add(&event(STORM, vec![words(&[])]), &[]), []);
        storm.usage.enabled = false;
        assert_eq!(add(&storm, &[]), []);

        let reached = event(
            STORM,
            vec![Start::Reached {
                point: "Clouds gather.".to_owned().into(),
                watched: true,
            }],
        );
        assert_eq!(add(&reached, &[]), []);
        let found = [Reached::Start { event: id(STORM) }];
        assert_eq!(add(&reached, &found), started);
    }
}
