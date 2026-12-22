import { type Line, linesOf } from "./everything";
import { drawable, pictureFromBase64 } from "./picture";
import type { Reading } from "./Reading.svelte";

const TITLE = "A private share";
const WHOLE = "What was sent";
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Whoever made the copy decided what is in it, so it may be anything. */
export function readingOf(content: Uint8Array): Reading {
  const text = new TextDecoder().decode(content);
  try {
    return { title: TITLE, ...sorted(JSON.parse(text)) };
  } catch {
    // Not what the app makes. An admin must be able to judge that too.
    return { title: TITLE, lines: linesOf(text, WHOLE), pictures: [] };
  }
}

function sorted(share: unknown): { lines: Line[]; pictures: Reading["pictures"] } {
  let pictures: string[] = [];
  if (typeof share === "object" && share !== null && "pictures" in share) {
    const { pictures: some, ...rest } = share;
    // Pictures stand below the text. Anything else under that name is text.
    if (Array.isArray(some) && some.every((one) => typeof one === "string" && BASE64.test(one))) {
      pictures = some;
      share = rest;
    }
  }
  return {
    lines: linesOf(share, WHOLE),
    pictures: pictures.map((one) => async () => drawable(pictureFromBase64(one))),
  };
}
