//! The open request over which a browser hears that something is new. It says
//! never what, only where to look.

use std::{convert::Infallible, time::Duration};

use axum::body::Bytes;
use futures_util::{Stream, stream};
use inn_protocol::{ErrorCode, ListenTogether, TogetherNews, TogetherState};
use tokio::time::{Instant, timeout};

use super::{Visitor, rooms::Seat, store::member};
use crate::error::ApiError;

/// What somebody is doing runs out without anything happening.
const LOOK: Duration = Duration::from_secs(5);
/// The right to listen can end without anything happening in the story.
const CHECK: Duration = Duration::from_secs(60);
/// Keeps proxies from closing a quiet request, and finds out who has gone.
const QUIET: Duration = Duration::from_secs(20);

struct Listener {
    visitor: Visitor,
    seat: Seat,
    news: TogetherNews,
    checked: Instant,
    sent: Instant,
    first: bool,
}

impl Visitor {
    pub(super) async fn listen(
        self,
        ask: &ListenTogether,
    ) -> Result<impl Stream<Item = Result<Bytes, Infallible>> + use<>, ApiError> {
        let me = member(&mut *self.db.acquire().await?, ask.story, self.session.user).await?;
        let seat = self
            .rooms
            .enter(ask.story, self.session.user, me.id, ask.tab, ask.unseen)?;
        // After taking the seat, so that nothing falls between the two.
        let news = self.news(ask.story).await?;
        let listener = Listener {
            visitor: self,
            seat,
            news,
            checked: Instant::now(),
            sent: Instant::now(),
            first: true,
        };
        Ok(stream::unfold(Some(listener), |listener| async {
            let (line, listener) = listener?.next().await?;
            Some((Ok(line), listener))
        }))
    }

    /// Fails once the session or the place in the story is gone.
    async fn news(&self, story: uuid::Uuid) -> Result<TogetherNews, ApiError> {
        if !self.session.lives(&self.db).await? {
            return Err(ApiError(ErrorCode::Unauthorized));
        }
        let mut db = self.db.begin().await?;
        let me = member(&mut db, story, self.session.user).await?;
        let asks = if me.is_host() {
            sqlx::query_scalar(
                "SELECT count(*) FROM together_asks JOIN together_links ON id = link \
                 WHERE story = ?",
            )
            .bind(story)
            .fetch_one(&mut *db)
            .await?
        } else {
            0
        };
        let mut news = TogetherNews {
            latest: me.latest() as u64,
            private: me.latest_private() as u64,
            state: me.state(),
            players: me.list_number as u64,
            asks,
            here: vec![],
            writing: vec![],
            goes_on: false,
            plays: None,
        };
        self.look(story, me.is_host(), &mut news);
        Ok(news)
    }

    fn look(&self, story: uuid::Uuid, host: bool, news: &mut TogetherNews) {
        let scene = self.rooms.scene(story);
        news.here = scene.here;
        news.writing = scene.writing;
        news.goes_on = scene.goes_on;
        news.plays = scene.plays.filter(|_| host);
    }
}

impl Listener {
    /// The next line, and the listener unless this was the last one.
    async fn next(mut self) -> Option<(Bytes, Option<Self>)> {
        if self.first {
            self.first = false;
            return self.line();
        }
        loop {
            let changed = match timeout(LOOK, self.seat.wait()).await {
                Ok(true) => true,
                Ok(false) => return None,
                Err(_) => false,
            };
            // Before every line that could tell something, not only at the start.
            // An error ends the request, and the browser asks again.
            let news = if changed || self.checked.elapsed() >= CHECK {
                self.checked = Instant::now();
                self.visitor.news(self.seat.story).await.ok()?
            } else {
                let mut news = self.news.clone();
                let scene = self.visitor.rooms.scene(self.seat.story);
                news.writing = scene.writing;
                news.goes_on = scene.goes_on;
                news
            };
            if news != self.news {
                self.news = news;
                return self.line();
            }
            if self.sent.elapsed() >= QUIET {
                self.sent = Instant::now();
                return Some((Bytes::from_static(b"\n"), Some(self)));
            }
        }
    }

    fn line(mut self) -> Option<(Bytes, Option<Self>)> {
        self.sent = Instant::now();
        let mut line = serde_json::to_vec(&self.news).ok()?;
        line.push(b'\n');
        let over = self.news.state == TogetherState::Ended;
        Some((line.into(), (!over).then_some(self)))
    }
}
