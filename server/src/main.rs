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
use innkeeper_server::{
    AppState,
    auth::{self, Auth, admin},
    backup::{self, InUse},
    config::Config,
    db,
    error::ApiError,
    files, library, logging,
    mail::Mail,
    relay::Relay,
    routers,
    secret::ServerSecret,
    shares,
    together::{self, Rooms},
    uploads::Uploads,
};
use tokio::net::TcpListener;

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
    let config = Config::from_env()?;
    files::private_dir(&config.data_dir)?;
    let _in_use = InUse::mark(&config.data_dir)?;
    backup::clear_unfinished(&config.data_dir)?;
    let state = open(&config).await?;
    admin::announce_setup(&state, &config.admin_origin)
        .await
        .map_err(failed)?;
    let pool = state.db.clone();
    tokio::spawn(db::keep_clean(pool.clone()));
    tokio::spawn(library::keep_clean(pool.clone()));
    let rooms = state.rooms.clone();
    let routers = routers(&config, state);
    let cleaned = pool.clone();
    tokio::spawn(async move {
        let mut hourly = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            hourly.tick().await;
            // A failure is logged where it happens. The next round tries again.
            let _ = auth::purge(&cleaned).await;
            let _ = shares::purge(&cleaned).await;
            let _ = together::purge(&cleaned).await;
        }
    });

    let app = listen(config.bind, routers.app, rooms.clone());
    match (config.admin_bind, routers.admin) {
        (Some(address), Some(admin)) => {
            tokio::try_join!(app, listen(address, admin, rooms))?;
        }
        _ => app.await?,
    }
    pool.close().await;
    Ok(())
}

async fn open(config: &Config) -> Result<AppState, Box<dyn Error>> {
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
    Ok(AppState {
        db,
        auth: Auth::new(config, &secret),
        mail: Mail::new(config, &secret),
        uploads: Uploads::default(),
        secret,
        relay: Relay::new()?,
        user_storage: config.user_storage,
        rooms: Rooms::default(),
    })
}

/// Makes a code for adding an admin while the server keeps running. For an
/// admin who lost their authenticator, and only for whoever runs the server.
async fn admin_code() -> Result<(), Box<dyn Error>> {
    let config = Config::from_env()?;
    // With the wrong folder this would make a new database, and a link that
    // leads nowhere.
    needs_database(&config.data_dir)?;
    let _in_use = InUse::mark(&config.data_dir)?;
    let state = open(&config).await?;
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

async fn listen(address: SocketAddr, router: Router, rooms: Rooms) -> std::io::Result<()> {
    let listener = TcpListener::bind(address).await?;
    tracing::info!(%address, "listening");
    let router = router.into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            stop_signal().await;
            // The server waits for open requests, and these would never end.
            rooms.close();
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
    stream
        .write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    if answer.starts_with("HTTP/1.1 200 ") {
        Ok(())
    } else {
        Err("the server is not healthy".into())
    }
}
