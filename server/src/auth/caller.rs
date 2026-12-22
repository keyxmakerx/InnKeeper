//! Where a request came from, for limiting guesses. Kept in memory only, and
//! never logged or stored.

use std::{
    net::{IpAddr, Ipv6Addr, SocketAddr},
    sync::Once,
};

use axum::{
    extract::{ConnectInfo, FromRequestParts},
    http::{HeaderMap, request::Parts},
};

use crate::{AppState, config::Network, error::ApiError};

/// The cookies and, if it can be known, the address of whoever is asking.
pub struct Caller {
    pub headers: HeaderMap,
    pub address: Option<IpAddr>,
}

impl FromRequestParts<AppState> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>();
        let trusted = &state.auth.0.trusted_proxy;
        let address = peer.and_then(|peer| address(peer.0.ip(), &parts.headers, trusted));
        if peer.is_some() && address.is_none() && !trusted.is_empty() {
            static TOLD: Once = Once::new();
            TOLD.call_once(|| {
                tracing::warn!(
                    "INNKEEPER_TRUSTED_PROXY is set, but the proxy sends no visitor address \
                     that can be read, so guesses are not limited per visitor. It must send \
                     X-Forwarded-For with plain addresses, without a port"
                );
            });
        }
        Ok(Self {
            headers: parts.headers.clone(),
            address,
        })
    }
}

/// Without a named proxy the answer is none: the address would be the proxy's,
/// shared by everyone, and the header could be anyone's invention.
fn address(peer: IpAddr, headers: &HeaderMap, trusted: &[Network]) -> Option<IpAddr> {
    if trusted.is_empty() {
        return None;
    }
    let is_proxy = |ip: IpAddr| trusted.iter().any(|network| network.contains(ip));
    let peer = peer.to_canonical();
    if !is_proxy(peer) {
        return Some(whole_home(peer));
    }
    // Each proxy adds to the end, so only the end can be believed.
    let forwarded: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .flat_map(|value| value.to_str().unwrap_or("").split(','))
        .collect();
    for entry in forwarded.into_iter().rev() {
        let ip = entry.trim().parse::<IpAddr>().ok()?.to_canonical();
        if !is_proxy(ip) {
            return Some(whole_home(ip));
        }
    }
    None
}

/// One customer usually holds a whole /64 of IPv6, so it counts as one address.
fn whole_home(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V4(_) => ip,
        IpAddr::V6(ip) => Ipv6Addr::from_bits(ip.to_bits() & (u128::MAX << 64)).into(),
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    #[test]
    fn only_a_named_proxy_is_believed() {
        let proxy = [Network::parse("172.16.0.0/12").unwrap()];
        let find = |peer: &str, header: &'static str, trusted: &[Network]| {
            let mut headers = HeaderMap::new();
            if !header.is_empty() {
                headers.insert("x-forwarded-for", HeaderValue::from_static(header));
            }
            address(peer.parse().unwrap(), &headers, trusted).map(|ip| ip.to_string())
        };
        let some = |text: &str| Some(text.to_owned());
        assert_eq!(find("172.18.0.1", "203.0.113.9", &[]), None);
        assert_eq!(
            find("172.18.0.1", "203.0.113.9", &proxy),
            some("203.0.113.9")
        );
        // The visitor invented the first entry.
        let two = "198.51.100.1, 203.0.113.9";
        assert_eq!(find("172.18.0.1", two, &proxy), some("203.0.113.9"));
        let chain = "203.0.113.9, 172.18.0.5";
        assert_eq!(
            find("::ffff:172.18.0.1", chain, &proxy),
            some("203.0.113.9")
        );
        // Straight to the server, with an invented header.
        assert_eq!(find("192.0.2.4", "203.0.113.9", &proxy), some("192.0.2.4"));
        assert_eq!(find("172.18.0.1", "", &proxy), None);
        assert_eq!(find("172.18.0.1", "nonsense", &proxy), None);
        let v6 = "2001:db8:1:2:3:4:5:6";
        assert_eq!(find("172.18.0.1", v6, &proxy), some("2001:db8:1:2::"));
    }
}
