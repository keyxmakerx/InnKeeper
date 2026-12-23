//! Accepting connections. `axum::serve` does the same, but has no setting for how
//! long a request may take to begin.

use std::{net::SocketAddr, pin::pin, time::Duration};

use axum::{Router, extract::ConnectInfo, serve::Listener};
use hyper::server::conn::http1::Builder;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    server::graceful::GracefulShutdown,
    service::TowerToHyperService,
};
use tower_http::add_extension::AddExtension;

/// How long a connection may go without a whole request head, also between two
/// requests. Longer than reverse proxies keep a quiet connection (nginx 1 minute,
/// Traefik 90 seconds, Caddy 2 minutes), because one that ends just as they send the
/// next request over it is an error page for somebody.
const HEAD: Duration = Duration::from_secs(150);

/// How much of a request or an answer waits in memory for one connection. A longer
/// head is refused.
const WAITING: usize = 64 << 10;

/// How many files and connections the program may have open, if the system lets it.
/// So many times [`WAITING`] is well within the memory that `compose.yaml` gives.
#[cfg(unix)]
const OPEN: u64 = 1 << 13;

/// Takes room for more connections than the usual 1024. A program may do that up to
/// a limit that the system sets, without any rights. If it cannot, less has to do.
pub fn make_room() {
    #[cfg(unix)]
    {
        use rustix::process::{Resource, getrlimit, setrlimit};
        let mut room = getrlimit(Resource::Nofile);
        let most = room.maximum.map_or(OPEN, |most| most.min(OPEN));
        // None is no limit at all.
        if room.current.is_some_and(|now| now < most) {
            room.current = Some(most);
            let _ = setrlimit(Resource::Nofile, room);
        }
    }
}

/// Answers requests until `ended` is done, and then the ones that are under way.
/// An answer may take as long as it likes.
pub async fn serve<L: Listener<Addr = SocketAddr>>(
    mut listener: L,
    router: Router,
    ended: impl Future<Output = ()>,
) {
    let mut http = Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(HEAD)
        .max_buf_size(WAITING);
    let open = GracefulShutdown::new();
    let mut ended = pin!(ended);
    loop {
        let (io, address) = tokio::select! {
            // Waits a moment by itself when there are too many connections.
            accepted = listener.accept() => accepted,
            () = &mut ended => break,
        };
        let service = AddExtension::new(router.clone(), ConnectInfo(address));
        let connection = http.serve_connection(TokioIo::new(io), TowerToHyperService::new(service));
        let connection = open.watch(connection);
        // How a connection ends is nobody's business.
        tokio::spawn(async move { drop(connection.await) });
    }
    drop(listener);
    open.shutdown().await;
}
