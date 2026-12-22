//! Files only this program should read.

use std::{fs, io, io::Write, path::Path};

/// Creates a folder if needed and closes it to other accounts on the machine.
pub fn private_dir(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Some mounted folders refuse this. That is worth saying, but not worth
        // refusing to start over.
        if fs::set_permissions(path, fs::Permissions::from_mode(0o700)).is_err() {
            warn_if_open_to_others(path);
        }
    }
    Ok(())
}

pub fn warn_if_open_to_others(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(path).is_ok_and(|found| found.permissions().mode() & 0o077 != 0) {
            tracing::warn!(path = %path.display(), "other accounts on this machine can read this");
        }
    }
}

/// Writes a file that does not exist yet. It appears complete or not at all.
pub fn write_new_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(folder_of(path))?;
    let unfinished = path.with_extension("new");
    // Left behind if an earlier start was cut short.
    match fs::remove_file(&unfinished) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }

    let mut file = private(&unfinished, true)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&unfinished, path)?;
    sync_folder_of(path)
}

/// The same for a file that may exist. Nothing may need the old one meanwhile.
pub fn replace_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => write_new_private(path, bytes),
    }
}

/// Left free on a disk, whatever is written.
const SPARE: u64 = 64 << 20;

/// Whether that many bytes fit and leave some room. Yes if the system does not say.
pub fn has_room(folder: &Path, bytes: u64) -> bool {
    free_space(folder).is_none_or(|free| free >= bytes.saturating_add(SPARE))
}

/// How many bytes this program may still write there. None if the system does
/// not say.
fn free_space(folder: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        let found = rustix::fs::statvfs(folder).ok()?;
        found.f_bavail.checked_mul(found.f_frsize)
    }
    #[cfg(not(unix))]
    {
        let _ = folder;
        None
    }
}

/// Opens a file for writing, and makes it so that no other account can read it.
/// `new`: refuse if it exists. Beside the database, this is the only place where
/// the server opens a file for writing: its secret, and backups.
#[allow(clippy::disallowed_methods)]
pub fn private(path: &Path, new: bool) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).create_new(new);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

/// Makes sure that a file's new name survives a power cut.
pub fn sync_folder_of(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(folder_of(path))?.sync_all()?;
    Ok(())
}

fn folder_of(path: &Path) -> &Path {
    match path.parent() {
        Some(folder) if !folder.as_os_str().is_empty() => folder,
        _ => Path::new("."),
    }
}

#[cfg(all(test, unix))]
#[allow(clippy::disallowed_methods)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    #[test]
    fn folders_are_closed_and_an_interrupted_write_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("data");
        private_dir(&folder).unwrap();
        let mode = fs::metadata(&folder).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);

        let path = folder.join("server.secret");
        fs::write(folder.join("server.new"), b"half").unwrap();
        write_new_private(&path, b"whole").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"whole");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    }
}
