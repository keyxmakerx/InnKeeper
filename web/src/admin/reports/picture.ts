import { fromBase64, toBase64 } from "../../app/vault/bytes";

// The same as in `crates/inn-picture`.
const MAX_SIDE = 4096;
const MAX_PIXELS = 16 * 1024 * 1024;

export class NoPicture extends Error {}

export type Picture = {
  type: string;
  width: number;
  height: number;
  /** For `<img>`, which the page's policy allows only as `data:`. */
  address: string;
};

/**
 * The type comes from the first bytes, and the size from the header, so that a
 * small file that unfolds into an enormous picture is never handed to the
 * browser. A file that is not laid out as usual is refused, because the browser
 * might read another size in it than this does. So is a moving picture, because
 * flashing ones can harm somebody.
 */
export function readPicture(bytes: Uint8Array): Picture {
  const found = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
  const fits =
    found &&
    found.width > 0 &&
    found.height > 0 &&
    Math.max(found.width, found.height) <= MAX_SIDE &&
    found.width * found.height <= MAX_PIXELS;
  if (!fits) throw new NoPicture();
  return { ...found, address: `data:image/${found.type};base64,${toBase64(bytes)}` };
}

export function pictureFromBase64(text: string): Picture {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(text);
  } catch {
    throw new NoPicture();
  }
  return readPicture(bytes);
}

/** A second look: the browser must find the same size before anything is drawn. */
export async function drawable({ address, width, height }: Picture): Promise<string> {
  const image = new Image();
  await new Promise((done, failed) => {
    image.onload = done;
    image.onerror = () => failed(new NoPicture());
    image.src = address;
  });
  const { naturalWidth, naturalHeight } = image;
  // A photo can say that it lies on its side.
  const same = Math.max(naturalWidth, naturalHeight) === Math.max(width, height);
  if (!same || naturalWidth * naturalHeight !== width * height) throw new NoPicture();
  return address;
}

type Found = { type: string; width: number; height: number } | undefined;

const letters = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function png(bytes: Uint8Array): Found {
  if (bytes.length < 33 || letters(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") return;
  if (letters(bytes, 12, 4) !== "IHDR") return;
  const data = view(bytes);
  // Each part has a length, a name, its content and a checksum.
  for (let at = 8; at + 12 <= bytes.length; at += 12 + data.getUint32(at)) {
    const name = letters(bytes, at + 4, 4);
    if (name === "IEND") return { type: "png", width: data.getUint32(16), height: data.getUint32(20) };
    // The first two make it move, or a second header gives another size.
    if (name === "acTL" || name === "fdAT" || (name === "IHDR" && at > 8)) return;
  }
  return;
}

function jpeg(bytes: Uint8Array): Found {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  const data = view(bytes);
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const kind = bytes[at + 1] ?? 0;
    // The frame's header: plain, extended or progressive.
    if (kind >= 0xc0 && kind <= 0xc2) {
      return { type: "jpeg", width: data.getUint16(at + 7), height: data.getUint16(at + 5) };
    }
    // Tables, notes of programs and comments. Nothing else comes before the
    // frame, and `FF` is allowed as filling, which no usual file has.
    const usual = [0xc4, 0xdb, 0xdd, 0xfe].includes(kind) || (kind >= 0xe0 && kind <= 0xef);
    const length = data.getUint16(at + 2);
    if (!usual || length < 2) return;
    at += 2 + length;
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
