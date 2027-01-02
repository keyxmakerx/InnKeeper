//! Events. What happened to them is stored with each message, so the same
//! functions give the right answer on any branch and after any rewind.

use std::collections::HashMap;

use inn_protocol::{
    Again, EventChange, EventState, EventStep, Outcome, Piece, Plan, Start, Triggers,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::clock::{Clock, from_the_first, minute_of};
use super::own::has_no_secret;
use crate::random::Random;

/// So much longer one that comes "some time" waits for a moment that fits. Then it begins,
/// or in some stories it never would.
const WAITS_LONGER: usize = 20;
/// So many messages pass after an event before one that comes "some time" begins.
const REST: u32 = 5;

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

/// What the story is at, for an event that waits for a moment that fits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Moment {
    Calm,
    /// Tender or dangerous.
    Close,
    /// The user has just said no or stop. An event would call the narrator, and whoever
    /// has to let go would not get their turn.
    Refused,
}

/// The moment after a message was added, or after the user started or ended an
/// event by hand.
pub struct EventTurn<'a> {
    /// Every event of the roleplay. Pieces without a plan are passed over.
    pub events: &'a [&'a Piece],
    /// The changes stored with each message, as for [`event_states`]. What
    /// the user did by hand is already in the last one.
    pub branch: &'a [&'a [EventChange]],
    /// When the story is after each of these messages, and whether the user set that
    /// by hand. As long as `branch`.
    pub times: &'a [(Option<Clock>, bool)],
    /// What the scene director noticed, if there is one.
    pub found: &'a [Reached],
    /// The story's own, which stays the same as long as there is the story.
    pub seed: u32,
    /// Who is in the scene.
    pub present: &'a [Uuid],
    /// Those that run and that the narrator has yet to tell.
    pub untold: &'a [Uuid],
}

impl EventTurn<'_> {
    /// Whether it may begin by itself at all. A secret can't come out without the one
    /// whose it is, or once nothing is left of it.
    fn is_free(&self, piece: &Piece, plan: &Plan<Uuid>) -> bool {
        let mut reveals = plan.reveals.iter();
        let is_ready = piece.usage.enabled && !has_no_secret(piece);
        is_ready && reveals.all(|one| self.present.contains(&one.piece))
    }
}

/// So many messages longer than planned an event goes on that nobody has told yet. A busy
/// talk can keep the narrator away for that long.
const WAITS_TO_BE_TOLD: u32 = 12;

