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
/// How often one player may say in a second what they are doing.
const DOINGS: usize = 5;
/// What one account may report in a day.
const REPORTS: usize = 40;
const REPORTED_BYTES: usize = 100 << 20;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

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
    /// How much each account has reported today, and never what.
    reported: HashMap<Uuid, Vec<(Instant, usize)>>,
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
    unseen: bool,
}

/// A message that came too late: its vault, the newest place it named, and the
/// newest there was.
pub(super) type Tried = (Uuid, i64, i64);

/// How one player's writing went lately.
#[derive(Default)]
struct Turns {
    too_late: u32,
    last_try: Option<(Uuid, i64)>,
    /// When a place was last kept for them.
    kept_at: Option<Instant>,
    messages: Vec<Instant>,
    others: Vec<Instant>,
    doings: Vec<Instant>,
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
            .any(|one| one.player == player && one.tab == tab && !one.unseen)
    }

    fn is_here(&self, player: Uuid) -> bool {
        self.tabs
            .values()
            .any(|one| one.player == player && !one.unseen)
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
        unseen: bool,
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
        let arrives = !unseen && !room.is_here(player);
        let tab = Tab {
            user,
            player,
            tab,
            unseen,
        };
        room.tabs.insert(number, tab);
        if arrives {
            room.changed.send_replace(());
        }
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
        let seen = room.tabs.values().filter(|one| !one.unseen);
        let mut here: Vec<Uuid> = seen.map(|one| one.player).collect();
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

    /// Wakes the others only if it is news to them. To say it again only makes it
    /// last longer.
    pub(super) fn doing(
        &self,
        story: Uuid,
        player: Uuid,
        what: Doing,
        on: bool,
    ) -> Result<(), ApiError> {
        self.within(story, |room, now| {
            let doings = &mut room.turns.entry(player).or_default().doings;
            doings.retain(|at| now < *at + Duration::from_secs(1));
            if doings.len() >= DOINGS {
                return Err(ApiError(ErrorCode::RateLimited));
            }
            doings.push(now);
            let until = now + DOING_FOR;
            let before = match what {
                Doing::Writing if on => room.writing.insert(player, until),
                Doing::Writing => room.writing.remove(&player),
                Doing::Playing => std::mem::replace(&mut room.goes_on, on.then_some(until)),
            };
            if before.is_some_and(|until| now < until) != on {
                room.changed.send_replace(());
            }
            Ok(())
        })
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
            if room.plays != Some(tab) {
                room.plays = Some(tab);
                room.changed.send_replace(());
            }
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

    /// Counts a report for whoever makes it. It must not count for whoever is
    /// reported, or they could use up all the room themselves. In memory only, so
    /// that nothing says who reported.
    pub(super) fn count_report(&self, user: Uuid, bytes: usize) -> Result<(), ApiError> {
        let now = Instant::now();
        let mut inner = self.lock();
        inner.reported.retain(|_, all| {
            all.retain(|(at, _)| now < *at + DAY);
            !all.is_empty()
        });
        let mine = inner.reported.entry(user).or_default();
        let sent: usize = mine.iter().map(|(_, bytes)| bytes).sum();
        if mine.len() >= REPORTS || sent + bytes > REPORTED_BYTES {
            return Err(ApiError(ErrorCode::RateLimited));
        }
        mine.push((now, bytes));
        Ok(())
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
    /// this keeps the next place, so that nobody can hold a story up with it. A
    /// try counts only if it names what was the newest place at the one before,
    /// which an honest browser has fetched by then.
    pub(super) fn came_too_late(&self, story: Uuid, player: Uuid, tried: Tried) {
        self.within(story, |room, now| {
            let turns = room.turns.entry(player).or_default();
            let (vault, seen, newest) = tried;
            let counts = turns
                .last_try
                .is_none_or(|(before, was)| vault != before || seen >= was);
            if !counts {
                return;
            }
            turns.last_try = Some((vault, newest));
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
            let turns = room.turns.entry(player).or_default();
            turns.too_late = 0;
            turns.last_try = None;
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
        let mut news = !gone.unseen && !room.is_here(gone.player);
        if room.plays == Some(gone.tab) && !room.has(gone.player, gone.tab) {
            room.plays = None;
            news = true;
        }
        if !room.tabs.values().any(|one| one.player == gone.player) {
            news |= room.writing.remove(&gone.player).is_some();
        }
        if news {
            room.changed.send_replace(());
        }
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
        let late = |newest| rooms.came_too_late(STORY, WREN, (STORY, newest - 1, newest));
        late(1);
        // The same again, however often, is no other try.
        (0..5).for_each(|_| late(1));
        // Nor are places that were made up.
        rooms.came_too_late(STORY, WREN, (STORY, 0, 9));
        late(2);
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));
        late(3);
        assert_eq!(
            rooms.check_turn(STORY, FINCH),
            refused(ErrorCode::RateLimited)
        );
        assert_eq!(rooms.check_turn(STORY, WREN), Ok(()));
        rooms.message_taken(STORY, WREN);
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));

        // Not again at once, and never for longer than ten seconds.
        (4..7).for_each(late);
        assert_eq!(rooms.check_turn(STORY, FINCH), Ok(()));
        tokio::time::sleep(MINUTE).await;
        (7..10).for_each(late);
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
    async fn an_account_reports_so_much_in_a_day() {
        let rooms = Rooms::default();
        for _ in 0..REPORTS {
            assert_eq!(rooms.count_report(WREN, 1), Ok(()));
        }
        let full = || refused(ErrorCode::RateLimited);
        assert_eq!(rooms.count_report(WREN, 1), full());
        assert_eq!(rooms.count_report(FINCH, REPORTED_BYTES), Ok(()));
        assert_eq!(rooms.count_report(FINCH, 1), full());
        tokio::time::sleep(DAY).await;
        assert_eq!(rooms.count_report(WREN, 1), Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn one_tab_of_the_host_plays_while_it_is_open() {
        let rooms = Rooms::default();
        let (one, two) = (Uuid::from_bytes([4; 16]), Uuid::from_bytes([5; 16]));
        let play = |tab, take| rooms.play(STORY, WREN, tab, take);
        assert_eq!(play(one, true), refused(ErrorCode::Conflict), "not open");
        let first = rooms.enter(STORY, WREN, WREN, one, false).unwrap();
        let _second = rooms.enter(STORY, WREN, WREN, two, false).unwrap();
        assert_eq!(play(one, false), Ok(()));
        assert_eq!(play(two, false), refused(ErrorCode::Conflict));
        // It opens a new request before the old one is noticed gone.
        let again = rooms.enter(STORY, WREN, WREN, one, false).unwrap();
        drop(first);
        assert_eq!(rooms.scene(STORY).plays, Some(one));
        drop(again);
        assert_eq!(rooms.scene(STORY).plays, None);
        assert_eq!(play(two, false), Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn nobody_is_woken_for_nothing() {
        let rooms = Rooms::default();
        let mut seat = rooms
            .enter(STORY, WREN, WREN, Uuid::new_v4(), false)
            .unwrap();
        let mut woken = || {
            let changed = seat.changed.has_changed().unwrap();
            seat.changed.borrow_and_update();
            changed
        };
        let write = |on| rooms.doing(STORY, FINCH, Doing::Writing, on);
        assert_eq!(write(false), Ok(()));
        assert!(!woken());
        assert_eq!(write(true), Ok(()));
        assert!(woken());
        for _ in 2..DOINGS {
            assert_eq!(write(true), Ok(()));
        }
        assert!(!woken());
        assert_eq!(write(false), refused(ErrorCode::RateLimited));
        tokio::time::sleep(DOING_FOR).await;
        // It had run out, so this is news again.
        assert_eq!(write(true), Ok(()));
        assert!(woken());

        let hidden = rooms
            .enter(STORY, FINCH, FINCH, Uuid::new_v4(), true)
            .unwrap();
        assert!(!woken());
        assert_eq!(rooms.scene(STORY).here, [WREN]);
        let second = rooms
            .enter(STORY, FINCH, FINCH, Uuid::new_v4(), false)
            .unwrap();
        assert!(woken());
        assert_eq!(rooms.scene(STORY).here, [WREN, FINCH]);
        drop(second);
        assert!(woken());
        assert_eq!(rooms.scene(STORY).here, [WREN]);
        drop(hidden);
    }

    #[tokio::test(start_paused = true)]
    async fn places_are_limited_and_given_back() {
        let rooms = Rooms::default();
        let enter = |user| rooms.enter(STORY, user, user, Uuid::new_v4(), false);
        let mut seats: Vec<Seat> = (0..FOR_ONE_USER).map(|_| enter(WREN).unwrap()).collect();
        assert!(enter(WREN).is_err());
        seats.push(enter(FINCH).unwrap());
        assert_eq!(rooms.scene(STORY).here, [WREN, FINCH]);
        seats.remove(0);
        assert!(enter(WREN).is_ok());

        assert_eq!(rooms.doing(STORY, FINCH, Doing::Writing, true), Ok(()));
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
