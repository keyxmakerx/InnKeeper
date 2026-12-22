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
/// Beside the database, nothing else in the server writes a file.
#[allow(clippy::disallowed_methods)]
pub fn write_new_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let folder = match path.parent() {
        Some(folder) if !folder.as_os_str().is_empty() => folder,
        _ => Path::new("."),
    };
    fs::create_dir_all(folder)?;
    let unfinished = path.with_extension("new");
    // Left behind if an earlier start was cut short.
    match fs::remove_file(&unfinished) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }

    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&unfinished)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&unfinished, path)?;
    #[cfg(unix)]
    fs::File::open(folder)?.sync_all()?;
    Ok(())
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