/// The changes to add to the newest message, after those it has. Calling it
/// again once they are stored gives none.
///
/// `appears` says whether the newest messages hold the words, `roll` gives
/// a number from 0 up to but not including 100, and `moment` says whether one
/// that comes "some time" may begin now.
pub fn advance_events(
    turn: &EventTurn,
    appears: &dyn Fn(&Triggers) -> bool,
    roll: &mut dyn FnMut() -> f64,
    moment: &dyn Fn() -> Moment,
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
        let waits = if turn.untold.contains(&piece.id) {
            WAITS_TO_BE_TOLD
        } else {
            0
        };
        let is_past = |lasts: u32| *messages >= lasts.saturating_add(waits);
        let over = *messages > 0 && (reached.is_some() || plan.lasts.is_some_and(is_past));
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

    // Otherwise all of them would begin at once in a story that is long already, or that
    // skips many days.
    let mut one_by_count = false;
    let due = plans().filter_map(|(piece, plan)| {
        let state = states.get(&piece.id).copied().unwrap_or_default();
        let is_free = turn.is_free(piece, plan) && may_start(plan, state);
        let due = is_free.then(|| due_since(turn, piece.id, plan, state))??;
        Some((due, piece.id))
    });
    let by_time = due.min_by_key(|(due, _)| *due).map(|(_, event)| event);
    for (piece, plan) in plans() {
        let state = states.get(&piece.id).copied().unwrap_or_default();
        if !turn.is_free(piece, plan) || !may_start(plan, state) {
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
            Start::Chance { .. } | Start::AfterMessages { .. } | Start::Sometime { .. } => false,
            Start::AtTime { .. } => by_time == Some(piece.id),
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
    // Last, so that it gives way to whatever begins with this message.
    let begun = changes
        .iter()
        .filter(|one| one.change == EventStep::Started);
    for change in begun {
        apply(&mut states, change);
    }
    if let Some(event) = comes_now(turn, &states, moment) {
        changes.push(EventChange {
            event,
            change: EventStep::Started,
        });
    }
    changes
}

/// The length of the story at which an event that comes "some time" is due. The same after
/// a rewind and on every branch, so nothing about it is stored.
fn due_at(seed: u32, event: Uuid, since: u32, from: u32, until: u32) -> usize {
    // The page counts in 32 bits.
    let span = (until.saturating_sub(from) as usize).saturating_add(1);
    let picked = Random::from_text(seed, &event.to_string()).below(span);
    (since as usize)
        .saturating_add(from as usize)
        .saturating_add(picked)
}

/// The one that comes "some time" and begins with the newest message. `states` holds what
/// has begun and ended with it already.
fn comes_now(
    turn: &EventTurn,
    states: &HashMap<Uuid, EventState>,
    moment: &dyn Fn() -> Moment,
) -> Option<Uuid> {
    let count = turn.branch.len();
    let state_of = |id: Uuid| states.get(&id).copied().unwrap_or_default();
    let plans = || {
        let events = turn.events.iter();
        events.filter_map(|piece| Some((*piece, piece.plan.as_ref()?)))
    };
    // When it is due, and from when on it waits for nothing but others of its kind.
    let waits = plans().filter_map(|(piece, plan)| {
        if !turn.is_free(piece, plan) || state_of(piece.id) != EventState::NotStarted {
            return None;
        }
        let starts = plan.starts.iter().filter_map(|start| match *start {
            Start::Sometime { since, from, until } => Some((
                due_at(turn.seed, piece.id, since, from, until),
                (since as usize)
                    .saturating_add(until as usize)
                    .saturating_add(WAITS_LONGER),
            )),
            _ => None,
        });
        let (due, last) = starts.min()?;
        (count >= due).then_some((due, last, piece.id))
    });
    let (_, last, event) = waits.min()?;

    let is_late = count >= last;
    let is_in_the_way = plans().any(|(piece, plan)| {
        let is_alike = || {
            let mut starts = plan.starts.iter();
            starts.any(|start| matches!(start, Start::Sometime { .. }))
        };
        match state_of(piece.id) {
            EventState::NotStarted => false,
            EventState::Running { messages: 0 } => true,
            // One that nothing ends by itself could go on for good.
            EventState::Running { .. } => !is_late || (plan.lasts.is_some() && is_alike()),
            EventState::Ended { messages, .. } => messages < REST && (!is_late || is_alike()),
        }
    });
    let fits = || match moment() {
        Moment::Calm => true,
        Moment::Close => is_late,
        Moment::Refused => false,
    };
    (!is_in_the_way && fits()).then_some(event)
}

/// The time for which an event is planned, if the story has come to it just now. Many of
/// them can be put in order by it.
///
/// Nobody notes when an event was written, so a day that was over by then must not
/// begin it. Hence it counts when the story came there.
fn due_since(turn: &EventTurn, event: Uuid, plan: &Plan<Uuid>, state: EventState) -> Option<u64> {
    let last = turn.times.len().checked_sub(1)?;
    let now = turn.times[last].0.filter(|now| !now.looks_back())?;
    if begins_by_time(turn, turn.branch[last]) {
        return None;
    }
    // Whether it came there with the newest message, or could not begin before: another
    // one did, or the user corrected the time afterwards.
    let came_now = |is_there: &dyn Fn(&Clock) -> bool| {
        let known = |at: &usize| turn.times[*at].0.filter(|clock| !clock.looks_back());
        let is_there = |at: &usize| known(at).is_some_and(|clock| is_there(&clock));
        let elsewhere = (0..=last)
            .rev()
            .find(|at| known(at).is_some() && !is_there(at))?;
        let came = (elsewhere + 1..=last).find(is_there)?;
        (came..last)
            .all(|at| turn.times[at].1 || begins_by_time(turn, turn.branch[at]))
            .then_some(())
    };
    let due = plan.starts.iter().filter_map(|start| match *start {
        Start::AtTime {
            day: Some(day),
            time,
        } => {
            let day = u32::from(day);
            if state != EventState::NotStarted || !now.has_come_to(day, time) {
                return None;
            }
            if now.day() != day {
                came_now(&|clock| clock.has_come_to(day, time))?;
            }
            Some(from_the_first(day, time.map_or(0, minute_of)))
        }
        Start::AtTime {
            day: None,
            time: Some(time),
        } => {
            let today = now.day_at(time)?;
            let is_there = |clock: &Clock| clock.day_at(time) == Some(today);
            let did_today = turn
                .branch
                .iter()
                .zip(turn.times)
                .any(|(changes, (at, _))| {
                    at.as_ref().is_some_and(is_there) && begins(changes, event)
                });
            if did_today {
                return None;
            }
            came_now(&is_there)?;
            Some(from_the_first(today, minute_of(time)))
        }
        _ => None,
    });
    due.min()
}

fn begins(changes: &[EventChange], event: Uuid) -> bool {
    let start = EventChange {
        event,
        change: EventStep::Started,
    };
    changes.contains(&start)
}

fn begins_by_time(turn: &EventTurn, changes: &[EventChange]) -> bool {
    let mut events = turn.events.iter().filter(|piece| begins(changes, piece.id));
    events.any(|piece| {
        let mut starts = piece.plan.iter().flat_map(|plan| &plan.starts);
        starts.any(|start| matches!(start, Start::AtTime { .. }))
    })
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
    use super::super::testing::{id, piece, section};
    use super::*;

    const STORM: u128 = 1;
    const CALM: u128 = 2;
    const PASSES: u128 = 5;
    /// Who is in the scene.
    const MIRA: u128 = 7;
    const SEED: u32 = 3;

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
                times: &vec![(None, false); branch.len()],
                found,
                seed: SEED,
                present: &[id(MIRA)],
                untold: &[],
            };
            let appears = |words: &Triggers| !words.any.is_empty();
            advance_events(&turn, &appears, &mut || rolled, &|| Moment::Calm)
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

    fn sometime(number: u128, from: u32, until: u32, lasts: Option<u32>) -> Piece {
        let start = Start::Sometime {
            since: 0,
            from,
            until,
        };
        let mut event = event(number, vec![start]);
        set(&mut event, lasts, Again::Never);
        event
    }

    /// The length of the story at which each of them begins.
    fn begin_at(
        events: &[&Piece],
        length: usize,
        moment: impl Fn(usize) -> Moment,
    ) -> Vec<(u128, usize)> {
        let mut branch: Vec<Vec<EventChange>> = Vec::new();
        let mut begun = Vec::new();
        for count in 1..=length {
            branch.push(Vec::new());
            let stored: Vec<&[EventChange]> = branch.iter().map(Vec::as_slice).collect();
            let turn = EventTurn {
                events,
                branch: &stored,
                times: &vec![(None, false); count],
                found: &[],
                seed: SEED,
                present: &[id(MIRA)],
                untold: &[],
            };
            let changes = advance_events(&turn, &|_| false, &mut || 0.0, &|| moment(count));
            let starts = changes.iter().filter(|one| one.change == START);
            begun.extend(starts.map(|one| (one.event.as_u128(), count)));
            *branch.last_mut().unwrap() = changes;
        }
        begun
    }

    #[test]
    fn a_secret_waits_for_the_one_whose_it_is_and_holds_up_nobody() {
        let secret_of = |whose, number| {
            let mut event = sometime(number, 1, 1, Some(2));
            event.plan.as_mut().unwrap().reveals = Some(inn_protocol::Reveals {
                piece: id(whose),
                section: id(90),
            });
            event.sections = vec![section(
                90,
                "",
                "She is a duchess.",
                inn_protocol::Reader::Narrator,
            )];
            event
        };
        let (away, here) = (secret_of(MIRA + 1, STORM), secret_of(MIRA, CALM));
        let begun = begin_at(&[&away, &here], 200, |_| Moment::Calm);
        assert_eq!(begun.len(), 1);
        assert_eq!(begun[0].0, CALM);
        // Nothing is left of the secret.
        let mut empty = here.clone();
        empty.sections.clear();
        assert_eq!(begin_at(&[&empty], 200, |_| Moment::Calm), []);

        // In whatever way it would begin.
        let mut away = away;
        let plan = away.plan.as_mut().unwrap();
        plan.starts = vec![Start::AfterMessages { messages: 1 }];
        assert_eq!(begin_at(&[&away], 50, |_| Moment::Calm), []);
    }

    #[test]
    fn some_time_is_anywhere_between_the_two_and_stays_there() {
        let at = |seed, event| due_at(seed, id(event), 40, 10, 25);
        let all: Vec<usize> = (0..2_000).map(|seed| at(seed, STORM)).collect();
        for length in 50..=65 {
            let hits = all.iter().filter(|one| **one == length).count();
            assert!((70..190).contains(&hits), "{length}: {hits}");
        }
        assert!(all.iter().all(|one| (50..=65).contains(one)));
        assert_eq!(at(7, STORM), at(7, STORM));
        let alike = (0..2_000).filter(|seed| at(*seed, STORM) == at(*seed, CALM));
        assert!(alike.count() < 250, "two events have moments of their own");
        assert_eq!(due_at(1, id(STORM), 0, 9, 3), 9, "never a panic");
    }

    #[test]
    fn some_time_comes_once_when_it_is_due() {
        let mut storm = sometime(STORM, 5, 30, Some(2));
        set(&mut storm, Some(2), Again::AfterPause { messages: 1 });
        let due = due_at(SEED, storm.id, 0, 5, 30);
        assert_eq!(begin_at(&[&storm], 90, |_| Moment::Calm), [(STORM, due)]);
        storm.usage.enabled = false;
        assert_eq!(begin_at(&[&storm], 90, |_| Moment::Calm), []);
    }

    #[test]
    fn some_time_waits_for_a_calm_moment_but_not_for_good() {
        let storm = sometime(STORM, 10, 10, Some(2));
        let until = |end: usize, before: Moment| {
            let moment = |count| if count < end { before } else { Moment::Calm };
            begin_at(&[&storm], 60, moment)
        };
        assert_eq!(until(14, Moment::Close), [(STORM, 14)]);
        assert_eq!(until(60, Moment::Close), [(STORM, 30)]);
        assert_eq!(until(35, Moment::Refused), [(STORM, 35)], "never into a no");
    }

    #[test]
    fn some_time_gives_way_to_other_events() {
        let storm = sometime(STORM, 10, 10, Some(2));
        let mut calm = event(CALM, vec![Start::AfterMessages { messages: 10 }]);
        set(&mut calm, Some(3), Again::Never);
        // It runs from 10 to 13, and then five more pass.
        let begun = begin_at(&[&storm, &calm], 60, |_| Moment::Calm);
        assert_eq!(begun, [(CALM, 10), (STORM, 18)]);
        // One without an end holds it back only so long.
        set(&mut calm, None, Again::Never);
        let begun = begin_at(&[&storm, &calm], 60, |_| Moment::Calm);
        assert_eq!(begun, [(CALM, 10), (STORM, 30)]);
    }

    #[test]
    fn several_that_come_some_time_come_one_after_the_other() {
        let all: Vec<Piece> = (1..=4).map(|n| sometime(n, 3, 3, Some(14))).collect();
        let all: Vec<&Piece> = all.iter().collect();
        let begun = begin_at(&all, 120, |_| Moment::Calm);
        let at: Vec<usize> = begun.iter().map(|(_, at)| *at).collect();
        assert_eq!(at, [3, 22, 41, 60], "14 messages and a rest of 5");
    }
}
