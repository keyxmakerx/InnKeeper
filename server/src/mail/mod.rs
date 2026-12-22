//! Sending email through the admin's mail server.
//!
//! Failures are logged by kind only. What a mail server answers can quote the
//! address, so it is never logged or shown.

use std::{fmt, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::{get, post},
};
use inn_protocol::{
    ErrorCode, MailSecurity, MailSettings, MailSetup, MailTest, Private, SaveMailSettings,
};
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
    transport::smtp::{
        authentication::Credentials,
        client::{Tls, TlsParameters},
        extension::ClientId,
    },
};
use sqlx::{SqliteExecutor, SqlitePool};
use tokio::sync::Semaphore;
use url::Url;
use uuid::Uuid;

use crate::{
    AppState,
    auth::{
        admin::{self, ConfirmedAdmin, CurrentAdmin},
        email,
    },
    config::Config,
    error::ApiError,
    input::Input,
    seal::Seal,
    secret::ServerSecret,
};

const TIMEOUT: Duration = Duration::from_secs(20);
/// How many messages may be on their way at once.
const AT_ONCE: usize = 4;
const MAX_FIELD: usize = 1024;
const PASSWORD: &[u8] = b"mail-password";

#[derive(Clone)]
pub struct Mail(Arc<Inner>);

struct Inner {
    /// The app's address, for links.
    origin: String,
    seal: Seal,
    places: Semaphore,
}

impl fmt::Debug for Mail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[private]")
    }
}

/// A plain text message.
pub struct Letter {
    pub subject: &'static str,
    pub text: Private<String>,
}

struct Saved {
    settings: MailSettings,
    password: Option<Vec<u8>>,
}

impl Mail {
    pub fn new(config: &Config, secret: &ServerSecret) -> Self {
        Self(Arc::new(Inner {
            origin: config.origin.clone(),
            seal: Seal::new(secret, "innkeeper/v1/mail"),
            places: Semaphore::new(AT_ONCE),
        }))
    }

    /// The token goes after `#`, which browsers do not send, so no proxy logs
    /// it.
    pub fn link(&self, page: &str, token: &Private<String>) -> String {
        format!("{}/{page}#{}", self.0.origin, token.expose())
    }

    /// Sends one message, waiting for a place first. The caller learns only what
    /// kind of thing went wrong.
    pub async fn send(
        &self,
        db: &SqlitePool,
        to: &str,
        letter: Letter,
    ) -> Result<MailTest, ApiError> {
        let _place = self.0.places.acquire().await.map_err(internal)?;
        let saved = load(db).await?.ok_or(ApiError(ErrorCode::NotFound))?;
        let sender = saved.settings.sender.expose();
        let domain = sender.rsplit_once('@').map_or("localhost", |(_, d)| d);
        let message = Message::builder()
            .from(Mailbox::new(
                Some("InnKeeper".into()),
                sender.parse().map_err(internal)?,
            ))
            .to(Mailbox::new(None, to.parse().map_err(internal)?))
            .subject(letter.subject)
            .message_id(Some(format!("<{}@{domain}>", Uuid::new_v4())))
            .header(ContentType::TEXT_PLAIN)
            .body(letter.text.into_inner())
            .map_err(internal)?;
        let result = match self.transport(&saved)?.send(message).await {
            Ok(_) => return Ok(MailTest::Sent),
            Err(error) => match error.status().map(u16::from) {
                Some(530 | 534 | 535) => MailTest::SignInRefused,
                Some(_) => MailTest::Refused,
                // The server offers no way of signing in that is safe to use.
                None if error.is_client() => MailTest::SignInRefused,
                None => MailTest::Unreachable,
            },
        };
        let trouble = match result {
            MailTest::SignInRefused => "signing in to the mail server",
            MailTest::Refused => "the mail server did not take it",
            MailTest::Sent | MailTest::Unreachable => "reaching the mail server",
        };
        tracing::warn!(trouble, "an email was not sent");
        Ok(result)
    }

    /// Sends in the background, so that how long an answer takes says nothing
    /// about whether a message went out.
    pub fn send_later(&self, db: &SqlitePool, to: String, letter: Letter) {
        let (mail, db) = (self.clone(), db.clone());
        // Failures are logged where they happen.
        tokio::spawn(async move { mail.send(&db, &to, letter).await });
    }

    fn transport(&self, saved: &Saved) -> Result<AsyncSmtpTransport<Tokio1Executor>, ApiError> {
        let settings = &saved.settings;
        let host = settings.host.clone();
        let tls = match settings.security {
            MailSecurity::Tls => Tls::Wrapper(TlsParameters::new(host).map_err(internal)?),
            MailSecurity::StartTls => Tls::Required(TlsParameters::new(host).map_err(internal)?),
            MailSecurity::None => Tls::None,
        };
        let mut transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&settings.host)
            .port(settings.port)
            .tls(tls)
            .timeout(Some(TIMEOUT))
            .hello_name(self.name());
        if let (Some(username), Some(password)) = (&settings.username, &saved.password) {
            let password = self.0.seal.open(PASSWORD, password)?;
            let password = String::from_utf8(password).map_err(internal)?;
            transport =
                transport.credentials(Credentials::new(username.expose().clone(), password));
        }
        Ok(transport.build())
    }

    /// What the server calls itself when it greets the mail server.
    fn name(&self) -> ClientId {
        let origin = Url::parse(&self.0.origin).ok();
        let host = origin.as_ref().and_then(Url::domain);
        ClientId::Domain(host.unwrap_or("localhost").to_owned())
    }
}

