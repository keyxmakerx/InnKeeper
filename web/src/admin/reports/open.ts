import { toBase64 } from "../../app/vault/bytes";
import { openShare } from "../../app/vault/share";
import type { LibraryItem } from "../../protocol/LibraryItem";
import * as api from "../api";
import { day } from "../words";
import { linesOf } from "./everything";
import { pictureAddress, pictureFromBase64 } from "./picture";
import type { Reading } from "./Reading.svelte";

const SECRET_BYTES = 32;

export async function itemReading(id: string): Promise<Reading> {
  const item: LibraryItem = await api.libraryItem(id);
  const { name, summary, tags, themes, creator } = item.entry;
  const changes = item.revisions.map(({ day: when, note }) => ({ day: day(when), note }));
  return {
    title: name,
    lines: [
      ...linesOf({ name, summary, creator: creator.name, themes, tags, changes }, "In the list"),
      ...linesOf(item.story, "What readers get"),
    ],
    pictures: item.pictures.map((one) => async () => pictureAddress(await api.libraryPicture(one))),
  };
}

/** Unlocks the copy in this browser. Throws `VaultError` if it is damaged. */
export async function shareReading(id: string): Promise<Reading> {
  const both = await api.readShare(id);
  const secret = toBase64(both.subarray(0, SECRET_BYTES))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return readingOf(await openShare(secret, both.subarray(SECRET_BYTES)));
}

/** Whoever made the copy decided what is in it, so it may be anything. */
export function readingOf(content: Uint8Array): Reading {
  const text = new TextDecoder().decode(content);
  let share: unknown;
  try {
    share = JSON.parse(text);
  } catch {
    share = text;
  }
  let pictures: string[] = [];
  if (typeof share === "object" && share !== null && "pictures" in share) {
    const { pictures: some, ...rest } = share;
    // Pictures stand below the text. Anything else under that name is text.
    if (Array.isArray(some) && some.every((one) => typeof one === "string")) {
      pictures = some;
      share = rest;
    }
  }
  return {
    title: "A private share",
    lines: linesOf(share, "What was sent"),
    pictures: pictures.map((one) => async () => pictureFromBase64(one)),
  };
}
