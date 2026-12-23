use std::{
    env,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
};

use axum::http::Uri;
use inn_protocol::Private;

use crate::copies;

/// Where `/admin` listens if it has an address of its own and the settings name no
/// other place.
const ADMIN_PORT: u16 = 8081;

/// Settings, all read from environment variables at start.
#[derive(Debug, Clone)]
pub struct Config {
    /// `INNKEEPER_BIND`: where the app listens.
    pub bind: SocketAddr,
    /// `INNKEEPER_ADMIN_BIND`: optional separate listener for `/admin`. When
    /// set, the main listener no longer answers `/admin`. An admin address of its
    /// own always gets one.
    pub admin_bind: Option<SocketAddr>,
    /// `INNKEEPER_ORIGIN`: the address people type, such as `https://inn.example`.
    pub origin: String,
    /// Whether the settings name the origin. Otherwise it is the address the
    /// server was set up at, see [`Config::found_at`].
    pub origin_set: bool,
    /// `INNKEEPER_SETUP_CODE`: what a new server asks for before it can be set
    /// up. Not used again afterwards.
    pub setup_code: Option<Private<String>>,
    /// `INNKEEPER_ADMIN_CODE`: a new word here has the next start log one link that
    /// makes an admin, see [`crate::auth::admin::setup_link_for`].
    pub admin_code: Option<Private<String>>,
    /// `INNKEEPER_ADMIN_ORIGIN`: the only address for `/admin`, if it has its own.
    pub admin_origin: String,
    /// `INNKEEPER_EXTRA_AI_ORIGINS`: addresses, separated by spaces, that
    /// browsers may call as a user's own AI service, on top of the built-in
    /// ones.
    pub extra_ai_origins: Vec<String>,
    /// `INNKEEPER_TRUSTED_PROXY`: addresses or ranges of your reverse proxy,
    /// separated by spaces, such as `172.16.0.0/12`. With it, password guessing
    /// is limited per visitor. The proxy must set `X-Forwarded-For`. Name only
    /// the proxy, because these addresses are believed about where a visitor is.
    pub trusted_proxy: Vec<Network>,
    /// `INNKEEPER_SECRET_FILE`: the server's own secret, made on first start.
    pub secret_file: PathBuf,
    /// `INNKEEPER_DATA_DIR`: the database and encrypted files. Must be on a
    /// local disk, because SQLite's write-ahead log does not work on a network
    /// share.
    pub data_dir: PathBuf,
    /// `INNKEEPER_BACKUP_DIR`: where the server keeps copies of the database. Best
    /// on another disk than the database.
    pub backup_dir: PathBuf,
    /// `INNKEEPER_USER_STORAGE_MB`: how much each user may store, in bytes here.
    pub user_storage: u64,
    /// `INNKEEPER_WEB_DIR`: the built web files.
    pub web_dir: PathBuf,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|name| env::var(name).ok())
    }

    /// Takes over the address that the server was set up at, unless the settings
    /// name one.
    pub fn found_at(&mut self, origin: &str) {
        if !self.origin_set {
            origin.clone_into(&mut self.origin);
            // One of its own is accepted only together with `INNKEEPER_ORIGIN`.
            origin.clone_into(&mut self.admin_origin);
        }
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
        let named = get("INNKEEPER_ORIGIN");
        let origin_set = named.is_some();
        let origin = origin(
            "INNKEEPER_ORIGIN",
            &named.unwrap_or_else(|| "http://localhost:8080".into()),
        )?;
        let admin_origin = match get("INNKEEPER_ADMIN_ORIGIN") {
            Some(value) => self::origin("INNKEEPER_ADMIN_ORIGIN", &value)?,
            None => origin.clone(),
        };

        if get("INNKEEPER_ADMIN_ORIGIN").is_some() && !origin_set {
            return Err(
                "INNKEEPER_ADMIN_ORIGIN is set, so set INNKEEPER_ORIGIN too: the address \
                 people use for the app"
                    .into(),
            );
        }
        // The app's listener must not answer for /admin then.
        let admin_bind = admin_bind.or_else(|| {
            let apart = admin_origin != origin;
            apart.then(|| SocketAddr::new(bind.ip(), ADMIN_PORT))
        });
        let extra_ai_origins = get("INNKEEPER_EXTRA_AI_ORIGINS")
            .unwrap_or_default()
            .split_whitespace()
            .map(|value| self::origin("INNKEEPER_EXTRA_AI_ORIGINS", value))
            .collect::<Result<_, _>>()?;
        let trusted_proxy = get("INNKEEPER_TRUSTED_PROXY")
            .unwrap_or_default()
            .split_whitespace()
            .map(|value| {
                Network::parse(value).ok_or_else(|| {
                    "INNKEEPER_TRUSTED_PROXY must hold addresses such as 172.18.0.1 \
                     or ranges such as 172.16.0.0/12"
                        .to_owned()
                })
            })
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
            origin_set,
            setup_code: get("INNKEEPER_SETUP_CODE").map(Private::from),
            admin_code: get("INNKEEPER_ADMIN_CODE").map(Private::from),
            admin_origin,
            extra_ai_origins,
            trusted_proxy,
            secret_file: get("INNKEEPER_SECRET_FILE")
                .map_or_else(|| data_dir.join("server.secret"), PathBuf::from),
            backup_dir: get("INNKEEPER_BACKUP_DIR")
                .map_or_else(|| copies::usual_folder(&data_dir), PathBuf::from),
            data_dir,
            user_storage: u64::from(user_storage) << 20,
            web_dir: get("INNKEEPER_WEB_DIR")
                .unwrap_or_else(|| "web/dist".into())
                .into(),
        })
    }
}

