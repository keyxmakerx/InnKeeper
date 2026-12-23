//! Setting up a new server in the browser.
//!
//! Until that is done the server does nothing else: [`routers`] takes the place
//! of all other routes. The setup code shows that whoever is asking runs the
//! server. A right one gives a token, which the page sends in a header and never
//! as a cookie, so no other website can use it. Code and token are kept in
//! memory only.

mod restore;

use std::{
    fmt,
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Request, State},
    http::{HeaderMap, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    routing::{any, get, post},
};
use hmac::Mac;
use inn_protocol::{
    AdminSetupStart, ErrorCode, FirstAdmin, Private, SETUP_HEADER, SetupBegin, SetupBegun,
    SetupState,
};
use sqlx::{SqliteConnection, SqlitePool};

use super::{
    Auth, admin,
    limits::{self, Limits, Who},
    now, terms, token, totp,
};
use crate::{
    AppState, Routers, api_not_found, config::Config, error::ApiError, finish, health,
    input::Input, pages, security::ADMIN_POLICY,
};

const VALID_FOR: Duration = Duration::from_secs(60 * 60);
/// Between two log entries about guesses, which could otherwise fill the log.
const SAID_FOR: Duration = Duration::from_secs(60);
const MIN_CODE: usize = 12;
/// What guides and examples write where a code belongs.
const NOT_CODES: [&str; 8] = [
    "changeme",
    "changethis",
    "example",
    "setupcode",
    "yourcode",
    "password",
    "innkeeper",
    "123456",
];
/// Easy to copy by hand: none that look alike.
const LETTERS: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";

/// Whether the server was ever set up. This is a mark of its own, so removing
/// the last admin does not open the setup again.
pub async fn is_done(db: &SqlitePool) -> Result<bool, ApiError> {
    let sql = "SELECT EXISTS (SELECT 1 FROM server_setup)";
    Ok(sqlx::query_scalar(sql).fetch_one(db).await?)
}

/// The address the server was set up at.
pub async fn origin(db: &SqlitePool) -> Result<Option<String>, ApiError> {
    let found: Option<Option<String>> = sqlx::query_scalar("SELECT origin FROM server_setup")
        .fetch_optional(db)
        .await?;
    Ok(found.flatten())
}

/// Ends the setup for good. Refused if it has ended already.
pub async fn end(db: &mut SqliteConnection, origin: &str) -> Result<(), ApiError> {
    let ended = sqlx::query(
        "INSERT INTO server_setup (only_one, done_at, origin) VALUES (1, ?, ?)
         ON CONFLICT DO NOTHING",
    )
    .bind(now())
    .bind(origin)
    .execute(db)
    .await?
    .rows_affected();
    if ended == 1 {
        Ok(())
    } else {
        Err(ApiError(ErrorCode::NotFound))
    }
}

/// For a backup that was brought back, which may come from another address.
pub async fn moved_to(db: &mut SqliteConnection, origin: &str) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO server_setup (only_one, done_at, origin) VALUES (1, ?, ?)
         ON CONFLICT DO UPDATE SET origin = excluded.origin",
    )
    .bind(now())
    .bind(origin)
    .execute(db)
    .await?;
    Ok(())
}

/// Everything a new server needs until it is set up.
#[derive(Clone)]
pub struct Setup(Arc<Inner>);

struct Inner {
    app: AppState,
    config: Config,
    /// Under a key of its own, so that comparing takes the same time for any code.
    key: [u8; 32],
    code: token::Hash,
    /// One count for the whole server: where a visitor is cannot be known yet.
    /// Whoever asks most often then holds up everybody else, so a code that the
    /// server made has none. Nobody can guess that one.
    limits: Option<Limits>,
    /// When a guess was last logged.
    said: Mutex<Option<Instant>>,
    begun: Mutex<Option<Begun>>,
}

/// What a right code gave out.
struct Begun {
    token: token::Hash,
    /// Every later step has to come from here too.
    origin: String,
    until: Instant,
    /// For the authenticator app. A new one each time the page asks.
    totp: Option<totp::Bytes>,
}

impl fmt::Debug for Setup {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[private]")
    }
}

impl Setup {
    /// Takes the code from the settings. If there is none, makes one and logs it,
    /// which only the link of `INNKEEPER_ADMIN_CODE` shares: no other secret is logged.
    pub fn new(app: AppState, config: Config) -> Result<Self, String> {
        let no_random = |_| "the system has no random numbers".to_owned();
        let code = match &config.setup_code {
            Some(code) => {
                check_code(code.expose())?;
                code.expose().trim().to_owned()
            }
            None => {
                let code = new_code().map_err(no_random)?;
                tracing::warn!(
                    "this server is new. Open its address in a browser and enter this setup code: {}",
                    code.expose()
                );
                code.into_inner()
            }
        };
        let limits = config.setup_code.is_some().then(Limits::default);
        let key = token::random().map_err(no_random)?;
        Ok(Self(Arc::new(Inner {
            app,
            config,
            key,
            code: token::keyed(&key, [b"", code.as_bytes()])
                .finalize()
                .into_bytes()
                .into(),
            limits,
            said: Mutex::new(None),
            begun: Mutex::new(None),
        })))
    }

