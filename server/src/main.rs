use std::{
    env,
    error::Error,
    fs,
    io::{self, IsTerminal, Read, Write},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    path::Path,
    process::ExitCode,
    time::Duration,
};

use axum::Router;
use inn_protocol::Private;
use innkeeper_server::{
    AppState,
    auth::{
        self, Auth, admin,
        setup::{self, Setup},
    },
    backup::{self, InUse},
    config::Config,
    copies::Copies,
    db,
    error::ApiError,
    files, library, logging,
    mail::Mail,
    relay::{Relay, usage},
    restart::Restart,
    restore::{Restore, bring_in},
    routers,
    secret::ServerSecret,
    shares,
    together::{self, Rooms},
    uploads::Uploads,
};
use sqlx::SqlitePool;
use tokio::{net::TcpListener, sync::watch, task::JoinSet};

#[tokio::main]
#[expect(clippy::disallowed_methods, reason = "chooses where the log goes")]
async fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let arguments: Vec<&str> = arguments.iter().map(String::as_str).collect();

    if arguments.first() == Some(&"backup") {
        // The backup itself may be going to the usual output.
        logging::start(io::stderr);
    } else {
        logging::start_on_stdout();
    }
    logging::install_panic_hook();

    let result = match arguments[..] {
        [] => serve().await,
        ["healthcheck"] => healthcheck(),
        ["admin-code"] => admin_code().await,
        ["backup", file] => backup(file).await,
        ["restore", file] => restore(file, false).await,
        ["restore", file, "--replace"] | ["restore", "--replace", file] => {
            restore(file, true).await
        }
        ["restore-secret", file] => restore_secret(file).await,
        _ => Err(
            "the commands are `healthcheck`, `admin-code`, `backup FILE`, \
                  `restore FILE` and `restore-secret FILE`. A dash in place of FILE means \
                  the usual output or input"
                .into(),
        ),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, "stopped");
            ExitCode::FAILURE
        }
    }
}

async fn serve() -> Result<(), Box<dyn Error>> {
    // One listener for the whole run, so that no signal falls between two rounds.
    let (stop, stopped) = watch::channel(false);
    tokio::spawn(async move {
        stop_signal().await;
        let _ = stop.send(true);
    });
    while !*stopped.borrow() {
        serve_once(stopped.clone()).await?;
    }
    Ok(())
}

/// Runs the service until the program is told to stop or something asks for a
/// restart. Everything is read anew each time.
async fn serve_once(stopped: watch::Receiver<bool>) -> Result<(), Box<dyn Error>> {
    let mut config = Config::from_env()?;
    files::private_dir(&config.data_dir)?;
    bring_in(&config.data_dir, &config.secret_file).await?;
    let _in_use = InUse::mark(&config.data_dir)?;
    backup::clear_unfinished(&config.data_dir)?;
    let state = open(&mut config).await?;
    let pool = state.db.clone();
    if let Some(word) = &config.admin_code {
        show_admin_link(&state, word, &config.admin_origin).await?;
    }
    let restart = state.restart.clone();
    let rooms = state.rooms.clone();

    // Ends with this round, when it is dropped.
    let mut chores = JoinSet::new();
    let routers = if setup::is_done(&pool).await.map_err(failed)? {
        chores.spawn(db::keep_clean(pool.clone()));
        chores.spawn(library::keep_clean(pool.clone()));
        chores.spawn(state.copies.clone().keep_nightly(pool.clone()));
        chores.spawn(purge_hourly(pool.clone()));
        routers(&config, state)
    } else {
        setup::routers(Setup::new(state, config.clone())?)
    };

    let (end, ended) = watch::channel(false);
    let app = listen(config.bind, routers.app, ended.clone());
    let admin = async {
        match (config.admin_bind, routers.admin) {
            (Some(address), Some(admin)) => listen(address, admin, ended).await,
            _ => Ok(()),
        }
    };
    let ending = async {
        let mut told = stopped;
        let why = tokio::select! {
            _ = told.wait_for(|stop| *stop) => None,
            () = restart.asked() => Some(LAST_ANSWERS),
        };
        let _ = end.send(true);
        // The listeners wait for open requests, and these would never end.
        rooms.close();
        // Docker sets the limit when it stops the server.
        match why {
            Some(limit) => tokio::time::sleep(limit).await,
            None => std::future::pending().await,
        }
    };
    tokio::select! {
        done = async { tokio::try_join!(app, admin) } => { done?; }
        () = ending => {}
    }
    drop(chores);
    // A request that is still at work must not hold up a restart for good.
    let _ = tokio::time::timeout(LAST_ANSWERS, pool.close()).await;
    Ok(())
}

