//! Checks that a published picture holds a picture and nothing else.
//!
//! Photos can carry the place they were taken, and character cards carry their
//! whole text inside a PNG. Browsers redraw every picture before sending it.
//! This is the check for a browser that did not. It walks the parts of the file,
//! accepts only those that are needed to show it, and never decodes pixels.
//! It cannot find something hidden on purpose inside the pixel data.

const MAX_SIDE: u32 = 4096;
const MAX_PIXELS: u32 = 16 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Png,
    Jpeg,
    Webp,
}

impl Format {
    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
        }
    }

    pub fn from_mime(name: &str) -> Option<Self> {
        [Self::Png, Self::Jpeg, Self::Webp]
            .into_iter()
            .find(|format| format.mime() == name)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Checked {
    pub format: Format,
    pub width: u32,
    pub height: u32,
}

/// None for anything that is not one plain, still picture of acceptable size.
pub fn check(data: &[u8]) -> Option<Checked> {
    let (format, (width, height)) = if data.starts_with(b"\x89PNG") {
        (Format::Png, png(data)?)
    } else if data.starts_with(&[0xff, 0xd8]) {
        (Format::Jpeg, jpeg(data)?)
    } else {
        (Format::Webp, webp(data)?)
    };
    let sides = 1..=MAX_SIDE;
    let fits = sides.contains(&width) && sides.contains(&height) && width * height <= MAX_PIXELS;
    fits.then_some(Checked {
        format,
        width,
        height,
    })
}

/// Takes pieces off the front of a file. Every step fails at the end of it.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Option<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(count)?;
        self.0 = rest;
        Some(taken)
    }

    fn array<const N: usize>(&mut self) -> Option<[u8; N]> {
        self.take(N)?.try_into().ok()
    }
}

fn png(data: &[u8]) -> Option<(u32, u32)> {
    let mut file = Reader(data);
    if file.take(8)? != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let mut size = None;
    let mut palette = false;
    let mut pixels = false;
    let mut pixels_ended = false;
    loop {
        let length = u32::from_be_bytes(file.array()?) as usize;
        let kind: [u8; 4] = file.array()?;
        let body = file.take(length)?;
        file.take(4)?; // The checksum. A wrong one only spoils the picture.

        if (size.is_none()) != (&kind == b"IHDR") {
            return None;
        }
        pixels_ended |= pixels && &kind != b"IDAT";
        match &kind {
            b"IHDR" => {
                let head: [u8; 13] = body.try_into().ok()?;
                let depth_fits = match head[9] {
                    0 => matches!(head[8], 1 | 2 | 4 | 8 | 16),
                    3 => matches!(head[8], 1 | 2 | 4 | 8),
                    2 | 4 | 6 => matches!(head[8], 8 | 16),
                    _ => false,
                };
                if !depth_fits || head[10] != 0 || head[11] != 0 || head[12] > 1 {
                    return None;
                }
                size = Some((be32(&head[0..4])?, be32(&head[4..8])?));
            }
            b"PLTE" if !palette && !pixels && length <= 768 && length.is_multiple_of(3) => {
                palette = true;
            }
            // Transparency and colour hints, too small to hold a message.
            b"tRNS" if !pixels && length <= 256 => {}
            b"sRGB" if !pixels && length == 1 => {}
            b"gAMA" if !pixels && length == 4 => {}
            b"sBIT" if !pixels && length <= 4 => {}
            b"IDAT" if !pixels_ended => pixels = true,
            b"IEND" if pixels && length == 0 && file.0.is_empty() => return size,
            _ => return None,
        }
    }
}

fn be32(bytes: &[u8]) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.try_into().ok()?))
}

