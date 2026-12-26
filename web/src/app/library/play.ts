import type { LibraryItem } from "../../protocol/LibraryItem";
import { toast } from "../../ui/toasts.svelte.ts";
import { address } from "../shell/address";
import { screens } from "../shell/screens";
import { type Copy, copyItem, NotCopied } from "./copy";
import type { Library } from "./library.svelte";

/** A story can begin from it right here. */
export const isPlayable = (kind: string) => kind === "scene" && screens.begin !== undefined;

/** The page where a story begins from the reader's own copy. */
export const play = (record: string) => {
  location.hash = address.begin(record);
};

/** Copies it and begins, on to a page that cannot say how the copying went. */
export async function copyAndPlay(library: Library, item: LibraryItem): Promise<Copy> {
  const copy = await copyItem(library.api, library.data, item);
  const { missing, noted } = copy;
  if (missing) toast(`${missing === 1 ? "One picture" : `${missing} pictures`} could not be brought along.`);
  if (!noted) toast("Your browser could not note where it came from, so you will not be told about new versions.");
  play(copy.record);
  return copy;
}

export const whyNotCopied = (library: Library, error: unknown) =>
  error instanceof NotCopied
    ? "Something in it breaks the rules of this app, so nothing was copied."
    : library.say(error);
