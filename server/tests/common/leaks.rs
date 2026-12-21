//! Looks for marked text in the ways code tends to write it down.

use base64::{Engine, prelude::BASE64_STANDARD_NO_PAD};

/// Fails if `mark` is in `found` as text, hex, a list of bytes, or base64.
/// Use a mark of letters, digits and dashes, which addresses never escape.
pub fn assert_absent(place: &str, found: &[u8], mark: &str) {
    for (form, spelling) in spellings(mark) {
        let leaked = found
            .windows(spelling.len())
            .any(|window| window == spelling.as_bytes());
        assert!(!leaked, "content reached {place} as {form}");
    }
}

fn spellings(mark: &str) -> Vec<(&'static str, String)> {
    let bytes = mark.as_bytes();
    let join = |each: fn(&u8) -> String, between: &str| {
        bytes.iter().map(each).collect::<Vec<_>>().join(between)
    };
    let mut all = vec![
        ("text", mark.to_owned()),
        ("hex", join(|b| format!("{b:02x}"), "")),
        ("upper-case hex", join(|b| format!("{b:02X}"), "")),
        ("a list of bytes", join(u8::to_string, ", ")),
        ("a compact list of bytes", join(u8::to_string, ",")),
    ];
    // Base64 looks different depending on where in the text the mark starts, and
    // its first and last characters mix with the neighbours.
    for before in 0..3 {
        let shifted = [&vec![0; before], bytes].concat();
        let encoded = BASE64_STANDARD_NO_PAD.encode(shifted);
        let own = encoded[(before * 8).div_ceil(6)..encoded.len() - 1].to_owned();
        all.push(("base64", own));
    }
    all
}

#[test]
fn every_spelling_is_noticed() {
    const MARK: &str = "zebra-marker-7731";
    let noticed = |text: String| {
        std::panic::catch_unwind(|| assert_absent("a test", text.as_bytes(), MARK)).is_err()
    };
    for before in ["", "a", "ab", "abc"] {
        let text = format!("{before}{MARK} and more");
        assert!(noticed(format!("{:?}", text.as_bytes())));
        assert!(noticed(BASE64_STANDARD_NO_PAD.encode(&text)));
        assert!(noticed(text));
    }
    assert!(!noticed("nothing here".into()));
}