/// How long a restart waits for answers that are under way.
const LAST_ANSWERS: Duration = Duration::from_secs(5);

async fn purge_hourly(pool: SqlitePool) {
    let mut hourly = tokio::time::interval(Duration::from_secs(60 * 60));
    loop {
        hourly.tick().await;
        // A failure is logged where it happens. The next round tries again.
        let _ = auth::purge(&pool).await;
        let _ = shares::purge(&pool).await;
        let _ = usage::purge(&pool).await;
        let _ = together::purge(&pool).await;
    }
}

/// Opens the database, and takes from it the address the server was set up at.
async fn open(config: &mut Config) -> Result<AppState, Box<dyn Error>> {
    files::private_dir(&config.data_dir)?;
    if db::exists(&config.data_dir) && !config.secret_file.exists() {
        return Err(format!(
            "there is a database but no server secret at {}. Restore the secret from \
             your backup: without it nobody can sign in with a password",
            config.secret_file.display()
        )
        .into());
    }
    if config.secret_file.starts_with(&config.data_dir) {
        tracing::warn!(
            "the server secret is kept beside the database, so one stolen backup holds \
             both. Set INNKEEPER_SECRET_FILE to a place outside the data folder"
        );
    }
    // Before the database: a database left behind without a secret would make
    // every later start ask for a secret that never existed.
    let secret = ServerSecret::load_or_create(&config.secret_file)?;
    let db = db::open(&config.data_dir).await?;
    backup::fits(&db, &secret).await?;
    if let Some(origin) = setup::origin(&db).await.map_err(failed)? {
        config.found_at(&origin);
        if config.origin != origin {
            tracing::warn!(
                "INNKEEPER_ORIGIN is not the address this server was set up at. Passkeys work \
                 only at the address they were made at"
            );
        }
    }
    Ok(AppState {
        db,
        auth: Auth::new(config, &secret),
        mail: Mail::new(config, &secret),
        copies: Copies::new(config, &secret),
        restore: Restore::new(config),
        uploads: Uploads::default(),
        secret,
        relay: Relay::new()?,
        user_storage: config.user_storage,
        rooms: Rooms::default(),
        restart: Restart::default(),
    })
}

/// For an admin who is locked out and has no terminal on the machine. Whoever can
/// write the settings and read the log runs the server.
async fn show_admin_link(
    state: &AppState,
    word: &Private<String>,
    origin: &str,
) -> Result<(), Box<dyn Error>> {
    if let Some(link) = admin::setup_link_for(state, word, origin)
        .await
        .map_err(failed)?
    {
        tracing::warn!("works once, for a day: {}", link.expose());
        tracing::warn!("take INNKEEPER_ADMIN_CODE out of the settings again");
    } else {
        tracing::warn!(
            "INNKEEPER_ADMIN_CODE makes no link: this word was here before, or the server was \
             not set up yet. Take it out, or write another word for a new link"
        );
    }
    Ok(())
}

/// Makes a code for adding an admin while the server keeps running. For an
/// admin who lost their authenticator, and only for whoever runs the server.
async fn admin_code() -> Result<(), Box<dyn Error>> {
    let mut config = Config::from_env()?;
    // With the wrong folder this would make a new database, and a link that
    // leads nowhere.
    needs_database(&config.data_dir)?;
    let _in_use = InUse::mark(&config.data_dir)?;
    let state = open(&mut config).await?;
    if !setup::is_done(&state.db).await.map_err(failed)? {
        return Err("this server is not set up yet. Open its address in a browser".into());
    }
    let link = admin::new_setup_link(&state, &config.admin_origin)
        .await
        .map_err(failed)?;
    // Goes to whoever ran the command, and not to the running server's log.
    tracing::warn!("works once, for a day: {}", link.expose());
    state.db.close().await;
    Ok(())
}

