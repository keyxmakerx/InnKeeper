//! What happens in shared stories right now: who is here, who is writing, which of
//! the host's tabs plays, and who is next. In memory only, and never logged.

use std::{
    collections::HashMap,
    fmt,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use inn_protocol::{Doing, ErrorCode};
use tokio::{sync::watch, time::Instant};
use uuid::Uuid;

use crate::error::ApiError;

/// Open requests for news.
const FOR_ONE_USER: usize = 8;
const FOR_EVERYONE: usize = 500;
/// What somebody does counts as over unless they say it again.
const DOING_FOR: Duration = Duration::from_secs(10);
/// Somebody who came too late this often gets the next place to themselves.
const TOO_LATE: u32 = 3;
const KEPT_FOR: Duration = Duration::from_secs(10);
const MINUTE: Duration = Duration::from_secs(60);
/// How much each player but the host may send in a minute.
const MESSAGES: usize = 10;
const OTHERS: usize = 60;

#[derive(Clone, Default)]
pub struct Rooms(Arc<Mutex<Inner>>);

impl fmt::Debug for Rooms {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Rooms")
    }
}

#[derive(Default)]
struct Inner {
    rooms: HashMap<Uuid, Room>,
    next: u64,
    closed: bool,
}

struct Room {
    changed: watch::Sender<()>,
    tabs: HashMap<u64, Tab>,
    writing: HashMap<Uuid, Instant>,
    goes_on: Option<Instant>,
    plays: Option<Uuid>,
    turns: HashMap<Uuid, Turns>,
    kept: Option<(Uuid, Instant)>,
    used: Instant,
}

struct Tab {
    user: Uuid,
    player: Uuid,
    tab: Uuid,
}

/// How one player's writing went lately.
#[derive(Default)]
struct Turns {
    too_late: u32,
    /// When a place was last kept for them.
    kept_at: Option<Instant>,
    messages: Vec<Instant>,
    others: Vec<Instant>,
}

impl Room {
    fn new() -> Self {
        Self {
            changed: watch::Sender::new(()),
            tabs: HashMap::new(),
            writing: HashMap::new(),
            goes_on: None,
            plays: None,
            turns: HashMap::new(),
            kept: None,
            used: Instant::now(),
        }
    }

    fn has(&self, player: Uuid, tab: Uuid) -> bool {
        self.tabs
            .values()
            .any(|one| one.player == player && one.tab == tab)
    }
}

/// What is going on in one story.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Scene {
    pub here: Vec<Uuid>,
    pub writing: Vec<Uuid>,
    pub goes_on: bool,
    pub plays: Option<Uuid>,
}

impl Rooms {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn within<T>(&self, story: Uuid, work: impl FnOnce(&mut Room, Instant) -> T) -> T {
        let now = Instant::now();
        let mut inner = self.lock();
        // Forget where nobody is and nothing happened for a while.
        inner
            .rooms
            .retain(|_, room| !room.tabs.is_empty() || now < room.used + MINUTE);
        let room = inner.rooms.entry(story).or_insert_with(Room::new);
        room.used = now;
        work(room, now)
    }

    /// Tells everybody in the story to look again.
    pub(super) fn changed(&self, story: Uuid) {
        if let Some(room) = self.lock().rooms.get(&story) {
            room.changed.send_replace(());
        }
    }

    /// Ends every open request, so that the server can stop.
    pub fn close(&self) {
        let mut inner = self.lock();
        inner.closed = true;
        inner.rooms.clear();
    }