fn jpeg(data: &[u8]) -> Option<(u32, u32)> {
    let mut file = Reader(data);
    file.take(2)?;
    let mut size = None;
    let mut scanned = false;
    loop {
        let [mark, kind] = file.array()?;
        if mark != 0xff {
            return None;
        }
        if kind == 0xd9 {
            return (scanned && file.0.is_empty()).then_some(size?);
        }
        let length = u16::from_be_bytes(file.array()?) as usize;
        let body = file.take(length.checked_sub(2)?)?;
        match kind {
            // JFIF, without the small preview it may hold.
            0xe0 if body.len() == 14 && body.starts_with(b"JFIF\0") && body[12..] == [0, 0] => {}
            // How the colours are stored.
            0xee if body.len() == 12 && body.starts_with(b"Adobe") => {}
            // Baseline, extended and progressive.
            0xc0..=0xc2 if size.is_none() && body.len() >= 6 => {
                let parts = body[5];
                if body[0] != 8 || !matches!(parts, 1 | 3) || body.len() != 6 + 3 * parts as usize {
                    return None;
                }
                let side = |at: usize| u32::from(u16::from_be_bytes([body[at], body[at + 1]]));
                size = Some((side(3), side(1)));
            }
            0xc4 if tables_fit(body, |table| {
                Some(17 + table.get(1..17)?.iter().map(|&n| n as usize).sum::<usize>())
            }) => {}
            0xdb if tables_fit(body, |table| {
                Some(if table[0] >> 4 == 0 { 65 } else { 129 })
            }) => {}
            0xdd if body.len() == 2 => {}
            0xda if size.is_some()
                && body.first().is_some_and(|&parts| {
                    (1..=3).contains(&parts) && body.len() == 4 + 2 * parts as usize
                }) =>
            {
                scanned = true;
                skip_scan(&mut file)?;
            }
            _ => return None,
        }
    }
}

/// Whether a segment is filled exactly by its tables.
fn tables_fit(mut body: &[u8], length: impl Fn(&[u8]) -> Option<usize>) -> bool {
    if body.is_empty() {
        return false;
    }
    while !body.is_empty() {
        let Some(rest) = length(body).and_then(|length| body.get(length..)) else {
            return false;
        };
        body = rest;
    }
    true
}

/// Moves to the next marker after the compressed pixels.
fn skip_scan(file: &mut Reader) -> Option<()> {
    let mut at = 0;
    loop {
        at += file.0[at..].iter().position(|&byte| byte == 0xff)?;
        match file.0.get(at + 1)? {
            // An escaped 0xff, or a restart mark.
            0 | 0xd0..=0xd7 => at += 2,
            _ => {
                file.take(at)?;
                return Some(());
            }
        }
    }
}

fn webp(data: &[u8]) -> Option<(u32, u32)> {
    let mut file = Reader(data);
    let riff = file.take(4)? == b"RIFF";
    let length = u32::from_le_bytes(file.array()?) as usize;
    if !riff || length != data.len() - 8 || file.take(4)? != b"WEBP" {
        return None;
    }
    let (kind, body) = webp_part(&mut file)?;
    let size = match &kind {
        b"VP8X" => {
            let head: [u8; 10] = body.try_into().ok()?;
            // The other bits announce colour profiles, photo details or movement.
            if head[0] & !0x10 != 0 || head[1..4] != [0, 0, 0] {
                return None;
            }
            let side =
                |at: usize| 1 + u32::from_le_bytes([head[at], head[at + 1], head[at + 2], 0]);
            let canvas = (side(4), side(7));
            let (mut kind, mut body) = webp_part(&mut file)?;
            if &kind == b"ALPH" && head[0] == 0x10 {
                (kind, body) = webp_part(&mut file)?;
                if &kind != b"VP8 " {
                    return None;
                }
            }
            let size = webp_pixels(kind, body)?;
            if size != canvas {
                return None;
            }
            size
        }
        _ => webp_pixels(kind, body)?,
    };
    file.0.is_empty().then_some(size)
}

