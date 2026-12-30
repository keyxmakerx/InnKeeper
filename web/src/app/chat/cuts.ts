import type { Data } from "../data";

/** What was cut from each reply, by the id of its message. */
const cuts = new Map<string, readonly string[]>();
const watched = new WeakSet<Data>();

/** It is never stored anywhere, and gone once the vault locks or the page is closed. */
export function cutsIn(data: Data): Map<string, readonly string[]> {
  if (data.problem === "closed") return new Map();
  if (!watched.has(data)) {
    watched.add(data);
    const stop = data.subscribe(() => {
      if (data.problem !== "closed") return;
      cuts.clear();
      stop();
    });
  }
  return cuts;
}
