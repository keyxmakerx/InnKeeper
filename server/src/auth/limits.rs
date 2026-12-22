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
//! allowance, and a few guesses from one address do not slow another. Guesses
//! at one account are still counted together, wherever they come from, with a
//! later start. Many failures on the whole server slow new sign-ins down but
//! never refuse them outright.

use std::{
    collections::HashMap,
    hash,
    net::{IpAddr, Ipv6Addr},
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
pub const FREE_ATTEMPTS: u32 = 5;
/// The same for one account over all new browsers and addresses together. High
/// enough that a stranger has to work at it before the owner's next new device
/// waits at all.
const ACCOUNT_FREE_ATTEMPTS: u32 = 50;
/// The longest wait between two attempts.
const MAX_WAIT: Duration = Duration::from_secs(60);
/// The same for codes from an authenticator.
const MAX_CODE_WAIT: Duration = Duration::from_secs(10 * 60);
/// Attempts are forgotten after this long without a new one.
const FORGET_AFTER: Duration = Duration::from_secs(60 * 60);
/// The most entries kept in memory.
const MAX_ENTRIES: usize = 10_000;
/// Failed attempts allowed from one address in each window. Limits trying one
/// password on many accounts. Familiar browsers are not counted here or below.
const ADDRESS_ATTEMPTS: u32 = 30;
/// The same for a /48 of IPv6, which one customer can often get whole.
const SITE_ATTEMPTS: u32 = 120;
/// Failed attempts on the whole server in each window before more are slowed.
const SERVER_ATTEMPTS: u32 = 300;
const WINDOW: Duration = Duration::from_secs(10 * 60);
const SLOWED_BY: Duration = Duration::from_secs(1);

/// Who is trying: a hash of the email and address, or of the familiar browser's
/// own mark.
#[derive(Clone, Copy)]
pub struct Who {
    pub key: Hash,
    /// Stands for the account, wherever the attempt comes from. None if `key`
    /// already does.
    pub account: Option<Hash>,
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
    accounts: HashMap<Hash, Attempts>,
    addresses: HashMap<Block, Window>,
    server: Option<Window>,
}

/// A range of addresses, by its first address and the length of its prefix.
type Block = (IpAddr, u32);

/// The ranges an address is counted under, and how much each may use.
fn blocks(ip: IpAddr) -> impl Iterator<Item = (Block, u32)> {
    let site = match ip {
        IpAddr::V4(_) => None,
        IpAddr::V6(ip) => {
            let first = Ipv6Addr::from_bits(ip.to_bits() & (u128::MAX << 80));
            Some(((first.into(), 48), SITE_ATTEMPTS))
        }
    };
    [((ip, 128), ADDRESS_ATTEMPTS)].into_iter().chain(site)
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

#[derive(Clone, Copy)]
struct Attempts {
    count: u32,
    last: Instant,
}

impl Attempts {
    /// The record with one more attempt, or how long to wait before that.
    fn more(
        old: Option<&Self>,
        free: u32,
        longest: Duration,
        now: Instant,
    ) -> Result<Self, Duration> {
        let old = old.filter(|attempts| now < attempts.last + FORGET_AFTER);
        let count = old.map_or(0, |attempts| attempts.count);
        if let Some(old) = old
            && let Some(over) = count.checked_sub(free)
        {
            let wait = Duration::from_secs(1 << over.min(10)).min(longest);
            let left = (old.last + wait).saturating_duration_since(now);
            if !left.is_zero() {
                return Err(left);
            }
        }
        Ok(Self {
            count: count.saturating_add(1),
            last: now,
        })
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

        // Look at every limit first, so that a refused attempt counts nowhere.
        let address = who.address.filter(|_| !who.familiar);
        let mut windows = Vec::new();
        for (block, allowed) in address.into_iter().flat_map(blocks) {
            let mut window = Window::at(table.addresses.get(&block).copied(), now);
            if window.used >= allowed {
                return Err(window.started + WINDOW - now);
            }
            window.used += 1;
            windows.push((block, window));
        }
        let attempts = Attempts::more(table.attempts.get(&who.key), FREE_ATTEMPTS, MAX_WAIT, now)?;
        let account = match who.account.filter(|_| !who.familiar) {
            Some(key) => {
                let old = table.accounts.get(&key);
                Some((
                    key,
                    Attempts::more(old, ACCOUNT_FREE_ATTEMPTS, MAX_WAIT, now)?,
                ))
            }
            None => None,
        };

        insert(&mut table.attempts, who.key, attempts, now);
        if let Some((key, attempts)) = account {
            insert(&mut table.accounts, key, attempts, now);
        }
        for (block, window) in windows {
            insert(&mut table.addresses, block, window, now);
        }
        if who.familiar {
            return Ok(false);
        }
        let mut server = Window::at(table.server, now);
        server.used = server.used.saturating_add(1);
        table.server = Some(server);
        Ok(server.used > SERVER_ATTEMPTS)
    }

    /// Takes back the attempt that `begin` counted, and those before it by the
    /// same `key`. Failures elsewhere stay on the account's record.
    pub fn succeeded(&self, who: Who) {
        let mut table = self.table.lock().unwrap_or_else(PoisonError::into_inner);
        table.attempts.remove(&who.key);
        if who.familiar {
            return;
        }
        if let Some(attempts) = who.account.and_then(|key| table.accounts.get_mut(&key)) {
            attempts.count = attempts.count.saturating_sub(1);
        }
        for (block, _) in who.address.into_iter().flat_map(blocks) {
            if let Some(window) = table.addresses.get_mut(&block) {
                window.used = window.used.saturating_sub(1);
            }
        }
        if let Some(window) = &mut table.server {
            window.used = window.used.saturating_sub(1);
        }
    }
}

/// Codes from an authenticator, counted by account wherever they come from. Six
/// digits are few. Only someone who knows the password gets to be counted here.
#[derive(Default)]
pub struct CodeLimits(Mutex<HashMap<Hash, Attempts>>);

impl CodeLimits {
    /// Counts an attempt. Returns the count so far, or how long to wait.
    pub fn attempt(&self, account: Hash) -> Result<u32, Duration> {
        self.begin(account, Instant::now())
    }

    fn begin(&self, account: Hash, now: Instant) -> Result<u32, Duration> {
        let mut table = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let old = table.get(&account);
        let attempts = Attempts::more(old, FREE_ATTEMPTS, MAX_CODE_WAIT, now)?;
        insert(&mut table, account, attempts, now);
        Ok(attempts.count)
    }

    pub fn succeeded(&self, account: Hash) {
        let mut table = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        table.remove(&account);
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

/// Something counted, that is forgotten after a while.
trait Record {
    fn count(&self) -> u32;
    fn ends(&self) -> Instant;
}

impl Record for Attempts {
    fn count(&self) -> u32 {
        self.count
    }
    fn ends(&self) -> Instant {
        self.last + FORGET_AFTER
    }
}

impl Record for Window {
    fn count(&self) -> u32 {
        self.used
    }
    fn ends(&self) -> Instant {
        self.started + WINDOW
    }
}

/// Stores a record and keeps the table small. A full table drops the record with
/// the lowest count, so that flooding it does not clear the accounts under
/// attack.
fn insert<K, V>(table: &mut HashMap<K, V>, key: K, record: V, now: Instant)
where
    K: Copy + Eq + hash::Hash,
    V: Record,
{
    if table.len() >= MAX_ENTRIES && !table.contains_key(&key) {
        table.retain(|_, record| now < record.ends());
        if table.len() >= MAX_ENTRIES
            && let Some(lowest) = table
                .iter()
                .min_by_key(|(_, record)| record.count())
                .map(|(key, _)| *key)
        {
            table.remove(&lowest);
        }
    }
    table.insert(key, record);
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
            account: None,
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
    fn one_account_is_counted_over_all_addresses() {
        // Every attempt from another /48, so that nothing else limits them.
        let from = |n: u16, account: u8| Who {
            account: Some([account; 32]),
            address: Some(Ipv6Addr::new(0x2001, 0xdb8, n, 0, 0, 0, 0, 0).into()),
            ..who(n.into(), false)
        };
        let limits = Limits::default();
        let now = Instant::now();
        let mut allowed = 0;
        for n in 0..3_000 {
            allowed += u32::from(limits.begin(from(n, 1), now).is_ok());
        }
        assert_eq!(allowed, ACCOUNT_FREE_ATTEMPTS);
        // Neither other accounts nor a browser that is known wait for this.
        assert_eq!(limits.begin(from(3_000, 2), now), Ok(false));
        let known = Who {
            familiar: true,
            ..from(3_001, 1)
        };
        assert_eq!(limits.begin(known, now), Ok(false));
        // The wait has a ceiling, and a success takes back only itself.
        let mut later = now;
        for n in 4_000..4_020 {
            let wait = limits.begin(from(n, 1), later).unwrap_err();
            assert!(wait <= MAX_WAIT);
            later += wait;
            assert!(limits.begin(from(n, 1), later).is_ok());
        }
        limits.succeeded(from(4_019, 1));
        assert!(limits.begin(from(5_000, 1), later).is_err());
    }

    #[test]
    fn waits_for_codes_grow_to_ten_minutes() {
        let limits = CodeLimits::default();
        let mut now = Instant::now();
        for n in 1..=FREE_ATTEMPTS {
            assert_eq!(limits.begin([1; 32], now), Ok(n));
        }
        let mut waits = Vec::new();
        for _ in 0..12 {
            let wait = limits.begin([1; 32], now).unwrap_err();
            waits.push(wait.as_secs());
            now += wait;
            assert!(limits.begin([1; 32], now).is_ok());
        }
        assert_eq!(waits, [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 600, 600]);
        assert_eq!(limits.begin([2; 32], now), Ok(1));
        limits.succeeded([1; 32]);
        assert_eq!(limits.begin([1; 32], now), Ok(1));
    }

    #[test]
    fn a_large_ipv6_network_has_one_allowance() {
        let from = |site, home: u16| Who {
            address: Some(Ipv6Addr::new(0x2001, 0xdb8, site, home, 0, 0, 0, 0).into()),
            ..who(u32::from(home), false)
        };
        let limits = Limits::default();
        let now = Instant::now();
        let allowed = (0..1_000).filter(|n| limits.begin(from(1, *n), now).is_ok());
        assert_eq!(allowed.count(), SITE_ATTEMPTS as usize);
        assert!(limits.begin(from(2, 1), now).is_ok());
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
