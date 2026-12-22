use std::fmt;

use serde::{Deserialize, Serialize};

/// A value that must never reach a log.
///
/// It travels over the wire as its plain contents, but `Debug` prints
/// `[private]` and there is deliberately no `Display`. Reading it takes an
/// explicit call to [`Private::expose`], which is easy to find in review.
#[derive(Clone, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Private<T>(T);

impl<T> Private<T> {
    pub fn new(value: T) -> Self {
        Self(value)
    }

    pub fn expose(&self) -> &T {
        &self.0
    }

    pub fn into_inner(self) -> T {
        self.0
    }
}

impl<T> From<T> for Private<T> {
    fn from(value: T) -> Self {
        Self(value)
    }
}

impl<T> fmt::Debug for Private<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[private]")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_hides_the_value_and_json_keeps_it() {
        let secret = Private::new("a quiet word".to_string());
        assert_eq!(format!("{secret:?}"), "[private]");
        assert_eq!(serde_json::to_string(&secret).unwrap(), "\"a quiet word\"");
    }
}