fn webp_part<'a>(file: &mut Reader<'a>) -> Option<([u8; 4], &'a [u8])> {
    let kind = file.array()?;
    let length = u32::from_le_bytes(file.array()?) as usize;
    let body = file.take(length)?;
    if !length.is_multiple_of(2) && file.take(1)? != [0] {
        return None;
    }
    Some((kind, body))
}

fn webp_pixels(kind: [u8; 4], body: &[u8]) -> Option<(u32, u32)> {
    match &kind {
        b"VP8 " => {
            let head: [u8; 10] = body.get(..10)?.try_into().ok()?;
            // A complete frame, and the fixed bytes that follow its tag.
            if head[0] & 1 != 0 || head[3..6] != [0x9d, 0x01, 0x2a] {
                return None;
            }
            // The upper two bits are a scaling hint.
            let side = |at: usize| u32::from(u16::from_le_bytes([head[at], head[at + 1]]) & 0x3fff);
            Some((side(6), side(8)))
        }
        b"VP8L" => {
            let head: [u8; 5] = body.get(..5)?.try_into().ok()?;
            let bits = u32::from_le_bytes([head[1], head[2], head[3], head[4]]);
            // The last three bits are the version.
            (head[0] == 0x2f && bits >> 29 == 0)
                .then_some((1 + (bits & 0x3fff), 1 + (bits >> 14 & 0x3fff)))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use base64::{Engine, prelude::BASE64_STANDARD};

    use super::*;

    // Three by two pixels, made with Pillow. The last two carry photo details.
    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";
    const JPEG: &str = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAKBueIx4ZKCMgoy0qqC+8P//8Nzc8P//////////////////////////////////////////////////////////2wBDAaq0tPDS8P//////////////////////////////////////////////////////////////////////////////wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBKKKKks//Z";
    const PROGRESSIVE: &str = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAKBueIx4ZKCMgoy0qqC+8P//8Nzc8P//////////////////////////////////////////////////////////2wBDAaq0tPDS8P//////////////////////////////////////////////////////////////////////////////wgARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAH/xAAUAQEAAAAAAAAAAAAAAAAAAAAB/9oADAMBAAIQAxAAAAGAf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEABj8Cf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAT8hf//aAAwDAQACAAMAAAAQ9//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Qf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Qf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAT8Qf//Z";
    const WEBP: &str =
        "UklGRjAAAABXRUJQVlA4ICQAAABwAQCdASoDAAIACQCsJaACdAFAAAD+rhdcLZZk/i7sRxigAAA=";
    const WEBP_LOSSLESS: &str = "UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAEAdQqCIXpYCBiOh/AAA=";
    const WEBP_ALPHA: &str = "UklGRlIAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAgICAgICAAFZQOCAkAAAAcAEAnQEqAwACAAkArCWgAnQBQAAA/q4XXC2WZP4u7EcYoAAA";
    const JPEG_EXIF: &str = "/9j/4AAQSkZJRgABAQAAAQABAAD/4QAoRXhpZgAATU0AKgAAAAgAAQEOAAIAAAAFAAAAGgAAAABoZXJlAAD/2wBDAKBueIx4ZKCMgoy0qqC+8P//8Nzc8P//////////////////////////////////////////////////////////2wBDAaq0tPDS8P//////////////////////////////////////////////////////////////////////////////wAARCAACAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBKKKKks//Z";
    const WEBP_EXIF: &str = "UklGRnQAAABXRUJQVlA4WAoAAAAIAAAAAgAAAQAAVlA4IC4AAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+6Di/+YJX5Bu1D/7B384D84D+igAARVhJRiAAAABNTQAqAAAACAABAQ4AAgAAAAUAAAAaAAAAAGhlcmUAAA==";

    const GOOD: [(&str, Format); 6] = [
        (PNG, Format::Png),
        (JPEG, Format::Jpeg),
        (PROGRESSIVE, Format::Jpeg),
        (WEBP, Format::Webp),
        (WEBP_LOSSLESS, Format::Webp),
        (WEBP_ALPHA, Format::Webp),
    ];

    fn bytes(picture: &str) -> Vec<u8> {
        BASE64_STANDARD.decode(picture).unwrap()
    }

    fn png_part(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let length = (body.len() as u32).to_be_bytes();
        [&length[..], kind, body, &[0; 4]].concat()
    }

    /// Puts `part` at a position in a copy of the file.
    fn insert(file: &[u8], at: usize, part: &[u8]) -> Vec<u8> {
        [&file[..at], part, &file[at..]].concat()
    }

    #[test]
    fn plain_pictures_are_accepted_with_their_size() {
        for (picture, format) in GOOD {
            let expected = Checked {
                format,
                width: 3,
                height: 2,
            };
            assert_eq!(check(&bytes(picture)), Some(expected), "{picture}");
        }
    }

    #[test]
    fn a_cut_or_extended_file_is_refused() {
        for (picture, _) in GOOD {
            let whole = bytes(picture);
            for length in 0..whole.len() {
                assert_eq!(check(&whole[..length]), None, "{picture} cut to {length}");
            }
            for extra in [&b"\0"[..], b"more", &whole] {
                assert_eq!(check(&[&whole[..], extra].concat()), None, "{picture}");
            }
        }
    }

    #[test]
    fn photo_details_are_refused() {
        assert_eq!(check(&bytes(JPEG_EXIF)), None);
        assert_eq!(check(&bytes(WEBP_EXIF)), None);
    }

    #[test]
    fn a_png_with_text_or_movement_is_refused() {
        let png = bytes(PNG);
        let after_head = 8 + 25;
        let before_end = png.len() - 12;
        // `chara` in a tEXt part is how character cards travel.
        for kind in [
            b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"iCCP", b"tIME", b"acTL", b"prVt",
        ] {
            for at in [after_head, before_end] {
                let bad = insert(&png, at, &png_part(kind, b"chara\0e30="));
                assert_eq!(check(&bad), None, "{kind:?} at {at}");
            }
        }
        let hint = insert(&png, after_head, &png_part(b"sRGB", &[0]));
        assert!(check(&hint).is_some(), "the parts are built correctly");
        let late = insert(&png, before_end, &png_part(b"sRGB", &[0]));
        assert_eq!(check(&late), None);
    }

    #[test]
    fn a_jpeg_with_a_comment_or_preview_is_refused() {
        let jpeg = bytes(JPEG);
        for kind in (0xe1..=0xef).chain([0xfe]) {
            let bad = insert(&jpeg, 2, &[0xff, kind, 0, 6, b'h', b'e', b'r', b'e']);
            assert_eq!(check(&bad), None, "{kind:x}");
        }
        let restart = insert(&jpeg, 2, &[0xff, 0xdd, 0, 4, 0, 0]);
        assert!(check(&restart).is_some(), "the parts are built correctly");
        let mut preview = jpeg.clone();
        (preview[5], preview[18], preview[19]) = (19, 1, 1);
        assert_eq!(check(&insert(&preview, 20, &[1, 2, 3])), None);
    }

    #[test]
    fn other_kinds_of_file_are_refused() {
        for other in [
            &b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"[..],
            b"GIF89a\x01\0\x01\0\0\0\0;",
            b"<!doctype html>",
            b"RIFF\x04\0\0\0WAVE",
        ] {
            assert_eq!(check(other), None);
        }
    }

    #[test]
    fn huge_and_empty_dimensions_are_refused() {
        for (width, height, accepted) in [
            (4096_u32, 4096_u32, true),
            (4097, 1, false),
            (1, 4097, false),
            (u32::MAX, u32::MAX, false),
            (0, 5, false),
        ] {
            let mut png = bytes(PNG);
            png[16..20].copy_from_slice(&width.to_be_bytes());
            png[20..24].copy_from_slice(&height.to_be_bytes());
            assert_eq!(check(&png).is_some(), accepted, "{width} by {height}");
        }
    }
}
