//! Six-digit codes from an authenticator app.

use inn_protocol::{ErrorCode, Private};
use totp_rs::{Builder, Secret, Totp};

use super::token;
use crate::error::ApiError;

pub type Bytes = [u8; 20];

pub fn new_secret() -> Result<Bytes, ApiError> {
    token::random()
}

/// The secret as text, and the address that a QR code holds. The label is
/// fixed, so the address names no one.
pub fn describe(secret: &[u8], label: &str) -> (Private<String>, Private<String>) {
    let text = Secret::new(secret.into()).to_base32();
    let address = format!("otpauth://totp/InnKeeper:{label}?secret={text}&issuer=InnKeeper");
    (text.into(), address.into())
}

/// Checks a code and returns its time step. The caller must refuse a step that
/// is not later than the last one used.
pub fn check(secret: &[u8], code: &str, now: i64) -> Result<Option<i64>, ApiError> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(None);
    }
    Ok(totp(secret)?
        .check(&code, now.max(0) as u64)
        .map(|step| step as i64))
}

/// The settings every authenticator app supports: SHA-1, 6 digits, 30 seconds,
/// and one step of leeway for clocks that are off.
fn totp(secret: &[u8]) -> Result<Totp, ApiError> {
    Builder::new()
        .with_secret(Secret::new(secret.into()))
        .with_digits(6)
        .with_step_duration(30)
        .with_skew(1)
        .build()
        .map_err(|_| ApiError(ErrorCode::Internal))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// From RFC 6238, appendix B, cut to six digits.
    #[test]
    fn codes_match_the_standard() {
        let secret = b"12345678901234567890";
        for (time, code) in [(59, "287082"), (1_111_111_109, "081804")] {
            assert_eq!(check(secret, code, time).unwrap(), Some(time / 30));
            assert_eq!(check(secret, code, time + 30).unwrap(), Some(time / 30));
            assert_eq!(check(secret, code, time + 90).unwrap(), None);
        }
        assert_eq!(check(secret, "287 082", 59).unwrap(), Some(1));
        for bad in ["", "28708", "2870820", "28708x"] {
            assert_eq!(check(secret, bad, 59).unwrap(), None);
        }
    }
}
