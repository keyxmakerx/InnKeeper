import type { Data } from "../data";
import type { Going } from "./places.svelte";

/** What stood in the message box of a story when it was left. */
export interface Unsent {
  text: string;
  /** It was meant to be about the story, and not part of it. */
  aside: boolean;
  /** Who else reads that, if the user has picked. */
  picked?: string;
  /** Where the user was about to go with it. */
  going?: Going;
}

const kept = new WeakMap<Data, Map<string, Unsent>>();

/** By the id of the story. It is never stored anywhere, and gone once the vault
 * locks or the page is closed. */
export function unsentIn(data: Data): Map<string, Unsent> {
  const known = kept.get(data);
  if (known) return known;
  const unsent = new Map<string, Unsent>();
  if (data.problem === "closed") return unsent;
  kept.set(data, unsent);
  const stop = data.subscribe(() => {
    if (data.problem !== "closed") return;
    unsent.clear();
    kept.delete(data);
    stop();
  });
  return unsent;
}
