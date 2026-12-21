use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::Error;

/// Random bytes in a recovery code. Too many to guess, so no slow hash.
pub const RECOVERY_LEN: usize = 16;

/// Crockford's base 32: no I, L, O or U.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// 128 random bits and a 12-bit check, five bits to a character.
const CHARS: usize = 28;

fn check(secret: &[u8; RECOVERY_LEN]) -> u128 {
    let hash = Sha256::new_with_prefix(b"innkeeper/v1/recovery-check")
        .chain_update(secret)
        .finalize();
    u128::from(u16::from_be_bytes([hash[0], hash[1]]) >> 4)
}

/// Writes random bytes as a code to print or copy: seven groups of four.
pub fn recovery_code(secret: &[u8; RECOVERY_LEN]) -> Zeroizing<String> {
    let bits = u128::from_be_bytes(*secret);
    let mut code = Zeroizing::new(String::with_capacity(CHARS + CHARS / 4 - 1));
    for place in 0..CHARS {
        if place > 0 && place % 4 == 0 {
            code.push('-');
        }
        // The code is `bits` followed by the check, 140 bits in all.
        let shift = 5 * (CHARS - 1 - place);
        let digit = if shift >= 12 {
            bits >> (shift - 12)
        } else {
            (bits << (12 - shift)) | (check(secret) >> shift)
        };
        code.push(char::from(ALPHABET[(digit & 31) as usize]));
    }
    code
}

/// Reads a code back. Spaces, dashes, letter case and the usual mix-ups
/// (O for 0, I or L for 1) do not matter.
pub fn recovery_secret(code: &str) -> Result<Zeroizing<[u8; RECOVERY_LEN]>, Error> {
    let mut bits: u128 = 0;
    let mut found: u128 = 0;
    let mut count = 0;
    for letter in code.chars() {
        let letter = match letter.to_ascii_uppercase() {
            '-' | '\u{2010}'..='\u{2015}' => continue,
            space if space.is_whitespace() => continue,
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        };
        let digit = ALPHABET
            .iter()
            .position(|&known| char::from(known) == letter)
            .ok_or(Error::RecoveryCode)? as u128;
        // 25 characters of random bits, one with three random and two check
        // bits, then two characters of check.
        match count {
            0..=24 => bits = (bits << 5) | digit,
            25 => {
                bits = (bits << 3) | (digit >> 2);
                found = digit & 3;
            }
            26..CHARS => found = (found << 5) | digit,
            _ => return Err(Error::RecoveryCode),
        }
        count += 1;
    }
    let secret = Zeroizing::new(bits.to_be_bytes());
    if count != CHARS || found != check(&secret) {
        return Err(Error::RecoveryCode);
    }
    Ok(secret)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: [u8; RECOVERY_LEN] = [
        0xfe, 0xdc, 0xba, 0x98, 0x76, 0x54, 0x32, 0x10, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd,
        0xef,
    ];

    #[test]
    fn a_code_reads_back() {
        for secret in [SECRET, [0; RECOVERY_LEN], [255; RECOVERY_LEN]] {
            let code = recovery_code(&secret);
            assert_eq!(code.len(), 34);
            assert_eq!(*recovery_secret(&code).unwrap(), secret);
        }
    }

    #[test]
    fn handwriting_mix_ups_are_forgiven() {
        let code = recovery_code(&[0; RECOVERY_LEN]).to_lowercase();
        assert!(code.starts_with("0000-0000"));
        let messy = code.replace('0', "o").replace('1', "l").replace('-', " ");
        assert_eq!(*recovery_secret(&messy).unwrap(), [0; RECOVERY_LEN]);
    }

    #[test]
    fn typing_mistakes_are_caught() {
        let code = recovery_code(&SECRET);
        assert!(recovery_secret("").is_err());
        assert!(recovery_secret(&code[1..]).is_err());
        assert!(recovery_secret(&format!("{}0", *code)).is_err());
        assert!(recovery_secret(&code.replacen(&code[..1], "U", 1)).is_err());
        // Every single wrong character at every place.
        for (place, right) in code.char_indices().filter(|(_, c)| *c != '-') {
            for &wrong in ALPHABET.iter().filter(|&&c| char::from(c) != right) {
                let mut typed = code.to_string();
                typed.replace_range(place..=place, &char::from(wrong).to_string());
                let read = recovery_secret(&typed);
                assert_ne!(read.map(|s| *s), Ok(SECRET));
            }
        }
    }
}
