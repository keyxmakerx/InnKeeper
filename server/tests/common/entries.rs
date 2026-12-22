//! Checks that every log entry of ours has a shape that cannot carry content.
//!
//! An entry may be a fixed sentence, which is safe by itself, or one of the
//! shapes below. A new shape is added here once somebody has made sure that
//! nothing a user writes can become one of its values.

use std::{fs, net::SocketAddr, path::Path};

use uuid::Uuid;

use super::routes::{arguments, sources};

/// Each `<name>` stands for a value that [`is_value`] checks.
const SHAPES: [&str; 11] = [
    "request method=<method> route=<route> status=<number> ms=<number> id=<id>",
    "crashed file=<path> line=<number>",
    "database error kind=<kind>",
    "the write-ahead file was not emptied kind=<kind>",
    "an AI service failed service=<id> code=<failure>",
    "the key of an AI service does not open: enter it again service=<id>",
    "other accounts on this machine can read this path=<path>",
    // From before anybody can use the server: its settings and its files.
    "stopped error=<text>",
    "listening address=<address>",
    // The one secret that may be logged.
    "no admin yet. Open this link to set one up: <link>",
    "works once, for a day: <link>",
];

/// Without `Refused`: that a chat broke somebody's content rules is a fact about
/// its content.
const FAILURES: [&str; 6] = [
    "Unreachable",
    "TimedOut",
    "BadCredentials",
    "RateLimited",
    "ContextTooLong",
    "ServiceFailed",
];

const METHODS: [&str; 8] = [
    "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "other",
];

fn is_value(name: &str, value: &str) -> bool {
    let only = |more: &str| {
        let fine = |letter: char| letter.is_ascii_alphanumeric() || more.contains(letter);
        !value.is_empty() && value.chars().all(fine)
    };
    match name {
        "id" => value.len() == 36 && value.parse::<Uuid>().is_ok(),
        "number" => !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()),
        "method" => METHODS.contains(&value),
        "failure" => FAILURES.contains(&value),
        // As written in the code, where no address holds a digit.
        "route" => {
            value == "(page or unknown)"
                || (only("/-{}*") && !value.contains(|letter: char| letter.is_ascii_digit()))
        }
        "kind" => only(" ()") && value.len() <= 30,
        "path" => only("/._-"),
        "link" => value.split_once("/admin#setup=").is_some_and(|(_, code)| {
            code.len() == 43
                && !code.contains(|c: char| !c.is_ascii_alphanumeric() && !"-_".contains(c))
        }),
        "address" => value.parse::<SocketAddr>().is_ok(),
        "text" => true,
        _ => panic!("say what <{name}> may be"),
    }
}

fn fits(shape: &str, entry: &str) -> bool {
    let Some((before, rest)) = shape.split_once('<') else {
        return shape == entry;
    };
    let (name, after) = rest.split_once('>').unwrap();
    let Some(entry) = entry.strip_prefix(before) else {
        return false;
    };
    let end = match after.split('<').next().unwrap() {
        "" => Some(entry.len()),
        next => entry.find(next),
    };
    end.is_some_and(|end| {
        is_value(name, entry[..end].trim_matches('"')) && fits(after, &entry[end..])
    })
}

/// The fixed sentences that `code` logs. Panics at an entry that carries values
/// in a shape that is not listed.
fn sentences(code: &str) -> Vec<String> {
    let mut found = Vec::new();
    for level in ["error", "warn", "info", "debug", "trace", "event"] {
        for (at, name) in code.match_indices(&format!("{level}!(")) {
            assert!(
                code[..at].ends_with("tracing::"),
                "write tracing::{level}!, so that this test can find it"
            );
            let call = arguments(&code[at + name.len()..]).trim();
            let (rest, _) = call.rsplit_once('"').expect("an entry needs a message");
            let (fields, message) = rest.rsplit_once('"').unwrap();
            // As the compiler joins a sentence that goes on in the next line.
            let lines = message.split("\\\n").map(str::trim_start);
            let message: String = lines.collect();
            let mut names: Vec<&str> = fields.split(',').map(field).collect();
            names.pop();
            if names.is_empty() && !message.contains('{') {
                found.push(message);
                continue;
            }
            let known = SHAPES.iter().any(|shape| match message.strip_suffix("{}") {
                Some(message) => names.is_empty() && shape.strip_prefix(message) == Some("<link>"),
                None => shape
                    .strip_prefix(message.as_str())
                    .is_some_and(|rest| !message.contains('{') && names_in(rest) == names),
            });
            assert!(known, "{message:?} is logged with values: list its shape");
        }
    }
    found
}