    /// For the other ways to end the setup.
    pub fn app(&self) -> &AppState {
        &self.0.app
    }

    fn fits(&self, code: &Private<String>) -> bool {
        token::keyed(&self.0.key, [b"", code.expose().trim().as_bytes()])
            .verify_slice(&self.0.code)
            .is_ok()
    }

    /// Whether to log a guess: once a minute.
    fn worth_saying(&self) -> bool {
        let mut said = self.0.said.lock().unwrap_or_else(PoisonError::into_inner);
        let due = said.is_none_or(|said| said.elapsed() >= SAID_FOR);
        if due {
            *said = Some(Instant::now());
        }
        due
    }

    /// Looks at what was begun, if this token and address belong to it.
    fn begun<T>(
        &self,
        token: &token::Hash,
        origin: &str,
        look: impl FnOnce(&mut Begun) -> T,
    ) -> Result<T, ApiError> {
        let mut begun = self.0.begun.lock().unwrap_or_else(PoisonError::into_inner);
        begun
            .as_mut()
            .filter(|begun| begun.token == *token && begun.origin == origin)
            .filter(|begun| Instant::now() < begun.until)
            .map(look)
            .ok_or(ApiError(ErrorCode::NotFound))
    }
}

fn check_code(code: &str) -> Result<(), String> {
    let plain: String = code
        .chars()
        .filter(|letter| letter.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    let first = plain.chars().next();
    let varied = plain.chars().any(|letter| Some(letter) != first);
    // A long code may well have such a word in it.
    let known = NOT_CODES
        .iter()
        .any(|word| plain.contains(word) && plain.len() < word.len() + MIN_CODE);
    if code.trim().chars().count() < MIN_CODE || !varied || known {
        return Err(format!(
            "INNKEEPER_SETUP_CODE must have {MIN_CODE} characters or more and must not be one \
             that others would guess. Three or four unrelated words work well. Without this \
             setting the server makes a code and shows it here"
        ));
    }
    Ok(())
}

/// 100 random bits in groups of five letters.
fn new_code() -> Result<Private<String>, ApiError> {
    let bytes = token::random::<20>()?;
    let letters = bytes.map(|byte| char::from(LETTERS[usize::from(byte % 32)]));
    let groups: Vec<String> = letters.chunks(5).map(String::from_iter).collect();
    Ok(groups.join("-").into())
}

/// Whoever knows the setup code, in the steps after it.
pub struct SettingUp {
    token: token::Hash,
    /// The address they are at, which becomes the server's own.
    pub origin: String,
}

impl FromRequestParts<Setup> for SettingUp {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, setup: &Setup) -> Result<Self, ApiError> {
        let gone = ApiError(ErrorCode::NotFound);
        let token = parts.headers.get(SETUP_HEADER);
        let token = token.and_then(|token| token.to_str().ok());
        let token = token.and_then(token::hash).ok_or(gone)?;
        let origin = origin_of(&parts.headers);
        // Browsers send no `Origin` when they only read. The token is enough then.
        let origin = match origin {
            Some(origin) => origin,
            None => {
                let begun = setup.0.begun.lock().unwrap_or_else(PoisonError::into_inner);
                begun.as_ref().ok_or(gone)?.origin.clone()
            }
        };
        setup.begun(&token, &origin, |_| ())?;
        if is_done(&setup.0.app.db).await? {
            return Err(gone);
        }
        Ok(Self { token, origin })
    }
}

/// `security::protect` has made sure that it is one the server can have.
fn origin_of(headers: &HeaderMap) -> Option<String> {
    let origin = headers.get(header::ORIGIN)?;
    origin.to_str().ok().map(str::to_owned)
}

/// The routers of a server that is not set up yet.
pub fn routers(setup: Setup) -> Routers {
    let config = setup.0.config.clone();
    let separate = config.admin_bind.is_some();
    // Without an address in the settings, the first visit with the code decides.
    let origin = config.origin_set.then_some(config.admin_origin.as_str());

    let api = Router::new()
        .merge(state(SetupState {
            done: false,
            at: origin.map(str::to_owned),
        }))
        .route("/setup/begin", post(begin))
        .route("/setup/account/start", post(account_start))
        .route("/setup/account/finish", post(account_finish))
        .route("/{*rest}", any(api_not_found))
        // Only for the routes above.
        .layer(DefaultBodyLimit::max(16 * 1024))
        .merge(restore::routes());
    let admin = Router::new()
        .nest("/admin/api", api)
        .merge(pages(&config.web_dir.join("admin"), "/admin"));
    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/{*rest}", any(api_not_found));

    // Only an address from the settings, never one from the request.
    let to = match origin {
        Some(origin) => format!("{origin}/admin"),
        None => "/admin".into(),
    };
    let redirected = |router: Router<Setup>| {
        router.layer(middleware::from_fn_with_state(to.clone(), lead_to_setup))
    };
    if separate {
        Routers {
            app: finish(redirected(app), origin, ADMIN_POLICY, &setup),
            admin: Some(finish(admin, origin, ADMIN_POLICY, &setup)),
        }
    } else {
        Routers {
            app: finish(redirected(app.merge(admin)), origin, ADMIN_POLICY, &setup),
            admin: None,
        }
    }
}

