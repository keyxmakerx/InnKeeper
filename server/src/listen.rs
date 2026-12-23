//! Accepting connections. `axum::serve` does the same, but has no setting for how
//! long a request may take to begin.

use std::{
    any::Any,
    io,
    net::SocketAddr,
    pin::{Pin, pin},
    task::{Context, Poll, ready},
    time::Duration,
};

use axum::{Router, extract::ConnectInfo, serve::Listener};
use hyper::server::conn::http1::Builder;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    server::graceful::GracefulShutdown,
    service::TowerToHyperService,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    net::{TcpListener, TcpSocket, TcpStream},
    time::{Sleep, sleep},
};
use tower_http::add_extension::AddExtension;

/// How long a connection may go without a whole request head, also between two
/// requests. Longer than reverse proxies keep a quiet connection (nginx 1 minute,
/// Traefik 90 seconds, Caddy 2 minutes), because one that ends just as they send the
/// next request over it is an error page for somebody.
const HEAD: Duration = Duration::from_secs(150);

/// How long an answer may wait for a reader who takes nothing of it. Counts only while
/// something waits: an answer that has nothing new to say goes on.
const READER: Duration = Duration::from_secs(60);

/// How much of an answer the system may keep for one connection. It tells us that there
/// is room again only when a third is gone. With the megabytes that it takes by itself,
/// a slow reader would look like one who takes nothing.
const ON_THE_WAY: u32 = 208 << 10;

/// How much of a request or an answer waits in memory for one connection. A longer
/// head is refused.
const WAITING: usize = 64 << 10;

/// How many files and connections the program may have open, if the system lets it.
/// With what the program and the system keep for each, that is within the memory that
/// `compose.yaml` gives.
#[cfg(unix)]
const OPEN: u64 = 1 << 12;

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

/// Listens at this address.
pub fn open(address: SocketAddr) -> io::Result<TcpListener> {
    let socket = if address.is_ipv4() {
        TcpSocket::new_v4()?
    } else {
        TcpSocket::new_v6()?
    };
    // As `TcpListener::bind` does, so that a restart gets its address back.
    #[cfg(not(windows))]
    socket.set_reuseaddr(true)?;
    // Every connection takes this over from the one that listens.
    socket.set_send_buffer_size(ON_THE_WAY)?;
    socket.bind(address)?;
    socket.listen(1024)
}

/// Answers requests until `ended` is done, and then the ones that are under way.
/// An answer may take as long as it likes, if somebody takes it.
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
        let connection = http.serve_connection(
            TokioIo::new(Watched::new(io)),
            TowerToHyperService::new(service),
        );
        let connection = open.watch(connection);
        // How a connection ends is nobody's business.
        tokio::spawn(async move { drop(connection.await) });
    }
    drop(listener);
    open.shutdown().await;
}

/// A connection that ends when nothing of an answer could be sent for [`READER`].
struct Watched<I> {
    io: I,
    waiting: Option<Pin<Box<Sleep>>>,
}

impl<I: 'static> Watched<I> {
    fn new(io: I) -> Self {
        Self { io, waiting: None }
    }

    fn watch<T>(
        &mut self,
        context: &mut Context<'_>,
        sent: Poll<io::Result<T>>,
    ) -> Poll<io::Result<T>> {
        if sent.is_ready() {
            self.waiting = None;
            return sent;
        }
        let waiting = self.waiting.get_or_insert_with(|| Box::pin(sleep(READER)));
        ready!(waiting.as_mut().poll(context));
        // Otherwise the system goes on trying to deliver what it has, and keeps it.
        if let Some(tcp) = (&self.io as &dyn Any).downcast_ref::<TcpStream>() {
            let _ = tcp.set_zero_linger();
        }
        Poll::Ready(Err(io::ErrorKind::TimedOut.into()))
    }
}

impl<I: AsyncRead + Unpin> AsyncRead for Watched<I> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_read(context, buffer)
    }
}

impl<I: AsyncWrite + Unpin + 'static> AsyncWrite for Watched<I> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<io::Result<usize>> {
        let sent = Pin::new(&mut self.io).poll_write(context, data);
        self.watch(context, sent)
    }

    fn poll_write_vectored(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        data: &[io::IoSlice<'_>],
    ) -> Poll<io::Result<usize>> {
        let sent = Pin::new(&mut self.io).poll_write_vectored(context, data);
        self.watch(context, sent)
    }

    fn is_write_vectored(&self) -> bool {
        self.io.is_write_vectored()
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.io).poll_shutdown(context)
    }
}