    pub(super) fn enter(
        &self,
        story: Uuid,
        user: Uuid,
        player: Uuid,
        tab: Uuid,
    ) -> Result<Seat, ApiError> {
        let mut inner = self.lock();
        let tabs = || inner.rooms.values().flat_map(|room| room.tabs.values());
        if inner.closed
            || tabs().count() >= FOR_EVERYONE
            || tabs().filter(|one| one.user == user).count() >= FOR_ONE_USER
        {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        inner.next += 1;
        let number = inner.next;
        let room = inner.rooms.entry(story).or_insert_with(Room::new);
        room.tabs.insert(number, Tab { user, player, tab });
        room.changed.send_replace(());
        Ok(Seat {
            rooms: self.clone(),
            story,
            number,
            changed: room.changed.subscribe(),
        })
    }

    pub(super) fn scene(&self, story: Uuid) -> Scene {
        let now = Instant::now();
        let inner = self.lock();
        let Some(room) = inner.rooms.get(&story) else {
            return Scene::default();
        };
        let mut here: Vec<Uuid> = room.tabs.values().map(|one| one.player).collect();
        here.sort_unstable();
        here.dedup();
        let writing = room.writing.iter().filter(|(_, until)| now < **until);
        let mut writing: Vec<Uuid> = writing.map(|(player, _)| *player).collect();
        writing.sort_unstable();
        Scene {
            here,
            writing,
            goes_on: room.goes_on.is_some_and(|until| now < until),
            plays: room.plays,
        }
    }

    pub(super) fn doing(&self, story: Uuid, player: Uuid, what: Doing, on: bool) {
        self.within(story, |room, now| {
            let until = now + DOING_FOR;
            match what {
                Doing::Writing => {
                    room.writing.retain(|_, until| now < *until);
                    if on {
                        room.writing.insert(player, until);
                    } else {
                        room.writing.remove(&player);
                    }
                }
                Doing::Playing => room.goes_on = on.then_some(until),
            }
            room.changed.send_replace(());
        });
    }

    /// Lets one of the host's tabs play. It has to be listening.
    pub(super) fn play(
        &self,
        story: Uuid,
        host: Uuid,
        tab: Uuid,
        take: bool,
    ) -> Result<(), ApiError> {
        self.within(story, |room, _| {
            let busy = room.plays.is_some_and(|plays| plays != tab);
            if !room.has(host, tab) || (busy && !take) {
                return Err(ApiError(ErrorCode::Conflict));
            }
            room.plays = Some(tab);
            room.changed.send_replace(());
            Ok(())
        })
    }

    /// Counts what a player sends, and refuses too much of it.
    pub(super) fn count(
        &self,
        story: Uuid,
        player: Uuid,
        messages: usize,
        others: usize,
    ) -> Result<(), ApiError> {
        self.within(story, |room, now| {
            let turns = room.turns.entry(player).or_default();
            for (sent, more, most) in [
                (&mut turns.messages, messages, MESSAGES),
                (&mut turns.others, others, OTHERS),
            ] {
                sent.retain(|at| now < *at + MINUTE);
                if more > 0 && sent.len() + more > most {
                    return Err(ApiError(ErrorCode::RateLimited));
                }
            }
            turns.messages.extend(vec![now; messages]);
            turns.others.extend(vec![now; others]);
            Ok(())
        })
    }

    /// Refuses a new message while the next place is kept for somebody else.
    pub(super) fn check_turn(&self, story: Uuid, player: Uuid) -> Result<(), ApiError> {
        self.within(story, |room, now| match room.kept {
            Some((other, until)) if other != player && now < until => {
                Err(ApiError(ErrorCode::RateLimited))
            }
            _ => Ok(()),
        })
    }

    /// Somebody else's message was faster. At most once a minute for each player
    /// this keeps the next place, so that nobody can hold a story up with it.
    pub(super) fn came_too_late(&self, story: Uuid, player: Uuid) {
        self.within(story, |room, now| {
            let turns = room.turns.entry(player).or_default();
            turns.too_late += 1;
            let free = room.kept.is_none_or(|(_, until)| now >= until);
            let lately = turns.kept_at.is_some_and(|at| now < at + MINUTE);
            if turns.too_late >= TOO_LATE && free && !lately {
                turns.kept_at = Some(now);
                room.kept = Some((player, now + KEPT_FOR));
            }
        });
    }

    pub(super) fn message_taken(&self, story: Uuid, player: Uuid) {
        self.within(story, |room, _| {
            room.writing.remove(&player);
            room.turns.entry(player).or_default().too_late = 0;
            if room.kept.is_some_and(|(kept, _)| kept == player) {
                room.kept = None;
            }
        });
    }
}

/// One open request for news. Leaves the room when dropped.
pub(super) struct Seat {
    rooms: Rooms,
    pub story: Uuid,
    number: u64,
    changed: watch::Receiver<()>,
}

impl Seat {
    /// False once the server is stopping.
    pub async fn wait(&mut self) -> bool {
        self.changed.changed().await.is_ok()
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut inner = self.rooms.lock();
        let Some(room) = inner.rooms.get_mut(&self.story) else {
            return;
        };
        let Some(gone) = room.tabs.remove(&self.number) else {
            return;
        };
        // The same tab may have come back before the old request was noticed gone.
        if room.plays == Some(gone.tab) && !room.has(gone.player, gone.tab) {
            room.plays = None;
        }
        if !room.tabs.values().any(|one| one.player == gone.player) {
            room.writing.remove(&gone.player);
        }
        room.changed.send_replace(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STORY: Uuid = Uuid::from_bytes([1; 16]);
    const WREN: Uuid = Uuid::from_bytes([2; 16]);
    const FINCH: Uuid = Uuid::from_bytes([3; 16]);

    const fn refused<T>(code: ErrorCode) -> Result<T, ApiError> {
        Err(ApiError(code))
    }

    #[tokio::test(start_paused = true)]
    async fn whoever_is_too_late_three_times_goes_next() {
        let rooms = Rooms::default();
        for _ in 0..2 {
            rooms.came_too_late(STORY, WREN);
        }
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));
        rooms.came_too_late(STORY, WREN);
        assert_eq!(
            rooms.check_turn(STORY, FINCH),
            refused(ErrorCode::RateLimited)
        );
        assert_eq!(rooms.check_turn(STORY, WREN), Ok(()));
        rooms.message_taken(STORY, WREN);
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));

