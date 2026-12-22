import { fromBase64, toBase64 } from "../../app/vault/bytes";

// The same as in `crates/inn-picture`.
const MAX_SIDE = 4096;
const MAX_PIXELS = 16 * 1024 * 1024;

export class NoPicture extends Error {}

/**
 * An address for `<img>`, which the page's policy allows only as `data:`. The
 * type comes from the first bytes, and the size from the header, so that a small
 * file that unfolds into an enormous picture is never handed to the browser.
 */
export function pictureAddress(bytes: Uint8Array): string {
  const found = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
  const fits =
    found &&
    found.width > 0 &&
    found.height > 0 &&
    Math.max(found.width, found.height) <= MAX_SIDE &&
    found.width * found.height <= MAX_PIXELS;
  if (!fits) throw new NoPicture();
  return `data:image/${found.type};base64,${toBase64(bytes)}`;
}

export function pictureFromBase64(text: string): string {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(text);
  } catch {
    throw new NoPicture();
  }
  return pictureAddress(bytes);
}

type Found = { type: string; width: number; height: number } | undefined;

const letters = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function png(bytes: Uint8Array): Found {
  if (bytes.length < 24 || letters(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") return;
  if (letters(bytes, 12, 4) !== "IHDR") return;
  return { type: "png", width: view(bytes).getUint32(16), height: view(bytes).getUint32(20) };
}

function jpeg(bytes: Uint8Array): Found {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  const data = view(bytes);
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const kind = bytes[at + 1] ?? 0;
    // The frame's header. C4, C8 and CC are something else.
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
      return { type: "jpeg", width: data.getUint16(at + 7), height: data.getUint16(at + 5) };
    }
    // The pixels begin, and there was no size before them.
    if (kind === 0xda) return;
    at += 2 + data.getUint16(at + 2);
  }
  return;
}

function webp(bytes: Uint8Array): Found {
  if (bytes.length < 30 || letters(bytes, 0, 4) !== "RIFF" || letters(bytes, 8, 4) !== "WEBP") {
    return;
  }
  const data = view(bytes);
  const type = "webp";
  switch (letters(bytes, 12, 4)) {
    case "VP8 ":
      return {
        type,
        width: data.getUint16(26, true) & 0x3fff,
        height: data.getUint16(28, true) & 0x3fff,
      };
    case "VP8L": {
      const sizes = data.getUint32(21, true);
      return { type, width: (sizes & 0x3fff) + 1, height: ((sizes >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X": {
      // Transparency is the only mark that InnKeeper's own pictures have.
      // Another one announces movement, for example.
      if (((bytes[20] ?? 0) & ~0x10) !== 0) return;
      const side = (at: number) => 1 + data.getUint16(at, true) + ((bytes[at + 2] ?? 0) << 16);
      return { type, width: side(24), height: side(27) };
    }
    default:
      return;
  }
}