fn needs_database(data_dir: &Path) -> Result<(), Box<dyn Error>> {
    if db::exists(data_dir) {
        return Ok(());
    }
    Err(format!(
        "there is no database in {}. Start the server once, or set \
         INNKEEPER_DATA_DIR to the folder it uses",
        data_dir.display()
    )
    .into())
}

/// The usual output or input in place of a file.
const PIPE: &str = "-";

#[expect(clippy::disallowed_methods, reason = "a locked copy, asked for")]
async fn backup(file: &str) -> Result<(), Box<dyn Error>> {
    let config = Config::from_env()?;
    needs_database(&config.data_dir)?;
    if file == PIPE {
        let mut out = io::stdout().lock();
        if out.is_terminal() {
            return Err("send the backup into a file: add `> innkeeper-backup.db`".into());
        }
        backup::to_writer(&config.data_dir, &mut out).await?;
    } else {
        backup::to_file(&config.data_dir, Path::new(file)).await?;
    }
    tracing::info!(
        "the backup is complete. It does not hold the server secret. Save that once too, in \
         another place: without it no password works, and a thief needs both"
    );
    Ok(())
}

async fn restore(file: &str, replace: bool) -> Result<(), Box<dyn Error>> {
    let config = Config::from_env()?;
    let mut source = input(file)?;
    backup::restore(&config.data_dir, &config.secret_file, &mut source, replace).await?;
    if config.secret_file.exists() {
        tracing::info!(
            "the backup is in place. Everybody has to sign in again. Passwords, accounts and \
             admins are as they were then: look through the lists in /admin before you let \
             others in"
        );
    } else {
        tracing::warn!("the backup is in place. Now bring back the server secret too");
    }
    Ok(())
}

async fn restore_secret(file: &str) -> Result<(), Box<dyn Error>> {
    let config = Config::from_env()?;
    backup::restore_secret(&config.data_dir, &config.secret_file, &mut input(file)?).await?;
    tracing::info!("the server secret is in place");
    Ok(())
}

fn input(file: &str) -> io::Result<Box<dyn Read>> {
    Ok(if file == PIPE {
        Box::new(io::stdin())
    } else {
        Box::new(fs::File::open(file)?)
    })
}

fn failed(error: ApiError) -> Box<dyn Error> {
    format!("the database did not answer: {:?}", error.0).into()
}

async fn listen(
    address: SocketAddr,
    router: Router,
    mut ended: watch::Receiver<bool>,
) -> io::Result<()> {
    let listener = TcpListener::bind(address).await?;
    tracing::info!(%address, "listening");
    let router = router.into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            let _ = ended.wait_for(|end| *end).await;
        })
        .await
}

async fn stop_signal() {
    let interrupt = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        use tokio::signal::unix::{SignalKind, signal};
        match signal(SignalKind::terminate()) {
            Ok(mut stream) => {
                stream.recv().await;
            }
            Err(_) => std::future::pending().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = interrupt => {}
        () = terminate => {}
    }
}

/// Used by Docker, whose minimal image has no curl.
fn healthcheck() -> Result<(), Box<dyn Error>> {
    let mut address = Config::from_env()?.bind;
    if address.ip().is_unspecified() {
        address.set_ip(match address {
            SocketAddr::V4(_) => Ipv4Addr::LOCALHOST.into(),
            SocketAddr::V6(_) => Ipv6Addr::LOCALHOST.into(),
        });
    }
    let timeout = Duration::from_secs(3);
    let mut stream = TcpStream::connect_timeout(&address, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.write_all(
        b"GET /api/health HTTP/1.1\r\nHost: localhost\r\n\
          X-Innkeeper-Background: 1\r\nConnection: close\r\n\r\n",
    )?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    if answer.starts_with("HTTP/1.1 200 ") {
        Ok(())
    } else {
        Err("the server is not healthy".into())
    }
}
