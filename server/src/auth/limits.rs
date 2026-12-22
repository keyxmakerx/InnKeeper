//! Slowing down password guessing.
//!
//! Attempts are counted before the password is checked and before the account
//! is looked up, so an unknown email behaves exactly like a known one, and
//! guesses sent at the same moment cannot slip through together.
//!
//! An account is never locked: the wait has a ceiling. A browser that has
//! signed in to the account before is counted on its own and is not held up by
//! guesses made elsewhere.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use axum::{
    http::header,
    response::{IntoResponse, Response},
};
use inn_protocol::ErrorCode;

use super::token::Hash;
use crate::error::ApiError;

/// Mistakes that cost no waiting.
const FREE_ATTEMPTS: u32 = 5;
/// The longest wait between two attempts.
const MAX_WAIT: Duration = Duration::from_secs(60);
/// Attempts are forgotten after this long without a new one.
const FORGET_AFTER: Duration = Duration::from_secs(60 * 60);
/// The most entries kept in memory.
const MAX_ENTRIES: usize = 10_000;
/// Failed attempts allowed on the whole server in each window, apart from
/// familiar browsers. Limits trying one password on many accounts.
const SERVER_ATTEMPTS: u32 = 300;
const SERVER_WINDOW: Duration = Duration::from_secs(10 * 60);

/// Who is trying: a hash of the email, or of the familiar browser's own mark.
#[derive(Clone, Copy)]
pub struct Who {
    pub key: Hash,
    pub familiar: bool,
}

#[derive(Default)]
pub struct Limits(Mutex<Table>);

#[derive(Default)]
struct Table {
    attempts: HashMap<Hash, Attempts>,
    window: Option<(Instant, u32)>,
}

struct Attempts {
    count: u32,
    last: Instant,
}

impl Attempts {
    /// When the next attempt is allowed.
    fn next(&self) -> Instant {
        let wait = match self.count.checked_sub(FREE_ATTEMPTS) {
            None => Duration::ZERO,
            Some(over) => Duration::from_secs(1 << over.min(10)).min(MAX_WAIT),
        };
        self.last + wait
    }
}

impl Limits {
    /// Counts an attempt, or says how long to wait before trying again.
    pub fn begin(&self, who: Who, now: Instant) -> Result<(), Duration> {
        let mut table = self.0.lock().unwrap_or_else(PoisonError::into_inner);

        let (started, used) = match table.window {
            Some((started, used)) if now < started + SERVER_WINDOW => (started, used),
            _ => (now, 0),
        };
        if !who.familiar && used >= SERVER_ATTEMPTS {
            return Err(started + SERVER_WINDOW - now);
        }

        let old = table
            .attempts
            .get(&who.key)
            .filter(|attempts| now < attempts.last + FORGET_AFTER);
        if let Some(wait) = old.and_then(|a| a.next().checked_duration_since(now))
            && !wait.is_zero()
        {
            return Err(wait);
        }
        let count = old.map_or(0, |attempts| attempts.count).saturating_add(1);

        table.make_room(now);
        table
            .attempts
            .insert(who.key, Attempts { count, last: now });
        table.window = Some((started, used + u32::from(!who.familiar)));
        Ok(())
    }

    /// Takes back the attempt that `begin` counted, and the ones before it.
    pub fn succeeded(&self, who: Who) {
        let mut table = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        table.attempts.remove(&who.key);
        if let Some((_, used)) = &mut table.window
            && !who.familiar
        {
            *used = used.saturating_sub(1);
        }
    }
}

/// The answer to an attempt that came too early. It says how long to wait.
pub fn too_soon(wait: Duration) -> Response {
    let seconds = wait.as_secs() + 1;
    (
        [(header::RETRY_AFTER, seconds.to_string())],
        ApiError(ErrorCode::RateLimited),
    )
        .into_response()
}

impl Table {
    fn make_room(&mut self, now: Instant) {
        if self.attempts.len() < MAX_ENTRIES {
            return;
        }
        self.attempts
            .retain(|_, attempts| now < attempts.last + FORGET_AFTER);
        // Drop the entry with the fewest attempts, so that flooding the table
        // does not clear the accounts under attack.
        if self.attempts.len() >= MAX_ENTRIES
            && let Some(key) = self
                .attempts
                .iter()
                .min_by_key(|(_, attempts)| attempts.count)
                .map(|(key, _)| *key)
        {
            self.attempts.remove(&key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn who(n: u32, familiar: bool) -> Who {
        let mut key = [0; 32];
        key[..4].copy_from_slice(&n.to_le_bytes());
        key[4] = familiar.into();
        Who { key, familiar }
    }

    #[test]
    fn waits_grow_to_a_ceiling_and_never_become_a_lock() {
        let limits = Limits::default();
        let mut now = Instant::now();
        for _ in 0..FREE_ATTEMPTS {
            assert_eq!(limits.begin(who(1, false), now), Ok(()));
        }
        let mut waits = Vec::new();
        for _ in 0..10 {
            let wait = limits.begin(who(1, false), now).unwrap_err();
            waits.push(wait.as_secs());
            now += wait;
            assert_eq!(limits.begin(who(1, false), now), Ok(()));
        }
        assert_eq!(waits, [1, 2, 4, 8, 16, 32, 60, 60, 60, 60]);
    }

    #[test]
    fn success_and_time_clear_the_count() {
        let limits = Limits::default();
        let now = Instant::now();
        let fill = |now| while limits.begin(who(1, false), now).is_ok() {};
        fill(now);
        assert_eq!(limits.begin(who(1, false), now + FORGET_AFTER), Ok(()));
        fill(now + FORGET_AFTER);
        limits.succeeded(who(1, false));
        assert_eq!(limits.begin(who(1, false), now + FORGET_AFTER), Ok(()));
    }

    #[test]
    fn guessing_across_accounts_is_limited_but_familiar_browsers_get_in() {
        let limits = Limits::default();
        let now = Instant::now();
        for n in 0..SERVER_ATTEMPTS {
            assert_eq!(limits.begin(who(n, false), now), Ok(()));
        }
        assert!(limits.begin(who(9_999, false), now).is_err());
        assert_eq!(limits.begin(who(0, true), now), Ok(()));
        let later = now + SERVER_WINDOW;
        assert_eq!(limits.begin(who(9_999, false), later), Ok(()));
    }

    #[test]
    fn the_table_stays_small_and_keeps_accounts_under_attack() {
        let limits = Limits::default();
        let now = Instant::now();
        while limits.begin(who(0, true), now).is_ok() {}
        for n in 1..MAX_ENTRIES as u32 + 50 {
            assert_eq!(limits.begin(who(n, true), now), Ok(()));
        }
        assert_eq!(limits.0.lock().unwrap().attempts.len(), MAX_ENTRIES);
        assert!(limits.begin(who(0, true), now).is_err());
    }
}
