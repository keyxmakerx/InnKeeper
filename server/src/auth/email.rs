//! Email addresses as sign-in names.

use inn_protocol::ErrorCode;

use crate::error::ApiError;

/// The one spelling under which an email is stored and looked up. Plain ASCII
/// only, so that two addresses cannot look alike.
fn normalize(email: &str) -> Option<String> {
    let email = email.trim().to_ascii_lowercase();
    let (name, domain) = email.rsplit_once('@')?;
    let fits = email.len() <= 254 && !name.is_empty() && !domain.is_empty();
    let plain = email.chars().all(|c| c.is_ascii_graphic());
    let safe = !name.contains(['@', '<', '>', ',', ';', '"', '\\', '(', ')']);
    let host = domain
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    (fits && plain && safe && host).then_some(email)
}

pub fn parse(text: &str) -> Result<String, ApiError> {
    normalize(text).ok_or(ApiError(ErrorCode::BadRequest))
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn one_address_has_one_spelling() {
        assert_eq!(
            normalize("  Wren@Inn.Example ").as_deref(),
            Some("wren@inn.example")
        );
        for bad in [
            "",
            "wren",
            "@inn.example",
            "wren@",
            "wren@inn@inn.example",
            "wren@inn.example\r\nBcc: x@inn.example",
            "wren <wren@inn.example>",
            "wrén@inn.example",
        ] {
            assert_eq!(normalize(bad), None, "{bad}");
        }
    }
}
