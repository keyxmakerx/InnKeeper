//! Which kind of browser asks, roughly, for a notice to its owner. A browser
//! can claim to be another, so nothing is decided by it.

use axum::http::{HeaderMap, header};

/// What stands in the header, and what we call it. The first that fits counts:
/// most browsers also name the ones they are made from.
const NAMES: [(&str, &str); 8] = [
    ("Edg", "Edge"),
    ("OPR/", "Opera"),
    ("SamsungBrowser/", "Samsung Internet"),
    ("Firefox/", "Firefox"),
    ("FxiOS/", "Firefox"),
    ("CriOS/", "Chrome"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
];
const SYSTEMS: [(&str, &str); 7] = [
    ("iPhone", "an iPhone"),
    ("iPad", "an iPad"),
    ("Android", "Android"),
    ("Windows", "Windows"),
    ("CrOS", "a Chromebook"),
    // An iPad says this too.
    ("Macintosh", "a Mac or iPad"),
    ("Linux", "Linux"),
];

/// Such as "Firefox on Windows". Made only of the words above.
pub(super) fn kind(headers: &HeaderMap) -> Option<String> {
    let claimed = headers.get(header::USER_AGENT)?.to_str().ok()?;
    let find = |list: &[(&str, &'static str)]| {
        let known = list.iter().find(|(sign, _)| claimed.contains(sign));
        known.map(|(_, name)| *name)
    };
    match (find(&NAMES), find(&SYSTEMS)) {
        (Some(name), Some(system)) => Some(format!("{name} on {system}")),
        (Some(name), None) => Some(name.to_owned()),
        (None, Some(system)) => Some(format!("a browser on {system}")),
        (None, None) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_browser_is_named_only_in_our_own_words() {
        let cases = [
            (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
                Some("Firefox on Windows"),
            ),
            (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) \
                 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
                Some("Edge on Windows"),
            ),
            (
                "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) \
                 Chrome/140.0.0.0 Mobile Safari/537.36",
                Some("Chrome on Android"),
            ),
            (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 \
                 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
                Some("Safari on an iPhone"),
            ),
            ("Something else (Linux)", Some("a browser on Linux")),
            ("Firefox/1 visit example.com", Some("Firefox")),
            ("https://example.com", None),
            ("", None),
        ];
        for (claimed, name) in cases {
            let mut headers = HeaderMap::new();
            headers.insert(header::USER_AGENT, claimed.parse().unwrap());
            assert_eq!(kind(&headers).as_deref(), name, "{claimed}");
        }
        assert_eq!(kind(&HeaderMap::new()), None);
    }
}
