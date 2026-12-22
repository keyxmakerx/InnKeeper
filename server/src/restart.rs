//! Ending the service and starting it again within the same program, for changes
//! that it reads only at its start.

use std::sync::Arc;

use tokio::sync::Notify;

#[derive(Debug, Clone, Default)]
pub struct Restart(Arc<Notify>);

impl Restart {
    /// Answers that are under way, such as the one to this request, still arrive.
    pub fn ask(&self) {
        self.0.notify_one();
    }

    /// Waits until someone has asked. For one listener only.
    pub async fn asked(&self) {
        self.0.notified().await;
    }
}
