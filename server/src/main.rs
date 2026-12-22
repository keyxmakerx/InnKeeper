use std::{
    env,
    error::Error,
    io::{Read, Write},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    process::ExitCode,
    time::Duration,
};

use axum::Router;
use innkeeper_server::{
    AppState,
    auth::{self, Auth, admin},
    config::Config,
    db,
    error::ApiError,
    files, library, logging,
    relay::Relay,
    routers,
    secret::ServerSecret,
    shares,
    uploads::Uploads,
};
use tokio::net::TcpListener;
use tracing::Level;

#[tokio::main]
async fn main() -> ExitCode {
    // Fixed at INFO: libraries can print addresses and values at lower levels.
    tracing_subscriber::fmt().with_max_level(Level::INFO).init();
    logging::install_panic_hook();

    let result = match env::args().nth(1).as_deref() {
        None => serve().await,
        Some("healthcheck") => healthcheck(),
        Some("admin-code") => admin_code().await,
        Some(_) => Err("the commands are `healthcheck` and `admin-code`".into()),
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
    let state = open(&config).await?;
    admin::announce_setup(&state, &config.admin_origin)
        .await
        .map_err(failed)?;
    let pool = state.db.clone();
    tokio::spawn(db::keep_clean(pool.clone()));
    tokio::spawn(library::keep_clean(pool.clone()));
    let routers = routers(&config, state);
    let cleaned = pool.clone();
    tokio::spawn(async move {
        let mut hourly = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            hourly.tick().await;
            // A failure is logged where it happens. The next round tries again.
            let _ = auth::purge(&cleaned).await;
            let _ = shares::purge(&cleaned).await;
        }
    });

    let app = listen(config.bind, routers.app);
    match (config.admin_bind, routers.admin) {
        (Some(address), Some(admin)) => {
            tokio::try_join!(app, listen(address, admin))?;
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
    Ok(AppState {
        db: db::open(&config.data_dir).await?,
        auth: Auth::new(config, &secret),
        uploads: Uploads::default(),
        secret,
        relay: Relay::new()?,
        user_storage: config.user_storage,
    })
}

/// Makes a code for adding an admin while the server keeps running. For an
/// admin who lost their authenticator, and only for whoever runs the server.
async fn admin_code() -> Result<(), Box<dyn Error>> {
    let config = Config::from_env()?;
    // With the wrong folder this would make a new database, and a link that
    // leads nowhere.
    if !db::exists(&config.data_dir) {
        return Err(format!(
            "there is no database in {}. Start the server once, or set \
             INNKEEPER_DATA_DIR to the folder it uses",
            config.data_dir.display()
        )
        .into());
    }
    let state = open(&config).await?;
    let link = admin::new_setup_link(&state, &config.admin_origin)
        .await
        .map_err(failed)?;
    // Goes to whoever ran the command, and not to the running server's log.
    tracing::warn!("works once, for a day: {}", link.expose());
    state.db.close().await;
    Ok(())
}

fn failed(error: ApiError) -> Box<dyn Error> {
    format!("the database did not answer: {:?}", error.0).into()
}

async fn listen(address: SocketAddr, router: Router) -> std::io::Result<()> {
    let listener = TcpListener::bind(address).await?;
    tracing::info!(%address, "listening");
    let router = router.into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, router)
        .with_graceful_shutdown(stop_signal())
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
