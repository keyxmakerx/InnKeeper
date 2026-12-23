//! The terms that everybody agrees to before they use a server.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The version of the text in `web/src/ui/Terms.svelte`. Raise it, here and in
/// [`Agreement`], when the text changes in a way that matters: everybody is then
/// asked once more. A test and the browser's types notice if the two differ.
pub const TERMS: u32 = 1;

/// Two boxes that somebody ticked. Without both, or for an older version of the
/// terms, the answer is `terms_needed`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Agreement {
    /// "I am 18 or older, and of age where I live."
    pub adult: bool,
    /// The version of the terms that they saw and agreed to.
    #[ts(type = "1")]
    pub terms: u32,
}

#[test]
fn the_browser_knows_the_same_version() {
    let shape = Agreement::inline(&ts_rs::Config::default());
    assert!(shape.contains(&format!("terms: {TERMS},")), "{shape}");
}
