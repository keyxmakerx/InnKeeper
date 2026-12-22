//! V3 lorebook entries can start with `@@name value` lines that change how the
//! entry behaves. A line with three or more `@` is a fallback for the one
//! above it.

/// Splits the leading decorator lines from the text that goes in the prompt.
pub fn split(content: &str) -> (Vec<&str>, &str) {
    let mut lines = Vec::new();
    let mut rest = content.trim_start();
    while rest.starts_with("@@") {
        let (line, after) = rest.split_once('\n').unwrap_or((rest, ""));
        lines.push(line.trim_end());
        rest = after.trim_start();
    }
    if lines.is_empty() {
        (lines, content)
    } else {
        (lines, rest)
    }
}

/// The decorators this app acts on. The rest are skipped, as the
/// specification asks.
const KNOWN: [&str; 12] = [
    "activate",
    "dont_activate",
    "activate_only_after",
    "activate_only_every",
    "additional_keys",
    "exclude_keys",
    "depth",
    "role",
    "position",
    "scan_depth",
    "is_greeting",
    "ignore_on_max_context",
];

/// Names and values, with each unknown decorator replaced by the first of its
/// fallbacks that is known.
pub fn parse<'a>(lines: &[&'a str]) -> Vec<(&'a str, &'a str)> {
    let mut found = Vec::new();
    let mut settled = false;
    for line in lines {
        let name = line.trim_start_matches('@');
        let fallback = line.len() - name.len() > 2;
        if fallback && settled {
            continue;
        }
        let (name, value) = name.split_once(' ').unwrap_or((name, ""));
        settled = KNOWN.contains(&name);
        if settled {
            found.push((name, value.trim()));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_decorators_from_text() {
        let (lines, text) =
            split("@@depth 5\r\n@@@instruct_depth 5\n\nThe inn is warm.\n@@not one");
        assert_eq!(lines, ["@@depth 5", "@@@instruct_depth 5"]);
        assert_eq!(text, "The inn is warm.\n@@not one");
        assert_eq!(split("  plain "), (vec![], "  plain "));
        assert_eq!(split("@@activate"), (vec!["@@activate"], ""));
    }
}