/// An address range, such as `172.16.0.0/12`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Network {
    address: IpAddr,
    prefix: u32,
}

impl Network {
    /// Reads a range, or a single address.
    pub fn parse(text: &str) -> Option<Self> {
        let (address, prefix) = match text.split_once('/') {
            Some((address, prefix)) => (address, Some(prefix.parse().ok()?)),
            None => (text, None),
        };
        let address: IpAddr = address.parse().ok()?;
        let longest = if address.is_ipv4() { 32 } else { 128 };
        let prefix = prefix.unwrap_or(longest);
        // Zero would trust everyone.
        (1..=longest)
            .contains(&prefix)
            .then_some(Self { address, prefix })
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        match (self.address, ip) {
            (IpAddr::V4(a), IpAddr::V4(b)) => {
                (a.to_bits() ^ b.to_bits()) >> (32 - self.prefix) == 0
            }
            (IpAddr::V6(a), IpAddr::V6(b)) => {
                (a.to_bits() ^ b.to_bits()) >> (128 - self.prefix) == 0
            }
            _ => false,
        }
    }
}

/// Checks an origin and returns it exactly as a browser would send it.
pub fn origin(name: &str, value: &str) -> Result<String, String> {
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
    fn proxy_ranges_are_read_and_matched() {
        let config = load(&[("INNKEEPER_TRUSTED_PROXY", "172.16.0.0/12 ::1")]).unwrap();
        let trusted = |ip: &str| {
            let ip = ip.parse().unwrap();
            config.trusted_proxy.iter().any(|n| n.contains(ip))
        };
        assert!(trusted("172.31.255.255") && trusted("::1"));
        assert!(!trusted("172.32.0.0") && !trusted("::2"));
        for bad in ["0.0.0.0/0", "10.0.0.0/33", "proxy", "10.0.0.0/"] {
            assert!(load(&[("INNKEEPER_TRUSTED_PROXY", bad)]).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_separate_admin_name_needs_a_separate_listener() {
        let name = ("INNKEEPER_ADMIN_ORIGIN", "https://desk.example");
        let app = ("INNKEEPER_ORIGIN", "https://inn.example");
        let listener = ("INNKEEPER_ADMIN_BIND", "127.0.0.1:8081");
        let bind = ("INNKEEPER_BIND", "0.0.0.0:8080");
        let config = load(&[name, app, bind]).unwrap();
        assert_eq!(config.admin_bind, Some("0.0.0.0:8081".parse().unwrap()));
        assert_eq!(load(&[app, bind]).unwrap().admin_bind, None);
        assert!(load(&[name, listener]).is_err(), "where is the app?");
        assert!(load(&[name, app, listener]).is_ok());
    }

    #[test]
    fn an_address_in_the_settings_wins_over_the_one_found() {
        let mut config = load(&[]).unwrap();
        config.found_at("https://inn.example");
        assert_eq!(config.origin, "https://inn.example");
        assert_eq!(config.admin_origin, "https://inn.example");
        let mut config = load(&[("INNKEEPER_ORIGIN", "https://other.example")]).unwrap();
        config.found_at("https://inn.example");
        assert_eq!(config.origin, "https://other.example");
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
