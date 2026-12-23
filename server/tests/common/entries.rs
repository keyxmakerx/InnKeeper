//! Checks that every log entry of ours has a shape that cannot carry content.
//!
//! An entry may be a fixed sentence, which is safe by itself, or one of the
//! shapes below. A new shape is added here once somebody has made sure that
//! nothing a user writes can become one of its values.

use std::{fs, net::SocketAddr, path::Path};

use uuid::Uuid;

use super::routes::{Addresses, arguments, sources};

/// Each `<name>` stands for a value that [`is_value`] checks.
const SHAPES: [&str; 14] = [
    "request method=<method> route=<route> status=<status> ms=<number> id=<id>",
    "crashed file=<file> line=<number>",
    "database error kind=<kind>",
    "the write-ahead file was not emptied kind=<rule>",
    "an AI service failed service=<id> code=<failure>",
    "the key of an AI service does not open: enter it again service=<id>",
    "an email was not sent trouble=<trouble>",
    "emailed resets switched allowed=<switch>",
    "a user was switched off=<switch>",
    "other accounts on this machine can read this path=<path>",
    // From before anybody can use the server: its settings and its files.
    "stopped error=<text>",
    "listening address=<address>",
    // The two secrets that may be logged.
    "this server is new. Open its address in a browser and enter this setup code: <setup code>",
    "works once, for a day: <link>",
];

/// Without `Refused`: that a chat broke somebody's content rules is a fact about
/// its content.
const FAILURES: [&str; 8] = [
    "Unreachable",
    "TimedOut",
    "BadCredentials",
    "OutOfCredit",
    "NotAllowed",
    "RateLimited",
    "ContextTooLong",
    "ServiceFailed",
];

/// What can go wrong with an email. Never the mail server's own words.
const TROUBLES: [&str; 3] = [
    "signing in to the mail server",
    "the mail server did not take it",
    "reaching the mail server",
];

const METHODS: [&str; 8] = [
    "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "other",
];

/// What sqlx calls the rule that a change to the database broke.
const BROKEN_RULES: [&str; 7] = [
    "None",
    "Some(UniqueViolation)",
    "Some(ForeignKeyViolation)",
    "Some(NotNullViolation)",
    "Some(CheckViolation)",
    "Some(ExclusionViolation)",
    "Some(Other)",
];

const LEVELS: [&str; 5] = ["error", "warn", "info", "debug", "trace"];

/// What our entries may look like, from the code.
struct Known {
    sentences: Vec<String>,
    addresses: Addresses,
}

impl Known {
    fn in_code(code: &str) -> Self {
        Self {
            sentences: sentences(code),
            addresses: Addresses::declared_in(code),
        }
    }

    fn is_value(&self, name: &str, value: &str) -> bool {
        let only = |text: &str, more: &str| {
            let fine = |letter: char| letter.is_ascii_alphanumeric() || more.contains(letter);
            !text.is_empty() && text.chars().all(fine)
        };
        let digits = |most: usize| value.len() <= most && value.parse::<u64>().is_ok();
        match name {
            "id" => value.len() == 36 && value.parse::<Uuid>().is_ok(),
            "number" => digits(10),
            "status" => digits(3),
            "method" => METHODS.contains(&value),
            "failure" => FAILURES.contains(&value),
            "route" => self.addresses.hold(value),
            "switch" => value == "true" || value == "false",
            "trouble" => TROUBLES.contains(&value),
            // SQLite's codes are numbers.
            "kind" => digits(5) || ["pool timed out", "io", "other"].contains(&value),
            "rule" => BROKEN_RULES.contains(&value),
            "file" => value.ends_with(".rs") && only(value, "/._-"),
            "path" => only(value, "/._-"),
            "address" => value.parse::<SocketAddr>().is_ok(),
            "link" => value.split_once("/admin#setup=").is_some_and(|(at, code)| {
                let host = at.strip_prefix("http").map(|at| at.trim_start_matches('s'));
                let host = host.and_then(|at| at.strip_prefix("://"));
                host.is_some_and(|host| only(host, ".-:[]")) && code.len() == 43 && only(code, "-_")
            }),
            "setup code" => value.len() == 23 && only(value, "-"),
            "text" => true,
            _ => panic!("say what <{name}> may be"),
        }
    }

    fn fits(&self, shape: &str, entry: &str) -> bool {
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
            let (value, rest) = entry.split_at(end);
            self.is_value(name, value.trim_matches('"')) && self.fits(after, rest)
        })
    }

    fn check(&self, log: &str) {
        for line in log.lines() {
            // Whoever can start a line of their own can write a whole entry.
            let begins = line.get(..11).is_some_and(|date| {
                date.ends_with('T') && date.starts_with(|first: char| first.is_ascii_digit())
            });
            assert!(begins, "a log entry goes on in a second line");
            let (before, ours) = line
                .split_once(" innkeeper")
                .expect("only the server itself writes to the log");
            // The values of a span would stand here too.
            let before: Vec<&str> = before.split_whitespace().skip(1).collect();
            let level = |one: &str| LEVELS.contains(&one.to_lowercase().as_str());
            assert!(
                before.len() == 1 && level(before[0]),
                "more than a time and a level stands before an entry"
            );
            let (_, entry) = ours.split_once(": ").unwrap();
            let known = self.sentences.iter().any(|sentence| sentence == entry)
                || SHAPES.iter().any(|shape| self.fits(shape, entry));
            assert!(known, "not a known log entry: {entry}");
        }
    }
}

