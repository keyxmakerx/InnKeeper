//! The file format of a backup: locked so that only the restore code opens it.
//!
//! The server keeps a public key, so it can lock a file and cannot open one that
//! it locked earlier. Every file has a key of its own. The content is cut into
//! pieces, each encrypted with its number and whether it is the last one, so a
//! file that was cut short, or whose pieces were moved, does not open.
//!
//! Whoever knows the public key can lock a file too. That a file opens says that
//! the code is right, and not that a server of ours made it.

use std::io::{self, Read, Write};

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit},
};
use hkdf::Hkdf;
use inn_vault::{RECOVERY_LEN, recovery_code, recovery_secret};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

/// What the file starts with. The last letter is the format's version.
const START: &[u8; 17] = b"InnKeeper backup1";
const KEY: usize = 32;
/// Says which code opens the file.
const FOR: usize = 8;
const HEADER: usize = START.len() + FOR + KEY;
const PIECE: usize = 64 * 1024;
const TAG: usize = 16;

pub type Public = [u8; KEY];

/// Makes a restore code, and the key that locks files for it.
pub fn new_code() -> io::Result<(String, Public)> {
    let mut random = [0; RECOVERY_LEN];
    getrandom::fill(&mut random).map_err(io::Error::other)?;
    let public = PublicKey::from(&pair(&random)).to_bytes();
    Ok((recovery_code(&random).to_string(), public))
}

/// The key that locks files for this code. None if it was mistyped.
pub fn public_of(code: &str) -> Option<Public> {
    let random = recovery_secret(code).ok()?;
    Some(PublicKey::from(&pair(&random)).to_bytes())
}

fn pair(random: &[u8; RECOVERY_LEN]) -> StaticSecret {
    StaticSecret::from(derive(random, &[b"innkeeper/v1/backup-code"]))
}

fn derive(from: &[u8], purpose: &[&[u8]]) -> [u8; KEY] {
    let mut key = [0; KEY];
    Hkdf::<Sha256>::new(None, from)
        .expand_multi_info(purpose, &mut key)
        .expect("32 bytes is a valid HKDF length");
    key
}

fn mark(public: &Public) -> [u8; FOR] {
    let hash = Sha256::digest(public);
    hash.first_chunk().copied().expect("a hash is longer")
}

fn file_key(shared: &[u8; KEY], header: &[u8; HEADER], public: &Public) -> Aes256Gcm {
    let purpose: [&[u8]; 3] = [b"innkeeper/v1/backup-file", header, public];
    Aes256Gcm::new(&derive(shared, &purpose).into())
}

/// Never the same twice for one key: every file has its own.
fn nonce(number: u64, last: bool) -> Nonce<aes_gcm::aead::consts::U12> {
    let mut nonce = [0; 12];
    nonce[..8].copy_from_slice(&number.to_be_bytes());
    nonce[11] = u8::from(last);
    nonce.into()
}

fn damaged() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "the file is damaged")
}

/// Fills `piece` as far as there is something to read.
fn read_piece(from: &mut impl Read, most: usize) -> io::Result<Vec<u8>> {
    let mut piece = Vec::with_capacity(most);
    from.take(most as u64).read_to_end(&mut piece)?;
    Ok(piece)
}

/// Locks everything in `from`. The returned key opens the file once more, to see
/// that it was written well, and is gone after that.
pub fn lock(from: &mut impl Read, to: &mut impl Write, public: &Public) -> io::Result<Check> {
    let mut random = [0; KEY];
    getrandom::fill(&mut random).map_err(io::Error::other)?;
    let own = StaticSecret::from(random);
    let mut header = [0; HEADER];
    header[..START.len()].copy_from_slice(START);
    header[START.len()..][..FOR].copy_from_slice(&mark(public));
    header[START.len() + FOR..].copy_from_slice(PublicKey::from(&own).as_bytes());
    let shared = own.diffie_hellman(&PublicKey::from(*public));
    let key = file_key(shared.as_bytes(), &header, public);

    to.write_all(&header)?;
    let mut number = 0;
    let mut piece = read_piece(from, PIECE)?;
    loop {
        let next = read_piece(from, PIECE)?;
        let last = next.is_empty();
        let locked = key
            .encrypt(&nonce(number, last), piece.as_slice())
            .map_err(|_| io::Error::other("the encryption failed"))?;
        to.write_all(&locked)?;
        if last {
            to.flush()?;
            return Ok(Check { header, key });
        }
        piece = next;
        number += 1;
    }
}

pub struct Check {
    header: [u8; HEADER],
    key: Aes256Gcm,
}

