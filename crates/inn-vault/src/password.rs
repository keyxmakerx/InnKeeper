use argon2::{Algorithm, Argon2, Params, Version};
use zeroize::Zeroizing;

use crate::{Error, KEY_LEN, SALT_LEN};

/// The Argon2id settings in use. A version number stands for the settings, so a
/// server cannot ask for weaker ones.
pub const PASSWORD_KDF: u8 = 1;

/// HKDF label for the half of the password that signs in.
pub const AUTH_LABEL: &str = "innkeeper/v1/auth";

/// Slow hash of a password. Both the sign-in half and the unlock half come from
/// this by HKDF, so it must never leave the browser.
///
/// `password` must already be in Unicode form NFKC, so that the same password
/// typed on different keyboards gives the same bytes.
pub fn password_root(
    password: &str,
    salt: &[u8; SALT_LEN],
    kdf: u8,
) -> Result<Zeroizing<[u8; KEY_LEN]>, Error> {
    if kdf != PASSWORD_KDF {
        return Err(Error::Unsupported);
    }
    let params =
        Params::new(64 * 1024, 3, 1, Some(KEY_LEN)).expect("these fixed settings are valid");
    let mut root = Zeroizing::new([0; KEY_LEN]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, root.as_mut())
        .map_err(|_| Error::TooLarge)?;
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_settings_are_refused() {
        for kdf in [0, 2, 255] {
            assert_eq!(
                password_root("a made-up passphrase", &[7; SALT_LEN], kdf),
                Err(Error::Unsupported)
            );
        }
    }
}
