import { toBase64 } from "../../app/vault/bytes";
import { openShare } from "../../app/vault/share";
import type { LibraryItem } from "../../protocol/LibraryItem";
import * as api from "../api";
import { day } from "../words";
import { readingOf } from "./copy";
import { linesOf } from "./everything";
import { drawable, readPicture } from "./picture";
import type { Reading } from "./Reading.svelte";

const SECRET_BYTES = 32;

export async function itemReading(id: string): Promise<Reading> {
  const item: LibraryItem = await api.libraryItem(id);
  const { name, summary, tags, themes, creator, revision } = item.entry;
  const changes = item.revisions.map(({ day: when, note }) => ({ day: day(when), note }));
  return {
    title: name,
    revision,
    lines: [
      ...linesOf({ name, summary, creator: creator.name, themes, tags, changes }, "In the list"),
      ...linesOf(item.story, "What readers get"),
    ],
    pictures: item.pictures.map((one) => async () =>
      drawable(readPicture(await api.libraryPicture(one))),
    ),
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
