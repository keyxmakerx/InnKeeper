//! Reads and writes the text chunks that carry a card inside a PNG.

use crate::ImportError;

const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

/// The chunks that draw the picture, still or animated. A colour profile
/// (`iCCP`) is not among them because it can hold free text.
const DRAWING: [&[u8]; 14] = [
    b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND", b"gAMA", b"cHRM", b"sRGB", b"sBIT", b"cICP",
    b"pHYs", b"acTL", b"fcTL", b"fdAT",
];

struct Chunk<'a> {
    kind: &'a [u8],
    data: &'a [u8],
    /// Length, kind, data and checksum, for copying unchanged.
    whole: &'a [u8],
}

/// Every chunk up to and including `IEND`. Bytes after that are ignored.
fn chunks(png: &[u8]) -> Result<Vec<Chunk<'_>>, ImportError> {
    let mut rest = png.strip_prefix(SIGNATURE).ok_or(ImportError::BadPng)?;
    let mut found = Vec::new();
    loop {
        let (length, _) = rest.split_first_chunk::<4>().ok_or(ImportError::BadPng)?;
        let end = usize::try_from(u32::from_be_bytes(*length))
            .ok()
            .and_then(|length| length.checked_add(12))
            .ok_or(ImportError::BadPng)?;
        let whole = rest.get(..end).ok_or(ImportError::BadPng)?;
        rest = &rest[end..];
        let kind = &whole[4..8];
        found.push(Chunk {
            kind,
            data: &whole[8..end - 4],
            whole,
        });
        if kind == b"IEND" {
            return Ok(found);
        }
    }
}

/// The text chunk with this keyword, ignoring case.
pub fn read_text<'a>(png: &'a [u8], keyword: &str) -> Result<Option<&'a [u8]>, ImportError> {
    Ok(chunks(png)?
        .iter()
        .filter(|chunk| chunk.kind == b"tEXt")
        .find_map(|chunk| {
            let split = chunk.data.iter().position(|byte| *byte == 0)?;
            let (name, text) = chunk.data.split_at(split);
            name.eq_ignore_ascii_case(keyword.as_bytes())
                .then_some(&text[1..])
        }))
}

/// Copies only what draws the picture, and adds the given text.
///
/// Everything else is dropped on purpose: image generators store the user's
/// prompt, cameras store where a photo was taken, and editors store a history.
pub fn write_text(png: &[u8], texts: &[(&str, &str)]) -> Result<Vec<u8>, ImportError> {
    let mut out = SIGNATURE.to_vec();
    for chunk in chunks(png)? {
        if !DRAWING.contains(&chunk.kind) {
            continue;
        }
        if chunk.kind == b"IEND" {
            for (keyword, text) in texts {
                push_text(&mut out, keyword, text)?;
            }
        }
        out.extend_from_slice(chunk.whole);
    }
    Ok(out)
}

fn push_text(out: &mut Vec<u8>, keyword: &str, text: &str) -> Result<(), ImportError> {
    let length = u32::try_from(keyword.len() + 1 + text.len()).map_err(|_| ImportError::BadPng)?;
    out.extend_from_slice(&length.to_be_bytes());
    let start = out.len();
    out.extend_from_slice(b"tEXt");
    out.extend_from_slice(keyword.as_bytes());
    out.push(0);
    out.extend_from_slice(text.as_bytes());
    let checksum = crc32(&out[start..]);
    out.extend_from_slice(&checksum.to_be_bytes());
    Ok(())
}

/// The checksum the PNG format uses.
fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(u32::MAX, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), |crc, _| {
            (crc >> 1) ^ (0xEDB8_8320 & (crc & 1).wrapping_neg())
        })
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A one-pixel picture, with chunks in the order given.
    pub(crate) fn tiny(extra: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
        let mut png = SIGNATURE.to_vec();
        let header: &[u8] = &[0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0];
        let pixels: &[u8] = &[0x78, 0x9c, 0x63, 0x60, 0, 0, 0, 2, 0, 1];
        let mut all: Vec<(&[u8; 4], &[u8])> = vec![(b"IHDR", header), (b"IDAT", pixels)];
        all.extend_from_slice(extra);
        all.push((b"IEND", b""));
        for (kind, data) in all {
            png.extend_from_slice(&(data.len() as u32).to_be_bytes());
            let start = png.len();
            png.extend_from_slice(kind);
            png.extend_from_slice(data);
            let checksum = crc32(&png[start..]);
            png.extend_from_slice(&checksum.to_be_bytes());
        }
        png
    }

    #[test]
    fn checksum_matches_the_standard_check_value() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn writing_keeps_only_what_draws_the_picture() {
        let png = tiny(&[
            (b"tEXt", b"parameters\0a private image prompt"),
            (b"eXIf", b"a place"),
            (b"tEXt", b"Chara\0old"),
            (b"caBX", b"an edit history"),
            (b"tIME", b"a time"),
            (b"iCCP", b"a profile name"),
            (b"prVt", b"something nobody has heard of"),
            (b"pHYs", b"\0\0\0\x01\0\0\0\x01\0"),
        ]);
        assert_eq!(read_text(&png, "chara").unwrap(), Some(&b"old"[..]));

        let out = write_text(&png, &[("chara", "new")]).unwrap();
        assert_eq!(read_text(&out, "chara").unwrap(), Some(&b"new"[..]));
        assert_eq!(read_text(&out, "parameters").unwrap(), None);
        let kept = tiny(&[
            (b"pHYs", b"\0\0\0\x01\0\0\0\x01\0"),
            (b"tEXt", b"chara\0new"),
        ]);
        assert_eq!(out, kept);
    }

    #[test]
    fn damaged_files_are_refused() {
        let png = tiny(&[(b"tEXt", b"chara\0text")]);
        for end in 0..png.len() {
            assert_eq!(read_text(&png[..end], "chara"), Err(ImportError::BadPng));
        }
        let mut huge = SIGNATURE.to_vec();
        huge.extend_from_slice(&[0xff; 12]);
        assert_eq!(read_text(&huge, "chara"), Err(ImportError::BadPng));
        // A text chunk without the separator is skipped, not a crash.
        assert_eq!(read_text(&tiny(&[(b"tEXt", b"chara")]), "chara"), Ok(None));
    }
}