/// The fixed sentences that `code` logs. Panics at an entry that carries values
/// in a shape that is not listed, and at anything else done with `tracing`: a
/// span, for one, puts its values before every entry inside it.
fn sentences(code: &str) -> Vec<String> {
    let lines = code.lines();
    let code: Vec<&str> = lines
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect();
    let code = code.join("\n");
    let mut found = Vec::new();
    for (at, name) in code.match_indices("tracing") {
        let rest = &code[at + name.len()..];
        if ["_subscriber::fmt()", "_subscriber::{\n", "::Level::INFO"]
            .iter()
            .any(|fine| rest.starts_with(fine))
        {
            continue;
        }
        let call = LEVELS.iter().find_map(|level| {
            let call = rest.strip_prefix("::")?.strip_prefix(level)?;
            call.strip_prefix("!(")
        });
        let call = call.expect("log with tracing::info!(..) or another level, and nothing else");
        found.extend(sentence(arguments(call).trim()));
    }
    found
}

/// The message of a call, if it carries no values.
fn sentence(call: &str) -> Option<String> {
    let (rest, after) = call.rsplit_once('"').expect("an entry needs a message");
    let (fields, message) = rest.rsplit_once('"').unwrap();
    // As the compiler joins a sentence that goes on in the next line.
    let lines = message.split("\\\n").map(str::trim_start);
    let message: String = lines.collect();
    let mut names: Vec<&str> = fields.split(',').map(field).collect();
    let last = names.pop();
    let alone = last == Some("") && after.trim_matches([',', ' ', '\n']).is_empty();
    if alone && names.is_empty() && !message.contains('{') {
        return Some(message);
    }
    let known = SHAPES.iter().any(|shape| match message.strip_suffix("{}") {
        Some(message) => {
            let secret = shape.strip_prefix(message);
            names.is_empty() && matches!(secret, Some("<link>" | "<setup code>"))
        }
        None => shape
            .strip_prefix(message.as_str())
            .is_some_and(|rest| alone && !message.contains('{') && names_in(rest) == names),
    });
    assert!(known, "{message:?} is logged with values: list its shape");
    None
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

/// Fails if an entry of ours is neither a fixed sentence nor one of the shapes
/// above, in the log or in the code.
pub fn assert_all_known(log: &str) {
    let mut code = String::new();
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    assert!(fs::exists(&folder).unwrap());
    sources(&folder, &mut code);
    Known::in_code(&code).check(log);
}

#[test]
fn entries_of_another_shape_are_noticed() {
    let line =
        |entry: &str| format!("2026-01-01T00:00:00Z  INFO innkeeper_server::relay: {entry}\n");
    let id = Uuid::nil();
    let code = r#"tracing::warn!("a guest \
        came"); tracing::warn!(service = %self.id, ?code, "an AI service failed");"#;
    let known = Known {
        sentences: sentences(code),
        addresses: Addresses {
            paths: vec!["/sign-in".into()],
            nests: vec!["/api".into()],
        },
    };
    assert_eq!(known.sentences, ["a guest came"]);
    let passes = |log: String| std::panic::catch_unwind(|| known.check(&log)).is_ok();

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
        request.replace("{*rest}", "I-love-Wren") + &format!(" id=\"{id}\""),
        request.replace("404", "4041") + &format!(" id=\"{id}\""),
        "database error kind=\"I love Wren\"".into(),
        "crashed file=\"I-love-Wren\" line=1".into(),
        format!(
            "works once, for a day: I love Wren/admin#setup={}",
            "a".repeat(43)
        ),
    ] {
        assert!(!passes(line(&entry)), "{entry}");
    }
    assert!(!passes(line("a guest came") + "zebra\n"));
    let span = line("a guest came").replace("INFO ", "INFO chat{text=\"zebra\"}: ");
    assert!(!passes(span));
    for entry in [
        format!("{request} id=\"{id}\"").replace("{*rest}", "sign-in"),
        "database error kind=\"2067\"".into(),
        "crashed file=\"server/src/db.rs\" line=12".into(),
        format!(
            "works once, for a day: https://inn.example/admin#setup={}",
            "a".repeat(43)
        ),
    ] {
        assert!(passes(line(&entry)), "{entry}");
    }

    for code in [
        r#"tracing::info!("a guest came: {}", text);"#,
        r#"tracing::info!("a guest came: {text}");"#,
        r#"tracing::info!(text, "a guest came");"#,
        r#"tracing::warn!(service = %id, ?code, text, "an AI service failed");"#,
        r#"tracing::info!(text = quote("a guest came"));"#,
        r#"tracing::info!{text, "a guest came"}"#,
        r#"tracing::info !(text, "a guest came");"#,
        r#"tracing::info_span!("chat", text);"#,
        r#"tracing::Span::current().record("text", text);"#,
        "#[tracing::instrument] fn chat(text: &str) {}",
        "use tracing::info as say;",
        "use tracing::{info, warn};",
    ] {
        assert!(
            std::panic::catch_unwind(|| sentences(code)).is_err(),
            "{code}"
        );
    }
}