/// The name of a field in a call, such as `service = %id`, `?code` or `method`.
fn field(written: &str) -> &str {
    let name = written.split('=').next().unwrap();
    name.trim().trim_start_matches(['%', '?'])
}

fn names_in(shape: &str) -> Vec<&str> {
    let fields = shape.split_whitespace();
    fields.map(|part| part.split('=').next().unwrap()).collect()
}

fn check(log: &str, sentences: &[String]) {
    for line in log.lines() {
        // Whoever can start a line of their own can write a whole entry.
        let begins = line.get(..11).is_some_and(|date| {
            date.ends_with('T') && date.starts_with(|first: char| first.is_ascii_digit())
        });
        assert!(begins, "a log entry goes on in a second line");
        let Some((_, ours)) = line.split_once(" innkeeper_server") else {
            continue;
        };
        let (_, entry) = ours.split_once(": ").unwrap();
        let known = sentences.iter().any(|sentence| sentence == entry)
            || SHAPES.iter().any(|shape| fits(shape, entry));
        assert!(known, "not a known log entry: {entry}");
    }
}

/// Fails if an entry of ours is neither a fixed sentence nor one of the shapes
/// above, in the log or in the code.
pub fn assert_all_known(log: &str) {
    let mut code = String::new();
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    assert!(fs::exists(&folder).unwrap());
    sources(&folder, &mut code);
    check(log, &sentences(&code));
}

#[test]
fn entries_of_another_shape_are_noticed() {
    let line =
        |entry: &str| format!("2026-01-01T00:00:00Z  INFO innkeeper_server::relay: {entry}\n");
    let id = Uuid::nil();
    let code = r#"tracing::warn!("a guest \
        came"); tracing::warn!(service = %self.id, ?code, "an AI service failed");"#;
    let known = sentences(code);
    assert_eq!(known, ["a guest came"]);
    let passes = |log: String| std::panic::catch_unwind(|| check(&log, &known)).is_ok();

    let request = "request method=\"GET\" route=\"/api/{*rest}\" status=404 ms=0";
    assert!(passes(
        line("a guest came") + &line(&format!("{request} id=\"{id}\""))
    ));
    assert!(passes(line(&format!(
        "an AI service failed service={id} code=TimedOut"
    ))));
    for entry in [
        "a guest came in".into(),
        "a guest".into(),
        format!("{request} id=\"zebra\""),
        format!("{request} id=\"{id}\" length=12"),
        format!("{request} text=\"ARBEZ\" id=\"{id}\""),
        format!("an AI service failed service={id} code=Refused"),
        format!("an AI service failed service={id} code=TimedOut [122, 101]"),
    ] {
        assert!(!passes(line(&entry)), "{entry}");
    }
    assert!(!passes(line("a guest came") + "zebra\n"));

    for code in [
        r#"tracing::info!("a guest came: {}", text);"#,
        r#"tracing::info!("a guest came: {text}");"#,
        r#"tracing::info!(text, "a guest came");"#,
        r#"tracing::warn!(service = %id, ?code, text, "an AI service failed");"#,
        r#"warn!("a guest came");"#,
    ] {
        assert!(
            std::panic::catch_unwind(|| sentences(code)).is_err(),
            "{code}"
        );
    }
}