        // Not again at once, and never for longer than ten seconds.
        let again = || (0..3).for_each(|_| rooms.came_too_late(STORY, WREN));
        again();
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));
        tokio::time::sleep(MINUTE).await;
        again();
        assert!(rooms.check_turn(STORY, FINCH).is_err());
        tokio::time::sleep(KEPT_FOR).await;
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn a_player_sends_so_much_and_no_more() {
        let rooms = Rooms::default();
        for _ in 0..MESSAGES {
            assert_eq!(rooms.count(STORY, WREN, 1, 0), Ok(()));
        }
        assert!(rooms.count(STORY, WREN, 1, 0).is_err());
        assert_eq!(rooms.count(STORY, WREN, 0, 1), Ok(()));
        assert_eq!(rooms.count(STORY, FINCH, 1, 0), Ok(()));
        tokio::time::sleep(MINUTE).await;
        assert_eq!(rooms.count(STORY, WREN, 1, 0), Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn one_tab_of_the_host_plays_while_it_is_open() {
        let rooms = Rooms::default();
        let (one, two) = (Uuid::from_bytes([4; 16]), Uuid::from_bytes([5; 16]));
        let play = |tab, take| rooms.play(STORY, WREN, tab, take);
        assert_eq!(play(one, true), refused(ErrorCode::Conflict), "not open");
        let first = rooms.enter(STORY, WREN, WREN, one).unwrap();
        let _second = rooms.enter(STORY, WREN, WREN, two).unwrap();
        assert_eq!(play(one, false), Ok(()));
        assert_eq!(play(two, false), refused(ErrorCode::Conflict));
        // It opens a new request before the old one is noticed gone.
        let again = rooms.enter(STORY, WREN, WREN, one).unwrap();
        drop(first);
        assert_eq!(rooms.scene(STORY).plays, Some(one));
        drop(again);
        assert_eq!(rooms.scene(STORY).plays, None);
        assert_eq!(play(two, false), Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn places_are_limited_and_given_back() {
        let rooms = Rooms::default();
        let enter = |user| rooms.enter(STORY, user, user, Uuid::new_v4());
        let mut seats: Vec<Seat> = (0..FOR_ONE_USER).map(|_| enter(WREN).unwrap()).collect();
        assert!(enter(WREN).is_err());
        seats.push(enter(FINCH).unwrap());
        assert_eq!(rooms.scene(STORY).here, [WREN, FINCH]);
        seats.remove(0);
        assert!(enter(WREN).is_ok());

        rooms.doing(STORY, FINCH, Doing::Writing, true);
        assert_eq!(rooms.scene(STORY).writing, [FINCH]);
        tokio::time::sleep(DOING_FOR).await;
        assert_eq!(rooms.scene(STORY), {
            let here = vec![WREN, FINCH];
            Scene {
                here,
                ..Scene::default()
            }
        });

        rooms.close();
        let mut last = seats.pop().unwrap();
        // What was announced before still counts once.
        while last.wait().await {}
        assert!(enter(FINCH).is_err());
    }
}
