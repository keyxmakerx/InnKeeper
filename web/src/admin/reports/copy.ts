import { fromBase64 } from "../../app/vault/bytes";
import { type Line, linesOf, textsOf } from "./everything";
import { drawable, NoPicture, pictureFromBase64 } from "./picture";
import type { Reading } from "./Reading.svelte";

const TITLE = "A private share";
const WHOLE = "What was sent";

/** Asks the same function as the page of whoever got the copy, so that the admin
    can open whatever that person saw. */
function mayBePicture(one: unknown): one is string {
  if (typeof one !== "string") return false;
  try {
    fromBase64(one);
    return true;
  } catch {
    return false;
  }
}

/** Whoever made the copy decided what is in it, so it may be anything. */
export function readingOf(content: Uint8Array): Reading {
  const text = new TextDecoder().decode(content);
  try {
    const { lines, pictures } = sorted(JSON.parse(text));
    return { title: TITLE, texts: textsOf(lines), lines, pictures };
  } catch {
    // Not what the app makes. An admin must be able to judge that too.
    return { title: TITLE, lines: linesOf(text, WHOLE), pictures: [] };
  }
}

function sorted(share: unknown): { lines: Line[]; pictures: Reading["pictures"] } {
  let pictures: unknown[] = [];
  const others: Record<string, unknown> = {};
  if (typeof share === "object" && share !== null && "pictures" in share) {
    const { pictures: some, ...rest } = share;
    // Pictures stand below the text, under the numbers that the text uses. What
    // cannot be one is text. Each by itself, as for the person who got the copy:
    // one odd entry must not keep the others from the admin.
    if (Array.isArray(some)) {
      pictures = some;
      share = rest;
      some.forEach((one, number) => {
        if (!mayBePicture(one)) others[`Number ${number}`] = one;
      });
    }
  }
  return {
    lines: linesOf(share, WHOLE).concat(linesOf(others, "Among the pictures, but not one")),
    pictures: pictures.map((one) => async () => {
      if (!mayBePicture(one)) throw new NoPicture();
      return drawable(pictureFromBase64(one));
    }),
  };
}