/// The error could quote an address, so only that there was one is logged.
fn internal<E>(_: E) -> ApiError {
    tracing::error!("an email could not be made");
    ApiError(ErrorCode::Internal)
}

pub async fn is_set_up(db: &SqlitePool) -> Result<bool, ApiError> {
    let sql = "SELECT EXISTS (SELECT 1 FROM mail_settings)";
    Ok(sqlx::query_scalar(sql).fetch_one(db).await?)
}

async fn load(db: impl SqliteExecutor<'_>) -> Result<Option<Saved>, ApiError> {
    type Row = (String, u16, String, Option<String>, Option<Vec<u8>>, String);
    let row: Option<Row> = sqlx::query_as(
        "SELECT host, port, security, username, password, sender FROM mail_settings",
    )
    .fetch_optional(db)
    .await?;
    Ok(
        row.map(|(host, port, security, username, password, sender)| {
            let security = match security.as_str() {
                "none" => MailSecurity::None,
                "start_tls" => MailSecurity::StartTls,
                _ => MailSecurity::Tls,
            };
            Saved {
                settings: MailSettings {
                    host,
                    port,
                    security,
                    username: username.map(Into::into),
                    sender: sender.into(),
                },
                password,
            }
        }),
    )
}

/// Routes below `/admin/api/mail`.
pub fn api() -> Router<AppState> {
    Router::new()
        .route("/settings", get(show))
        .route("/save", post(save))
        .route("/remove", post(remove))
        .route("/test", post(test))
        .layer(DefaultBodyLimit::max(16 * 1024))
}

async fn show(State(state): State<AppState>, _: CurrentAdmin) -> Result<Json<MailSetup>, ApiError> {
    let saved = load(&state.db).await?;
    Ok(Json(MailSetup {
        has_password: saved.as_ref().is_some_and(|s| s.password.is_some()),
        settings: saved.map(|s| s.settings),
    }))
}

fn valid(input: &SaveMailSettings) -> bool {
    let MailSettings {
        host,
        port,
        security,
        username,
        ..
    } = &input.settings;
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':');
    let host_fits = (1..=253).contains(&host.len()) && host.chars().all(plain);
    let fits = |text: &Private<String>| (1..=MAX_FIELD).contains(&text.expose().len());
    let username_fits = username.as_ref().is_none_or(fits);
    let password_fits = input.password.as_ref().is_none_or(fits);
    // A password needs a name to go with it and an encrypted connection.
    let sent_safely = username.is_none() || *security != MailSecurity::None;
    let complete = username.is_some() || input.password.is_none();
    host_fits && *port != 0 && username_fits && password_fits && sent_safely && complete
}

async fn save(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
    Input(input): Input<SaveMailSettings>,
) -> Result<StatusCode, ApiError> {
    let bad = ApiError(ErrorCode::BadRequest);
    if !valid(&input) {
        return Err(bad);
    }
    let settings = input.settings;
    let sender = email::parse(settings.sender.expose())?;
    let mut db = admin.write(&state.db).await?;
    let password = match (&settings.username, input.password) {
        (None, _) => None,
        (Some(_), Some(new)) => Some(state.mail.0.seal.lock(PASSWORD, new.expose().as_bytes())?),
        (Some(_), None) => {
            let old = load(&mut *db).await?.ok_or(bad)?;
            let same = old.settings.host == settings.host
                && old.settings.port == settings.port
                && old.settings.security == settings.security
                && old.settings.username == settings.username;
            if !same {
                return Err(bad);
            }
            Some(old.password.ok_or(bad)?)
        }
    };
    sqlx::query(
        "INSERT OR REPLACE INTO mail_settings
           (only_one, host, port, security, username, password, sender)
         VALUES (1, ?, ?, ?, ?, ?, ?)",
    )
    .bind(settings.host)
    .bind(settings.port)
    .bind(match settings.security {
        MailSecurity::Tls => "tls",
        MailSecurity::StartTls => "start_tls",
        MailSecurity::None => "none",
    })
    .bind(settings.username.map(Private::into_inner))
    .bind(password)
    .bind(sender)
    .execute(&mut *db)
    .await?;
    db.commit().await?;
    tracing::warn!("mail settings changed");
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
) -> Result<StatusCode, ApiError> {
    let mut db = admin.write(&state.db).await?;
    sqlx::query("DELETE FROM mail_settings")
        .execute(&mut *db)
        .await?;
    db.commit().await?;
    tracing::warn!("mail settings removed");
    Ok(StatusCode::NO_CONTENT)
}

/// Goes only to the admin who asks, so it cannot be used to write to others.
async fn test(
    State(state): State<AppState>,
    admin: ConfirmedAdmin,
) -> Result<Json<MailTest>, ApiError> {
    let to = admin::email_of(&state.db, admin.id).await?;
    let letter = Letter {
        subject: "InnKeeper can send email",
        text: "This is the test message you asked for. Email works.\n"
            .to_owned()
            .into(),
    };
    state.mail.send(&state.db, &to, letter).await.map(Json)
}
