//! How long a connection may wait, and that answers may take their time.

use std::{convert::Infallible, future::pending, io, net::SocketAddr, time::Duration};

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    routing::{get, post},
    serve::Listener,
};
use futures_util::stream;
use innkeeper_server::{error::ApiError, input::Input, listen::serve};
use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, DuplexStream, duplex},
    sync::{mpsc, oneshot},
    time::{Instant, sleep},
};

/// Connections in memory, so that the clock can stand still.
struct InMemory(mpsc::Receiver<DuplexStream>);

impl Listener for InMemory {
    type Io = DuplexStream;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (DuplexStream, SocketAddr) {
        match self.0.recv().await {
            Some(io) => (io, ([192, 0, 2, 7], 4000).into()),
            None => pending().await,
        }
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        Ok(([192, 0, 2, 1], 80).into())
    }
}

const LARGE: usize = 300_000;

struct Server {
    connections: mpsc::Sender<DuplexStream>,
    end: oneshot::Sender<()>,
    done: tokio::task::JoinHandle<()>,
}

fn server() -> Server {
    async fn small(Input(value): Input<Value>) -> Result<String, ApiError> {
        Ok(value.to_string())
    }
    // Ten words, with a minute and a half before each.
    async fn long() -> Body {
        Body::from_stream(stream::unfold(0, async |said| {
            sleep(Duration::from_secs(90)).await;
            (said < 10).then_some((Ok::<_, Infallible>("word "), said + 1))
        }))
    }
    let who = async |ConnectInfo(address): ConnectInfo<SocketAddr>| address.to_string();
    let router = Router::new()
        .route("/who", get(who))
        .route("/small", post(small))
        .route("/long", get(long))
        .route("/large", get(async || vec![b'a'; LARGE]));
    let (connections, accepted) = mpsc::channel(1);
    let (end, ended) = oneshot::channel();
    let ended = async { drop(ended.await) };
    let done = tokio::spawn(serve(InMemory(accepted), router, ended));
    Server {
        connections,
        end,
        done,
    }
}

impl Server {
    async fn connect(&self) -> DuplexStream {
        let (ours, theirs) = duplex(64 << 10);
        self.connections.send(theirs).await.unwrap();
        ours
    }

    /// Sends this and waits for the end of the connection. Gives back how many
    /// seconds that took, and what was answered.
    async fn send(&self, text: &str) -> (u64, String) {
        let mut connection = self.connect().await;
        let start = Instant::now();
        connection.write_all(text.as_bytes()).await.unwrap();
        let mut answer = String::new();
        connection.read_to_string(&mut answer).await.unwrap();
        (start.elapsed().as_secs(), answer)
    }
}

#[tokio::test(start_paused = true)]
async fn a_request_that_never_begins_or_ends_is_given_up() {
    let server = server();
    for head in ["", "GET /who HTTP/1.1\r\nHost: a\r\n"] {
        assert_eq!(server.send(head).await, (150, String::new()));
    }

    let (after, answer) = server
        .send("POST /small HTTP/1.1\r\nHost: a\r\nContent-Length: 60\r\n\r\n{\"code\":")
        .await;
    assert_eq!(after, 30);
    assert!(answer.starts_with("HTTP/1.1 400 "), "{answer}");
    assert!(answer.ends_with(r#"{"code":"bad_request"}"#), "{answer}");
}

#[tokio::test(start_paused = true)]
async fn a_head_that_is_too_long_is_refused() {
    let server = server();
    for (length, status) in [(50_000, "200"), (100_000, "431")] {
        let mut connection = server.connect().await;
        let long = "a".repeat(length);
        let head = format!("GET /who HTTP/1.1\r\nLong: {long}\r\nConnection: close\r\n\r\n");
        // The server hangs up before it has all of it.
        let _ = connection.write_all(head.as_bytes()).await;
        let mut answer = String::new();
        connection.read_to_string(&mut answer).await.unwrap();
        assert!(
            answer.starts_with(&format!("HTTP/1.1 {status} ")),
            "{answer}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_slow_request_and_a_long_answer_are_left_alone() {
    let server = server();
    let mut slow = server.connect().await;
    // Two on one connection, with the pause that a proxy makes between them.
    for _ in 0..2 {
        for part in [
            "POST /small HTTP/1.1\r\n",
            "Host: a\r\nContent-Length: 4\r\n\r\ntr",
            "ue",
        ] {
            sleep(Duration::from_secs(25)).await;
            slow.write_all(part.as_bytes()).await.unwrap();
        }
        let mut answer = [0; 1000];
        let length = slow.read(&mut answer).await.unwrap();
        let answer = str::from_utf8(&answer[..length]).unwrap();
        assert!(answer.starts_with("HTTP/1.1 200 "), "{answer}");
        assert!(answer.ends_with("\r\n\r\ntrue"), "{answer}");
        sleep(Duration::from_secs(90)).await;
    }

    let (after, answer) = server
        .send("GET /long HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n")
        .await;
    assert_eq!(answer.matches("word ").count(), 10);
    assert_eq!(after, 11 * 90);
}

#[tokio::test(start_paused = true)]
async fn an_answer_ends_when_nobody_takes_it() {
    let server = server();
    // How much arrives if so much is read at a time, with such a pause before each.
    let taken = async |some: usize, pause: u64| {
        let mut connection = server.connect().await;
        let head = b"GET /large HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n";
        connection.write_all(head).await.unwrap();
        let mut answer = String::new();
        loop {
            sleep(Duration::from_secs(pause)).await;
            let mut part = (&mut connection).take(some as u64);
            if part.read_to_string(&mut answer).await.unwrap() == 0 {
                return answer.matches('a').count();
            }
        }
    };
    assert!(taken(LARGE, 61).await < LARGE);
    assert!(taken(LARGE, 59).await >= LARGE);
    // Slow, and yet it goes on: fifteen times, a quarter of an hour.
    assert!(taken(20_000, 59).await >= LARGE);
}

#[tokio::test(start_paused = true)]
async fn the_end_waits_for_answers_and_not_for_quiet_connections() {
    let server = server();
    let mut quiet = server.connect().await;
    let mut busy = server.connect().await;
    busy.write_all(b"GET /long HTTP/1.1\r\nHost: a\r\n\r\n")
        .await
        .unwrap();
    let (_, answer) = server
        .send("GET /who HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n")
        .await;
    assert!(answer.ends_with("192.0.2.7:4000"), "{answer}");

    let start = Instant::now();
    server.end.send(()).unwrap();
    assert_eq!(quiet.read(&mut [0; 10]).await.unwrap(), 0);
    assert_eq!(start.elapsed().as_secs(), 0);
    let mut answer = String::new();
    busy.read_to_string(&mut answer).await.unwrap();
    assert_eq!(answer.matches("word ").count(), 10);
    server.done.await.unwrap();
    assert_eq!(start.elapsed().as_secs(), 11 * 90);
}