/// Sends every page but the setup's own there. Temporary, because browsers
/// remember the other kind after the setup is over.
async fn lead_to_setup(State(to): State<String>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let below = |base: &str| {
        path.strip_prefix(base)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    if below("/admin") || below("/api") {
        next.run(request).await
    } else {
        Redirect::temporary(&to).into_response()
    }
}

/// Tells the page whether to begin with the setup. A server that is set up
/// answers this too.
pub fn state<S: Clone + Send + Sync + 'static>(state: SetupState) -> Router<S> {
    Router::new().route("/setup", get(async move || Json(state)))
}

async fn begin(
    State(setup): State<Setup>,
    headers: HeaderMap,
    Input(input): Input<SetupBegin>,
) -> Result<Response, ApiError> {
    let origin = origin_of(&headers).ok_or(ApiError(ErrorCode::Forbidden))?;
    let everyone = Who {
        key: [0; 32],
        account: None,
        familiar: false,
        address: None,
    };
    if let Some(limits) = &setup.0.limits
        && let Err(wait) = limits.attempt(everyone).await
    {
        return Ok(limits::too_soon(wait));
    }
    if !setup.fits(&input.code) {
        if setup.worth_saying() {
            tracing::warn!("a wrong setup code");
        }
        return Err(ApiError(ErrorCode::Unauthorized));
    }
    if let Some(limits) = &setup.0.limits {
        limits.succeeded(everyone);
    }
    let (token, hash) = token::create()?;
    *setup.0.begun.lock().unwrap_or_else(PoisonError::into_inner) = Some(Begun {
        token: hash,
        origin,
        until: Instant::now() + VALID_FOR,
        totp: None,
    });
    Ok(Json(SetupBegun { token }).into_response())
}

/// Gives out a new authenticator secret each time, in place of the one before.
async fn account_start(
    State(setup): State<Setup>,
    who: SettingUp,
) -> Result<Json<AdminSetupStart>, ApiError> {
    let secret = totp::new_secret()?;
    setup.begun(&who.token, &who.origin, |begun| begun.totp = Some(secret))?;
    let (secret, address) = totp::describe(&secret, "admin");
    Ok(Json(AdminSetupStart { secret, address }))
}

/// Makes the first admin, which ends the setup.
async fn account_finish(
    State(setup): State<Setup>,
    who: SettingUp,
    Input(input): Input<FirstAdmin>,
) -> Result<Response, ApiError> {
    terms::check(input.agreement)?;
    let secret = setup
        .begun(&who.token, &who.origin, |begun| begun.totp)?
        .ok_or(ApiError(ErrorCode::NotFound))?;
    // From here on the server is at this address.
    let mut config = setup.0.config.clone();
    config.found_at(&who.origin);
    let mut state = setup.0.app.clone();
    state.auth = Auth::new(&config, &state.secret);

    let new = admin::NewAdmin::check(&state, &input.email, input.password, &input.totp, &secret);
    let new = new.await?;
    let mut db = state.db.begin_with("BEGIN IMMEDIATE").await?;
    // The page may have asked for another secret in the meantime.
    let same = setup.begun(&who.token, &who.origin, |begun| begun.totp == Some(secret))?;
    if !same {
        return Err(ApiError(ErrorCode::NotFound));
    }
    end(&mut db, &config.origin).await?;
    let token = new.add(&mut db).await?;
    db.commit().await?;
    tracing::warn!("the server is set up");
    let answer = new.signed_in(&state, &token).await?;
    state.restart.ask();
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_that_others_would_guess_are_refused() {
        for bad in [
            "",
            "eleven char",
            "            ",
            "xxxxxxxxxxxxxxxx",
            "change-me-please",
            "Your Code Here",
            "password1234567",
            "-----------------",
        ] {
            assert!(check_code(bad).is_err(), "{bad}");
        }
        for good in [
            "seven brass kettles",
            "an example of seven brass kettles",
            "k3v9-qq2x-77ab",
        ] {
            assert!(check_code(good).is_ok(), "{good}");
        }
        let made = new_code().unwrap();
        assert_eq!(made.expose().len(), 23);
        assert!(check_code(made.expose()).is_ok());
        assert_ne!(made.expose(), new_code().unwrap().expose());
    }
}
