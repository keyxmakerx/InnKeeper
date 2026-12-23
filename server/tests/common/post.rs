//! A mail server that keeps what it is sent.

use std::time::Duration;

use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
};

pub struct Post {
    port: u16,
    letters: UnboundedReceiver<Letter>,
}

pub struct Letter {
    pub to: String,
    pub text: String,
}

impl Letter {
    /// The secret part of the link in the message.
    pub fn token(&self) -> String {
        let link = self.text.lines().find(|line| line.starts_with("https://"));
        link.unwrap().split_once('#').unwrap().1.trim().to_owned()
    }
}

impl Post {
    pub async fn open() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (send, letters) = unbounded_channel();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(serve(stream, send.clone()));
            }
        });
        Self { port, letters }
    }

    /// What an admin saves to use this server.
    pub fn settings(&self) -> Value {
        json!({ "settings": {
            "host": "127.0.0.1", "port": self.port, "security": "none",
            "username": null, "sender": "post@inn.example",
        }, "password": null })
    }

    pub async fn next(&mut self) -> Letter {
        let wait = tokio::time::timeout(Duration::from_secs(10), self.letters.recv());
        wait.await.expect("no email came").unwrap()
    }

    /// The secret part of the next link. Messages without one are skipped.
    pub async fn link(&mut self) -> String {
        loop {
            let letter = self.next().await;
            if letter.text.contains("https://") {
                return letter.token();
            }
        }
    }

    /// Fails if a message comes. A reset's leaves after up to three seconds.
    pub async fn assert_quiet(&mut self) {
        let wait = tokio::time::timeout(Duration::from_millis(3300), self.letters.recv());
        if let Ok(Some(letter)) = wait.await {
            panic!("an email went to {}", letter.to);
        }
    }
}

/// Takes one message after another. An address that starts with `full` is
/// refused with an answer that quotes it, as real servers do.
async fn serve(stream: TcpStream, letters: UnboundedSender<Letter>) -> Option<()> {
    let (read, mut write) = stream.into_split();
    let mut lines = BufReader::new(read).lines();
    write.write_all(b"220 post.example\r\n").await.ok()?;
    let mut to = String::new();
    while let Some(line) = lines.next_line().await.ok()? {
        let answer = if let Some(address) = line.strip_prefix("RCPT TO:") {
            let address = address.trim_matches(['<', '>']);
            to = address.to_owned();
            if address.starts_with("full") {
                format!("552 {address} is full")
            } else {
                "250 ok".into()
            }
        } else if line == "DATA" {
            write.write_all(b"354 go on\r\n").await.ok()?;
            let mut text = String::new();
            while let Some(line) = lines.next_line().await.ok()? {
                if line == "." {
                    break;
                }
                text.push_str(&line);
                text.push('\n');
            }
            // Long lines arrive in pieces, which mail programs join again.
            let text = text.replace("=\n", "").replace("=3D", "=");
            letters
                .send(Letter {
                    to: to.clone(),
                    text,
                })
                .ok()?;
            "250 ok".into()
        } else if line == "QUIT" {
            "221 bye".into()
        } else {
            "250 ok".into()
        };
        write.write_all(answer.as_bytes()).await.ok()?;
        write.write_all(b"\r\n").await.ok()?;
    }
    Some(())
}
