import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { Data } from "../data";

/** What stands on the page for a new story. */
export interface Unfinished {
  name: string;
  /** Undefined while nobody has written there: then it says what the title says. */
  about: string | undefined;
  first: string;
  /** Which painted place was picked. */
  place: string | undefined;
  /** The place is only a picture, and no AI is told of it. */
  onlyPicture: boolean;
  level: LibraryLevel | null;
  cast: readonly string[];
  persona: string | undefined;
}

const kept = new WeakMap<Data, Map<string, Unfinished>>();

/** By who was in it from the start, or "". It is never stored anywhere, and gone once the
 * vault locks or the page is closed. */
export function unfinishedIn(data: Data): Map<string, Unfinished> {
  const known = kept.get(data);
  if (known) return known;
  const all = new Map<string, Unfinished>();
  if (data.problem === "closed") return all;
  kept.set(data, all);
  const stop = data.subscribe(() => {
    if (data.problem !== "closed") return;
    all.clear();
    kept.delete(data);
    stop();
  });
  return all;
}
