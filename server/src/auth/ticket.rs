//! Notes the server gives to the browser and gets back a moment later, such as
//! "the password was right, now ask for the code". They are encrypted, so the
//! browser can neither read nor change them, and a flood of requests leaves
//! nothing behind here. Only tickets that led to something are remembered, until
//! they run out, so that none works twice.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
};

use inn_protocol::{ErrorCode, Private};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use super::{Auth, now, token};
use crate::{
    error::ApiError,
    input::{some_bytes, to_base64},
};

const MAX: usize = 12 * 1024;

/// What a ticket is for. One kind never passes for another.
#[derive(Clone, Copy)]
pub enum Purpose {
    SecondFactor,
    NewAuthenticator,
    NewPasskey,
    PasskeySignIn,
    ConfirmPasskey,
    JoinPasskey,
    JoinPasskeyMade,
    NewAdminPasskey,
    AdminPasskeySignIn,
    ConfirmAdminPasskey,
}

impl Purpose {
    /// In seconds. Someone who joins also writes down a recovery code.
    const fn valid_for(self) -> i64 {
        match self {
            Self::JoinPasskey | Self::JoinPasskeyMade => 30 * 60,
            _ => 5 * 60,
        }
    }

    const fn place(self) -> &'static [u8] {
        match self {
            Self::SecondFactor => b"second-factor",
            Self::NewAuthenticator => b"new-authenticator",
            Self::NewPasskey => b"new-passkey",
            Self::PasskeySignIn => b"passkey-sign-in",
            Self::ConfirmPasskey => b"confirm-passkey",
            Self::JoinPasskey => b"join-passkey",
            Self::JoinPasskeyMade => b"join-passkey-made",
            Self::NewAdminPasskey => b"new-admin-passkey",
            Self::AdminPasskeySignIn => b"admin-passkey-sign-in",
            Self::ConfirmAdminPasskey => b"confirm-admin-passkey",
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Ticket<T> {
    id: [u8; 16],
    until: i64,
    pub note: T,
}

/// Tickets that have been used, and when they run out.
#[derive(Default)]
pub struct Used(Mutex<HashMap<[u8; 16], i64>>);

impl Auth {
    pub(super) fn ticket(
        &self,
        purpose: Purpose,
        note: impl Serialize,
    ) -> Result<Private<String>, ApiError> {
        let until = now() + purpose.valid_for();
        let id = token::random()?;
        let text = serde_json::to_vec(&Ticket { id, until, note })
            .map_err(|_| ApiError(ErrorCode::Internal))?;
        let sealed = self.0.tickets.lock(purpose.place(), &text)?;
        Ok(to_base64(&sealed).into())
    }

    /// Reads a ticket back. One that ran out, was changed or is for something
    /// else means starting over.
    pub(super) fn read_ticket<T: DeserializeOwned>(
        &self,
        purpose: Purpose,
        ticket: &Private<String>,
    ) -> Result<Ticket<T>, ApiError> {
        let gone = ApiError(ErrorCode::NotFound);
        let sealed = some_bytes(ticket.expose(), MAX).map_err(|_| gone)?;
        let text = self
            .0
            .tickets
            .try_open(purpose.place(), &sealed)
            .ok_or(gone)?;
        let ticket: Ticket<T> = serde_json::from_slice(&text).map_err(|_| gone)?;
        (now() < ticket.until).then_some(ticket).ok_or(gone)
    }

    /// Uses a ticket up. Call it once everything else was right, and go on only
    /// if it succeeds.
    pub(super) fn spend<T>(&self, ticket: &Ticket<T>) -> Result<(), ApiError> {
        let now = now();
        let mut used = self
            .0
            .used_tickets
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        used.retain(|_, until| now < *until);
        match used.insert(ticket.id, ticket.until) {
            None => Ok(()),
            Some(_) => Err(ApiError(ErrorCode::NotFound)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{config::Config, secret::ServerSecret};

    #[test]
    fn a_ticket_runs_out_cannot_be_changed_and_works_once() {
        let dir = tempfile::tempdir().unwrap();
        let secret = ServerSecret::load_or_create(&dir.path().join("s")).unwrap();
        let config = Config::from_env().unwrap();
        let auth = Auth::new(&config, &secret);
        let read = |text: &Private<String>| auth.read_ticket::<u8>(Purpose::SecondFactor, text);

        let text = auth.ticket(Purpose::SecondFactor, 7).unwrap();
        let ticket = read(&text).unwrap();
        assert_eq!(ticket.note, 7);
        assert!(auth.spend(&ticket).is_ok());
        assert!(auth.spend(&ticket).is_err());
        // A restart forgets which tickets were used, so none may open after it.
        let restarted = Auth::new(&config, &secret);
        assert!(
            restarted
                .read_ticket::<u8>(Purpose::SecondFactor, &text)
                .is_err()
        );
        assert!(
            auth.read_ticket::<u8>(Purpose::NewAuthenticator, &text)
                .is_err()
        );

        let mut changed = some_bytes(text.expose(), MAX).unwrap();
        *changed.last_mut().unwrap() ^= 1;
        assert!(read(&to_base64(&changed).into()).is_err());

        let old = Ticket {
            id: [0; 16],
            until: now(),
            note: 7,
        };
        let old = serde_json::to_vec(&old).unwrap();
        let place = Purpose::SecondFactor.place();
        let old = auth.0.tickets.lock(place, &old).unwrap();
        assert!(read(&to_base64(&old).into()).is_err());
    }
}
