//! Which services only the admin can bring back, because the credit or the key
//! there no longer works.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use inn_protocol::{RelayErrorCode, ServiceTrouble};
use uuid::Uuid;

use super::usage::today;

/// Only in memory, and only what the admin has to know: no time, no person and
/// no model.
#[derive(Clone, Default)]
pub struct Troubles(Arc<Mutex<HashMap<Uuid, ServiceTrouble>>>);

impl Troubles {
    pub(super) fn failed(&self, service: Uuid, code: RelayErrorCode) {
        if !matches!(
            code,
            RelayErrorCode::OutOfCredit
                | RelayErrorCode::BadCredentials
                | RelayErrorCode::NotAllowed
        ) {
            return;
        }
        let mut all = self.all();
        if all.get(&service).is_none_or(|known| known.code != code) {
            let day = u32::try_from(today()).unwrap_or_default();
            all.insert(service, ServiceTrouble { code, day });
        }
    }

    /// The service answered, or the admin changed it.
    pub fn over(&self, service: Uuid) {
        self.all().remove(&service);
    }

    pub fn of(&self, service: Uuid) -> Option<ServiceTrouble> {
        self.all().get(&service).copied()
    }

    fn all(&self) -> MutexGuard<'_, HashMap<Uuid, ServiceTrouble>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
