//! The server's own secret. It protects global API keys and strengthens stored
//! password checks. It has no part in protecting what users write: that is
//! locked with keys this server never has.

use std::{fmt, fs, io, path::Path, sync::Arc};

use hkdf::Hkdf;
use sha2::Sha256;

use crate::files;

const LENGTH: usize = 32;

#[derive(Clone)]
pub struct ServerSecret(Arc<[u8; LENGTH]>);

impl ServerSecret {
    /// Reads the secret, or makes one if the file does not exist yet. Losing the
    /// file means global API keys must be entered again and passwords must be
    /// reset, so it belongs in the backup, kept apart from the database.
    pub fn load_or_create(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(bytes) => {
                files::warn_if_open_to_others(path);
                Self::from_bytes(&bytes)
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Self::create(path),
            Err(error) => Err(error),
        }
    }

    pub fn from_bytes(bytes: &[u8]) -> io::Result<Self> {
        let bytes = bytes.try_into().map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "the server secret file is damaged: restore it from a backup",
            )
        })?;
        Ok(Self(Arc::new(bytes)))
    }

    fn create(path: &Path) -> io::Result<Self> {
        let mut bytes = [0; LENGTH];
        getrandom::fill(&mut bytes).map_err(io::Error::other)?;

        files::write_new_private(path, &bytes)?;
        Ok(Self(Arc::new(bytes)))
    }

    /// What a locked backup starts with: the secret itself, and when the backup
    /// was made. The only way out of here for the secret.
    pub(crate) fn with_date(&self, made_at: i64) -> Vec<u8> {
        [&self.0[..], &made_at.to_be_bytes()].concat()
    }

    /// A separate key for each purpose, so no two uses share one. Changing a
    /// purpose string changes its key.
    pub fn derive(&self, purpose: &str) -> [u8; 32] {
        let mut key = [0; 32];
        Hkdf::<Sha256>::new(None, self.0.as_slice())
            .expand(purpose.as_bytes(), &mut key)
            .expect("32 bytes is a valid HKDF length");
        key
    }
}

impl fmt::Debug for ServerSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[private]")
    }
}

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;

    #[test]
    fn the_secret_is_kept_and_purposes_get_different_keys() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("server.secret");
        let first = ServerSecret::load_or_create(&path).unwrap();
        let again = ServerSecret::load_or_create(&path).unwrap();
        assert_eq!(first.derive("a"), again.derive("a"));
        assert_ne!(first.derive("a"), first.derive("b"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn a_damaged_secret_is_reported_and_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("server.secret");
        fs::write(&path, b"short").unwrap();
        assert!(ServerSecret::load_or_create(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"short");
    }
}