impl Check {
    /// Reads a file that was just locked from its start to its end.
    pub fn read_all(self, mut file: impl Read) -> io::Result<()> {
        let mut header = [0; HEADER];
        file.read_exact(&mut header)?;
        if header != self.header {
            return Err(damaged());
        }
        io::copy(&mut Opened::new(file, self.key), &mut io::sink())?;
        Ok(())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    /// The file is not a backup, or not all of it.
    Damaged,
    /// It was locked for another restore code.
    OtherCode,
}

/// Starts to open a file. An error while reading on means that it is damaged,
/// and then nothing that was read before may be used.
pub fn open<R: Read>(mut file: R, code: &str) -> Result<Opened<R>, Refused> {
    let mut header = [0; HEADER];
    file.read_exact(&mut header).map_err(|_| Refused::Damaged)?;
    if header[..START.len()] != START[..] {
        return Err(Refused::Damaged);
    }
    let random = recovery_secret(code).map_err(|_| Refused::OtherCode)?;
    let pair = pair(&random);
    let public = PublicKey::from(&pair).to_bytes();
    if header[START.len()..][..FOR] != mark(&public) {
        return Err(Refused::OtherCode);
    }
    let theirs: [u8; KEY] = header[START.len() + FOR..]
        .try_into()
        .map_err(|_| Refused::Damaged)?;
    let shared = pair.diffie_hellman(&PublicKey::from(theirs));
    if !shared.was_contributory() {
        return Err(Refused::Damaged);
    }
    let key = file_key(shared.as_bytes(), &header, &public);
    Ok(Opened::new(file, key))
}

/// The content of a locked file. It ends only after the last piece was there.
pub struct Opened<R> {
    file: R,
    key: Aes256Gcm,
    number: u64,
    /// Read ahead, to know which piece is the last.
    next: Option<Vec<u8>>,
    piece: io::Cursor<Vec<u8>>,
    done: bool,
}

impl<R: Read> Opened<R> {
    fn new(file: R, key: Aes256Gcm) -> Self {
        Self {
            file,
            key,
            number: 0,
            next: None,
            piece: io::Cursor::default(),
            done: false,
        }
    }

    fn open_next(&mut self) -> io::Result<()> {
        let locked = match self.next.take() {
            Some(locked) => locked,
            None => read_piece(&mut self.file, PIECE + TAG)?,
        };
        let next = read_piece(&mut self.file, PIECE + TAG)?;
        self.done = next.is_empty();
        let piece = self
            .key
            .decrypt(&nonce(self.number, self.done), locked.as_slice())
            .map_err(|_| damaged())?;
        self.next = Some(next);
        self.piece = io::Cursor::new(piece);
        self.number += 1;
        Ok(())
    }
}

impl<R: Read> Read for Opened<R> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        loop {
            let read = self.piece.read(to)?;
            if read > 0 || self.done || to.is_empty() {
                return Ok(read);
            }
            self.open_next()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content(length: usize) -> Vec<u8> {
        (0..length).map(|at| (at / 7) as u8).collect()
    }

    fn locked(content: &[u8], public: &Public) -> Vec<u8> {
        let mut file = Vec::new();
        let check = lock(&mut &content[..], &mut file, public).unwrap();
        check.read_all(&file[..]).unwrap();
        file
    }

    fn all(file: &[u8], code: &str) -> io::Result<Vec<u8>> {
        let mut found = Vec::new();
        let mut opened = open(file, code).map_err(|_| damaged())?;
        opened.read_to_end(&mut found).map(|_| found)
    }

    #[test]
    fn only_its_code_opens_a_file_of_any_length() {
        let (code, public) = new_code().unwrap();
        assert_eq!(public_of(&code.to_lowercase()), Some(public));
        for length in [0, 1, PIECE - 1, PIECE, PIECE + 1, 3 * PIECE] {
            let content = content(length);
            let file = locked(&content, &public);
            assert_eq!(all(&file, &code).unwrap(), content, "{length}");
            assert_ne!(locked(&content, &public), file, "a new key each time");
        }
        let file = locked(b"a quiet word", &public);
        assert!(!file.windows(5).any(|part| part == b"quiet"));
        let (other, _) = new_code().unwrap();
        for wrong in [&other, "", "0000"] {
            assert_eq!(open(&file[..], wrong).err(), Some(Refused::OtherCode));
        }
        let other = content(200);
        let no_backup = open(&other[..], &code);
        assert_eq!(no_backup.err(), Some(Refused::Damaged));
    }

    #[test]
    fn a_file_that_was_changed_does_not_open() {
        let (code, public) = new_code().unwrap();
        let file = locked(&content(3 * PIECE + 5), &public);
        let piece = PIECE + TAG;
        // Cut anywhere, also between two pieces.
        for length in [
            0,
            40,
            HEADER,
            HEADER + piece,
            HEADER + 3 * piece,
            file.len() - 1,
        ] {
            assert!(all(&file[..length], &code).is_err(), "{length}");
        }
        for at in [
            0,
            20,
            HEADER - 1,
            HEADER,
            HEADER + piece + 9,
            file.len() - 1,
        ] {
            let mut changed = file.clone();
            changed[at] ^= 1;
            assert!(all(&changed, &code).is_err(), "{at}");
        }
        let mut swapped = file.clone();
        swapped[HEADER..HEADER + 2 * piece].rotate_left(piece);
        assert!(all(&swapped, &code).is_err());
        let longer = [&file[..], b"more"].concat();
        assert!(all(&longer, &code).is_err());
    }
}
