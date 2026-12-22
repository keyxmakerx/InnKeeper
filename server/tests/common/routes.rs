//! Checks that the privacy test really used every route.

use std::{collections::HashSet, fs, path::Path};

const METHODS: [&str; 6] = ["get", "head", "post", "put", "patch", "delete"];

pub fn sources(folder: &Path, all: &mut String) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, all);
        } else {
            all.push_str(&fs::read_to_string(path).unwrap());
        }
    }
}

/// The code of the server.
pub fn code() -> String {
    let mut code = String::new();
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    sources(&folder, &mut code);
    code
}

/// The text up to the bracket that closes a call.
pub fn arguments(call: &str) -> &str {
    let mut depth = 1;
    for (at, letter) in call.char_indices() {
        match letter {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if depth == 0 {
            return &call[..at];
        }
    }
    panic!("a call is never closed")
}

fn calls(code: &str, name: &str) -> bool {
    code.match_indices(&format!("{name}(")).any(|(at, _)| {
        !code[..at].ends_with(|before: char| before.is_alphanumeric() || before == '_')
    })
}

fn quoted(call: &str) -> &str {
    call.strip_prefix('"')
        .and_then(|rest| rest.split('"').next())
        .expect("write each address in the call itself, so this test can read it")
}

/// Every method and address the code declares, as written, and every prefix
/// they may be nested below.
fn declared(code: &str) -> (Vec<(String, String)>, Vec<String>) {
    // Without spaces, so it does not matter how a long call is wrapped.
    let code: String = code.split_whitespace().collect();
    // These hold the page files and nothing else. A feature added this way
    // would not be seen below.
    for (call, allowed) in [(".route_service(", 4), (".nest_service(", 1)] {
        assert_eq!(code.matches(call).count(), allowed, "use .route for {call}");
    }
    assert!(!code.contains(".fallback"), "use .route, not a fallback");

    let mut routes = Vec::new();
    for call in code.split(".route(").skip(1) {
        let call = arguments(call);
        let path = quoted(call);
        let handlers = &call[path.len() + 2..];
        if handlers == ",any(api_not_found)" {
            continue;
        }
        assert!(
            !calls(handlers, "any") && !calls(handlers, "on"),
            "name the methods of {path}"
        );
        let before = routes.len();
        for method in METHODS {
            if calls(handlers, method) {
                routes.push((method.to_uppercase(), path.to_owned()));
            }
        }
        assert!(routes.len() > before, "no method was found for {path}");
    }
    let nested = code.split(".nest(").skip(1);
    (routes, nested.map(|call| quoted(call).to_owned()).collect())
}

fn is_nested(prefix: &str, nests: &[String]) -> bool {
    prefix.is_empty()
        || nests.iter().any(|nest| {
            prefix
                .strip_prefix(nest.as_str())
                .is_some_and(|rest| is_nested(rest, nests))
        })
}

/// Every method and full address below `prefix` that may exist. Some do not, because
/// it is not clear from the code which address is nested where.
pub fn below(prefix: &str, code: &str) -> Vec<(String, String)> {
    let (routes, nests) = declared(code);
    let mut prefixes = vec![prefix.to_owned()];
    prefixes.extend(nests.iter().map(|nest| format!("{prefix}{nest}")));
    let full = |(method, path): &(String, String)| {
        let method = method.clone();
        let at = prefixes.iter().map(|prefix| format!("{prefix}{path}"));
        at.map(|at| (method.clone(), at)).collect::<Vec<_>>()
    };
    routes.iter().flat_map(full).collect()
}

/// Every address the server can log.
pub struct Addresses {
    pub paths: Vec<String>,
    /// Prefixes that `paths` may be nested below.
    pub nests: Vec<String>,
}

impl Addresses {
    pub fn declared_in(code: &str) -> Self {
        let (routes, nests) = declared(code);
        let paths = routes.into_iter().map(|(_, path)| path).collect();
        Self { paths, nests }
    }

    pub fn hold(&self, address: &str) -> bool {
        let pages = ["(page or unknown)", "/", "/{*path}"];
        let admin = ["/admin", "/admin/", "/admin/{*path}"];
        let paths = self.paths.iter().map(String::as_str);
        pages.contains(&address)
            || admin.contains(&address)
            || paths.chain(["/{*rest}"]).any(|path| {
                let prefix = address.strip_suffix(path);
                prefix.is_some_and(|prefix| is_nested(prefix, &self.nests))
            })
    }
}

/// The methods and full addresses that answered with success, from the log.
fn answered(log: &str) -> HashSet<(String, String)> {
    let field = |line: &str, name: &str| {
        let rest = line.split(&format!(" {name}=")).nth(1)?;
        Some(rest.split(' ').next()?.trim_matches('"').to_owned())
    };
    log.lines()
        .filter(|line| line.contains("innkeeper_server::logging"))
        .filter(|line| field(line, "status").is_some_and(|status| status.starts_with('2')))
        .filter_map(|line| Some((field(line, "method")?, field(line, "route")?)))
        .collect()
}

/// Fails unless each declared route has answered with success at least once. A
/// refused call proves little, because the handler may never have run.
pub fn assert_all_answered(log: &str) {
    let missing = missing(&code(), log);
    assert!(
        missing.is_empty(),
        "make a successful call in tests/privacy.rs to {missing:?}"
    );
}

fn missing(code: &str, log: &str) -> Vec<(String, String)> {
    let (routes, nests) = declared(code);
    assert!(!routes.is_empty(), "no routes were found");
    let answered = answered(log);
    let mut missing: Vec<_> = routes
        .iter()
        .filter(|route| {
            // The same address can be declared in two places, as /health is.
            let wanted = routes.iter().filter(|other| other == route).count();
            let found = answered.iter().filter(|(method, full)| {
                *method == route.0
                    && full
                        .strip_suffix(route.1.as_str())
                        .is_some_and(|prefix| is_nested(prefix, &nests))
            });
            found.count() < wanted
        })
        .cloned()
        .collect();
    missing.dedup();
    missing
}

#[test]
fn routes_without_a_successful_call_are_noticed() {
    let pages = ".route_service(.route_service(.route_service(.route_service(.nest_service(";
    let code = format!(
        r#".nest("/api", x).nest("/auth", y)
        .route("/health", get(health))
        .route("/heal", get(heal))
        .route("/keys", get(keys).put(save).layer(limit(5)))
        .route("/{{*rest}}", any(api_not_found)) {pages}"#
    );
    let line = |method: &str, route: &str, status: u16| {
        format!(
            "INFO innkeeper_server::logging: request method=\"{method}\" route=\"{route}\" status={status} ms=0\n"
        )
    };
    let named = |found: Vec<(String, String)>| -> Vec<String> {
        found.into_iter().map(|(m, p)| format!("{m} {p}")).collect()
    };
    let mut log = line("GET", "/api/health", 200)
        + &line("GET", "/api/{*rest}", 404)
        + &line("GET", "/api/auth/keys", 200)
        + &line("PUT", "/api/auth/keys", 400);
    assert_eq!(named(missing(&code, &log)), ["GET /heal", "PUT /keys"]);
    log += &(line("PUT", "/api/auth/keys", 204) + &line("GET", "/other/heal", 200));
    assert_eq!(named(missing(&code, &log)), ["GET /heal"]);
    log += &line("GET", "/api/heal", 200);
    assert!(missing(&code, &log).is_empty());
}
