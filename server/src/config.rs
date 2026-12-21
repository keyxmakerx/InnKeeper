use std::{env, net::SocketAddr, path::PathBuf};

use axum::http::Uri;

/// Settings, all read from environment variables at start.
#[derive(Debug, Clone)]
pub struct Config {
    /// `INNKEEPER_BIND`: where the app listens.
    pub bind: SocketAddr,
    /// `INNKEEPER_ADMIN_BIND`: optional separate listener for `/admin`. When
    /// set, the main listener no longer answers `/admin`.
    pub admin_bind: Option<SocketAddr>,
    /// `INNKEEPER_ORIGIN`: the address people type, such as `https://inn.example`.
    pub origin: String,
    /// `INNKEEPER_ADMIN_ORIGIN`: the same for `/admin`, if it has its own name.
    pub admin_origin: String,
    /// `INNKEEPER_EXTRA_AI_ORIGINS`: addresses, separated by spaces, that
    /// browsers may call as a user's own AI service, on top of the built-in
    /// ones.
    pub extra_ai_origins: Vec<String>,
    /// `INNKEEPER_SECRET_FILE`: the server's own secret, made on first start.
    pub secret_file: PathBuf,
    /// `INNKEEPER_DATA_DIR`: the database and encrypted files. Must be on a
    /// local disk, because SQLite's write-ahead log does not work on a network
    /// share.
    pub data_dir: PathBuf,
    /// `INNKEEPER_USER_STORAGE_MB`: how much each user may store, in bytes here.
    pub user_storage: u64,
    /// `INNKEEPER_WEB_DIR`: the built web files.
    pub web_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|name| env::var(name).ok())
    }

    fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        // An empty value in a compose file means "not set".
        let get = |name: &str| get(name).filter(|value| !value.trim().is_empty());
        let address = |name: &str, value: String| {
            value
                .parse::<SocketAddr>()
                .map_err(|_| format!("{name} must look like 0.0.0.0:8080"))
        };

        let bind = address(
            "INNKEEPER_BIND",
            get("INNKEEPER_BIND").unwrap_or_else(|| "127.0.0.1:8080".into()),
        )?;
        let admin_bind = get("INNKEEPER_ADMIN_BIND")
            .map(|value| address("INNKEEPER_ADMIN_BIND", value))
            .transpose()?;
        let origin = origin(
            "INNKEEPER_ORIGIN",
            &get("INNKEEPER_ORIGIN").unwrap_or_else(|| "http://localhost:8080".into()),
        )?;
        let admin_origin = match get("INNKEEPER_ADMIN_ORIGIN") {
            Some(value) => self::origin("INNKEEPER_ADMIN_ORIGIN", &value)?,
            None => origin.clone(),
        };

        if admin_origin != origin && admin_bind.is_none() {
            return Err(
                "INNKEEPER_ADMIN_ORIGIN differs from INNKEEPER_ORIGIN, so set \
                 INNKEEPER_ADMIN_BIND too. Otherwise /admin would still answer on the \
                 public address"
                    .into(),
            );
        }
        let extra_ai_origins = get("INNKEEPER_EXTRA_AI_ORIGINS")
            .unwrap_or_default()
            .split_whitespace()
            .map(|value| self::origin("INNKEEPER_EXTRA_AI_ORIGINS", value))
            .collect::<Result<_, _>>()?;
        let data_dir: PathBuf = get("INNKEEPER_DATA_DIR")
            .unwrap_or_else(|| "data".into())
            .into();

        let user_storage = get("INNKEEPER_USER_STORAGE_MB")
            .unwrap_or_else(|| "2048".into())
            .trim()
            .parse::<u32>()
            .map_err(|_| "INNKEEPER_USER_STORAGE_MB must be a whole number")?;

        Ok(Self {
            bind,
            admin_bind,
            origin,
            admin_origin,
            extra_ai_origins,
            secret_file: get("INNKEEPER_SECRET_FILE")
                .map_or_else(|| data_dir.join("server.secret"), PathBuf::from),
            data_dir,
            user_storage: u64::from(user_storage) << 20,
            web_dir: get("INNKEEPER_WEB_DIR")
                .unwrap_or_else(|| "web/dist".into())
                .into(),
        })
    }
}

/// Checks an origin and returns it exactly as a browser would send it.
fn origin(name: &str, value: &str) -> Result<String, String> {
    let problem = || {
        format!(
            "{name} must be an https address with no path, such as https://inn.example \
             (plain http is accepted only for localhost)"
        )
    };
    let uri: Uri = value.trim().parse().map_err(|_| problem())?;
    let scheme = uri.scheme_str().ok_or_else(problem)?;
    let host = uri.host().ok_or_else(problem)?.to_ascii_lowercase();
    let bare = uri.path() == "/" && uri.query().is_none();
    // `authority` also covers `user@host`, which is never part of an origin.
    let has_user = uri.authority().is_some_and(|a| a.as_str().contains('@'));
    // Stricter than the URL rules, which allow `;` and `*` in a name.
    let plain_host = host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '[' | ']' | ':'));
    let secure = scheme == "https" || (scheme == "http" && host == "localhost");
    if !bare || has_user || !plain_host || !secure {
        return Err(problem());
    }
    let default_port = if scheme == "https" { 443 } else { 80 };
    Ok(match uri.port_u16() {
        Some(port) if port != default_port => format!("{scheme}://{host}:{port}"),
        _ => format!("{scheme}://{host}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load(vars: &[(&str, &str)]) -> Result<Config, String> {
        Config::from_lookup(|name| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.to_string())
        })
    }

    #[test]
    fn defaults_listen_on_this_computer_only() {
        let config = load(&[("INNKEEPER_ADMIN_BIND", "")]).unwrap();
        assert!(config.bind.ip().is_loopback());
        assert_eq!(config.admin_bind, None);
        assert_eq!(config.admin_origin, config.origin);
        assert_eq!(config.user_storage, 2 << 30);
    }

    #[test]
    fn a_storage_limit_that_is_not_a_number_is_refused() {
        for bad in ["2 GB", "-1", "1.5"] {
            assert!(
                load(&[("INNKEEPER_USER_STORAGE_MB", bad)]).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn origins_are_written_the_way_browsers_send_them() {
        let config = load(&[("INNKEEPER_ORIGIN", "https://Inn.Example:443/")]).unwrap();
        assert_eq!(config.origin, "https://inn.example");
    }

    #[test]
    fn a_separate_admin_name_needs_a_separate_listener() {
        let name = ("INNKEEPER_ADMIN_ORIGIN", "https://desk.example");
        assert!(load(&[name]).is_err());
        assert!(load(&[name, ("INNKEEPER_ADMIN_BIND", "127.0.0.1:8081")]).is_ok());
    }

    #[test]
    fn unsafe_origins_are_refused() {
        // The last two could otherwise add rules to the content policy.
        for bad in [
            "http://inn.example",
            "inn.example",
            "https://inn.example/app",
            "https://user@inn.example",
            "https://inn.example;script-src",
            "https://*",
        ] {
            for name in ["INNKEEPER_ORIGIN", "INNKEEPER_EXTRA_AI_ORIGINS"] {
                assert!(load(&[(name, bad)]).is_err(), "{name} {bad}");
            }
        }
    }
}
