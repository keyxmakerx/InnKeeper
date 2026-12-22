//! Rules applied to every response and request.

use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use inn_protocol::ErrorCode;

use crate::{config, error::ApiError};

/// Which of the two web apps a router serves.
#[derive(Debug, Clone)]
pub struct Site {
    /// The only origin allowed to change anything through this router. None on a
    /// new server that does not know its address yet: then any that it could
    /// have, and its routes ask for proof that no other website can give.
    pub origin: Option<String>,
    pub policy: HeaderValue,
}

/// AI services that accept calls straight from a browser. A user's own keys and
/// messages go to them directly and never pass through this server.
///
/// Keep the list short: it is also the list of places injected code could send
/// data to. The admin can extend it with `INNKEEPER_EXTRA_AI_ORIGINS`.
const DIRECT_AI_ORIGINS: &str = "http://localhost:* http://127.0.0.1:* \
     ws://localhost:* ws://127.0.0.1:* \
     https://api.anthropic.com https://api.openai.com https://api.x.ai \
     https://generativelanguage.googleapis.com https://openrouter.ai \
     https://api.redpill.ai https://api.nano-gpt.com https://api.featherless.ai \
     https://api.arliai.com https://api.totalgpt.ai https://attested.lebrel.ai \
     https://wise.hemmingway.io";

/// The app may load only its own files. `wasm-unsafe-eval` allows WebAssembly
/// and nothing else.
pub fn app_policy(extra_ai_origins: &[String]) -> String {
    // ComfyUI sends its pictures over a socket, for which `http` in this list does
    // not count.
    let extra: String = extra_ai_origins
        .iter()
        .map(|origin| format!("{origin} {} ", origin.replacen("http", "ws", 1)))
        .collect();
    format!(
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; \
         img-src 'self' blob: data:; font-src 'self'; media-src 'self' blob:; \
         connect-src 'self' {DIRECT_AI_ORIGINS} {extra}; worker-src 'self'; \
         manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; \
         require-trusted-types-for 'script'; trusted-types svelte-trusted-html innkeeper-worker"
    )
}

pub const ADMIN_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
     img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; \
     form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; \
     trusted-types svelte-trusted-html";

pub async fn protect(State(site): State<Site>, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    // Built files carry a hash in their name, so they never change.
    let hashed = path.starts_with("/assets/") || path.starts_with("/admin/assets/");
    let api = path.starts_with("/api/") || path.starts_with("/admin/api/");

    let mut response = if comes_from_our_page(&site, request.method(), request.headers()) {
        next.run(request).await
    } else {
        ApiError(ErrorCode::Forbidden).into_response()
    };

    let cache = match (response.status().is_success(), hashed, api) {
        _ if response.status().is_redirection() => "no-store",
        (true, true, _) => "public, max-age=31536000, immutable",
        (_, _, true) => "no-store",
        _ => "no-cache",
    };
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, site.policy);
    for (name, value) in [
        (header::CACHE_CONTROL, cache),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::X_FRAME_OPTIONS, "DENY"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    // The vault depends on this one. Without it, script in the page could open
    // another website and hand it a key from the vault, to use there for as long
    // as it likes, even though the key cannot be read.
    headers.insert(
        "cross-origin-opener-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    let https = |origin: &String| origin.starts_with("https://");
    if site.origin.as_ref().is_some_and(https) {
        headers.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000"),
        );
    }
    response
}

/// Another website must not be able to act as a signed-in user. Browsers always
/// send `Origin` with requests that change something.
fn comes_from_our_page(site: &Site, method: &Method, headers: &HeaderMap) -> bool {
    if matches!(*method, Method::GET | Method::HEAD) {
        return true;
    }
    let Some(origin) = headers.get(header::ORIGIN) else {
        return false;
    };
    match &site.origin {
        Some(own) => origin.as_bytes() == own.as_bytes(),
        None => origin
            .to_str()
            .is_ok_and(|text| config::origin("Origin", text).is_ok_and(|read| read == text)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Injected code could send stories to every address here. A new one needs a
    /// security review.
    #[test]
    fn the_app_may_contact_these_and_nobody_else() {
        let policy = app_policy(&["https://llm.example".into()]);
        let contacts = policy
            .split("; ")
            .find_map(|part| part.strip_prefix("connect-src "));
        let contacts: Vec<_> = contacts.unwrap().split_whitespace().collect();
        assert_eq!(
            contacts,
            [
                "'self'",
                "http://localhost:*",
                "http://127.0.0.1:*",
                "ws://localhost:*",
                "ws://127.0.0.1:*",
                "https://api.anthropic.com",
                "https://api.openai.com",
                "https://api.x.ai",
                "https://generativelanguage.googleapis.com",
                "https://openrouter.ai",
                "https://api.redpill.ai",
                "https://api.nano-gpt.com",
                "https://api.featherless.ai",
                "https://api.arliai.com",
                "https://api.totalgpt.ai",
                "https://attested.lebrel.ai",
                "https://wise.hemmingway.io",
                "https://llm.example",
                "wss://llm.example",
            ]
        );
        assert!(ADMIN_POLICY.contains("connect-src 'self';"));
    }
}
