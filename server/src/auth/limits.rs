//! Slowing down password guessing.
//!
//! Attempts are counted before the password is checked and before the account
//! is looked up, so an unknown email behaves exactly like a known one, and
//! guesses sent at the same moment cannot slip through together.
//!
//! An account is never locked: the wait has a ceiling. A browser that has
//! signed in to the account before is counted on its own and is not held up by
//! guesses made elsewhere.
//!
//! When the visitor's network address is known, each address also has its own
//! allowance, and guesses from one address do not slow another. Many failures
//! on the whole server slow new sign-ins down but never refuse them outright.

use std::{
    collections::HashMap,
    net::IpAddr,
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
/// Failed attempts allowed from one address in each window. Limits trying one
/// password on many accounts. Familiar browsers are not counted here or below.
const ADDRESS_ATTEMPTS: u32 = 30;
/// Failed attempts on the whole server in each window before more are slowed.
const SERVER_ATTEMPTS: u32 = 300;
const WINDOW: Duration = Duration::from_secs(10 * 60);
const SLOWED_BY: Duration = Duration::from_secs(1);

/// Who is trying: a hash of the email and address, or of the familiar browser's
/// own mark.
#[derive(Clone, Copy)]
pub struct Who {
    pub key: Hash,
    pub familiar: bool,
    pub address: Option<IpAddr>,
}

#[derive(Default)]
pub struct Limits {
    table: Mutex<Table>,
}

#[derive(Default)]
struct Table {
    attempts: HashMap<Hash, Attempts>,
    addresses: HashMap<IpAddr, Window>,
    server: Option<Window>,
}

/// Failures since a moment.
#[derive(Clone, Copy)]
struct Window {
    started: Instant,
    used: u32,
}

impl Window {
    /// The window as it is now, or a new one if it has run out.
    fn at(old: Option<Self>, now: Instant) -> Self {
        old.filter(|window| now < window.started + WINDOW)
            .unwrap_or(Self {
                started: now,
                used: 0,
            })
    }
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
    /// Counts an attempt, or says how long to wait before trying again. Takes a
    /// moment longer while the whole server is seeing many failures.
    pub async fn attempt(&self, who: Who) -> Result<(), Duration> {
        if self.begin(who, Instant::now())? {
            tokio::time::sleep(SLOWED_BY).await;
        }
        Ok(())
    }

    /// Counts an attempt and says whether to slow it down.
    fn begin(&self, who: Who, now: Instant) -> Result<bool, Duration> {
        let mut table = self.table.lock().unwrap_or_else(PoisonError::into_inner);

        let address = who.address.filter(|_| !who.familiar).map(|ip| {
            let window = Window::at(table.addresses.get(&ip).copied(), now);
            (ip, window)
        });
        if let Some((_, window)) = address
            && window.used >= ADDRESS_ATTEMPTS
        {
            return Err(window.started + WINDOW - now);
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
        if let Some((ip, mut window)) = address {
            window.used += 1;
            table.addresses.insert(ip, window);
        }
        if who.familiar {
            return Ok(false);
        }
        let mut server = Window::at(table.server, now);
        server.used = server.used.saturating_add(1);
        table.server = Some(server);
        Ok(server.used > SERVER_ATTEMPTS)
    }

    /// Takes back the attempt that `begin` counted, and the ones before it.
    pub fn succeeded(&self, who: Who) {
        let mut table = self.table.lock().unwrap_or_else(PoisonError::into_inner);
        table.attempts.remove(&who.key);
        if who.familiar {
            return;
        }
        if let Some(window) = who.address.and_then(|ip| table.addresses.get_mut(&ip)) {
            window.used = window.used.saturating_sub(1);
        }
        if let Some(window) = &mut table.server {
            window.used = window.used.saturating_sub(1);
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
        if self.addresses.len() >= MAX_ENTRIES {
            self.addresses
                .retain(|_, window| now < window.started + WINDOW);
            if self.addresses.len() >= MAX_ENTRIES
                && let Some(ip) = self
                    .addresses
                    .iter()
                    .min_by_key(|(_, window)| window.used)
                    .map(|(ip, _)| *ip)
            {
                self.addresses.remove(&ip);
            }
        }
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
        Who {
            key,
            familiar,
            address: None,
        }
    }

    #[test]
    fn waits_grow_to_a_ceiling_and_never_become_a_lock() {
        let limits = Limits::default();
        let mut now = Instant::now();
        for _ in 0..FREE_ATTEMPTS {
            assert_eq!(limits.begin(who(1, false), now), Ok(false));
        }
        let mut waits = Vec::new();
        for _ in 0..10 {
            let wait = limits.begin(who(1, false), now).unwrap_err();
            waits.push(wait.as_secs());
            now += wait;
            assert_eq!(limits.begin(who(1, false), now), Ok(false));
        }
        assert_eq!(waits, [1, 2, 4, 8, 16, 32, 60, 60, 60, 60]);
    }

    #[test]
    fn success_and_time_clear_the_count() {
        let limits = Limits::default();
        let now = Instant::now();
        let fill = |now| while limits.begin(who(1, false), now).is_ok() {};
        fill(now);
        assert_eq!(limits.begin(who(1, false), now + FORGET_AFTER), Ok(false));
        fill(now + FORGET_AFTER);
        limits.succeeded(who(1, false));
        assert_eq!(limits.begin(who(1, false), now + FORGET_AFTER), Ok(false));
    }

    #[test]
    fn guessing_across_accounts_is_limited_by_address() {
        let from = |n, last, familiar| Who {
            address: Some([203, 0, 113, last].into()),
            ..who(n, familiar)
        };
        let limits = Limits::default();
        let now = Instant::now();
        for n in 0..ADDRESS_ATTEMPTS {
            assert_eq!(limits.begin(from(n, 1, false), now), Ok(false));
        }
        assert_eq!(limits.begin(from(99, 1, false), now), Err(WINDOW));
        assert_eq!(limits.begin(from(99, 1, true), now), Ok(false));
        assert_eq!(limits.begin(from(99, 2, false), now), Ok(false));
        assert_eq!(limits.begin(from(99, 1, false), now + WINDOW), Ok(false));
        // Success does not use up the allowance.
        for n in 0..ADDRESS_ATTEMPTS * 2 {
            assert_eq!(limits.begin(from(n, 3, false), now), Ok(false));
            limits.succeeded(from(n, 3, false));
        }
    }

    #[test]
    fn many_failures_slow_new_sign_ins_but_never_refuse_them() {
        let limits = Limits::default();
        let now = Instant::now();
        for n in 0..SERVER_ATTEMPTS {
            assert_eq!(limits.begin(who(n, false), now), Ok(false));
        }
        assert_eq!(limits.begin(who(9_999, false), now), Ok(true));
        assert_eq!(limits.begin(who(0, true), now), Ok(false));
        let later = now + WINDOW;
        assert_eq!(limits.begin(who(8_888, false), later), Ok(false));
    }

    #[test]
    fn the_table_stays_small_and_keeps_accounts_under_attack() {
        let limits = Limits::default();
        let now = Instant::now();
        while limits.begin(who(0, true), now).is_ok() {}
        for n in 1..MAX_ENTRIES as u32 + 50 {
            assert_eq!(limits.begin(who(n, true), now), Ok(false));
        }
        assert_eq!(limits.table.lock().unwrap().attempts.len(), MAX_ENTRIES);
        assert!(limits.begin(who(0, true), now).is_err());
    }
}
