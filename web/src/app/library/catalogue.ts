import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { LibraryKind } from "../../protocol/LibraryKind";
import type { LibraryLevel } from "../../protocol/LibraryLevel";
import type { LibraryApi } from "./api";

/** What the reader wants to see. Everyone starts with neither level turned on. */
export interface Choices {
  nsfw: boolean;
  edge: boolean;
  /** Themes that also hide items with the same word as a tag. */
  hidden: string[];
}

export const START: Choices = { nsfw: false, edge: false, hidden: [] };

type Known = ReadonlyMap<string, CatalogueEntry>;

/** Every entry, the one that changed last at the end, and where to go on. */
export interface Catalogue {
  entries: Known;
  latest: number;
}

export const EMPTY: Catalogue = { entries: new Map(), latest: 0 };

/** Fetches what changed. The whole catalogue comes down, so that no search or
    choice ever has to go up. */
export async function follow(api: Pick<LibraryApi, "catalogue">, known: Catalogue): Promise<Catalogue> {
  const entries = new Map(known.entries);
  let since = known.latest;
  for (;;) {
    const page = await api.catalogue(since);
    // The server went back to an older backup, and what we know may be wrong.
    if (page.latest < known.latest) return follow(api, EMPTY);
    for (const id of page.gone) entries.delete(id);
    for (const entry of page.entries) {
      entries.delete(entry.id);
      entries.set(entry.id, entry);
    }
    if (page.next === null) return { entries, latest: page.latest };
    // Going on from the same place would never end.
    if (page.next <= since) throw new RangeError("The catalogue does not go on");
    since = page.next;
  }
}

/** Whether the reader's choices show an entry. Ask before anything about it
    reaches the page, its picture and its words in suggestions included. */
export function shows({ nsfw, edge, hidden }: Choices, { level, themes, tags }: CatalogueEntry): boolean {
  const levels: Record<LibraryLevel, boolean> = { sfw: true, nsfw, edge };
  // A level that this version does not know is not turned on either.
  return levels[level] === true && !hidden.some((one) => themes.includes(one) || tags.includes(one));
}

export interface Search {
  kind: LibraryKind;
  words: string;
  tag: string;
  order: "newest" | "name";
}

/** Searches what is shown already. Newest first, unless by name. */
export function search(shown: readonly CatalogueEntry[], { kind, words, tag, order }: Search): CatalogueEntry[] {
  const wanted = words.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = shown.filter((entry) => {
    if (entry.kind !== kind || (tag && !entry.tags.includes(tag))) return false;
    const { name, summary, tags, themes, creator } = entry;
    const all = [name, summary, creator.name, ...tags, ...themes].join("\n").toLocaleLowerCase();
    return wanted.every((word) => all.includes(word));
  });
  return order === "newest"
    ? found.reverse()
    : found.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Words by how often they are used. */
export function common(lists: Iterable<readonly string[]>): string[] {
  const counts = new Map<string, number>();
  for (const list of lists) for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([word]) => word);
}
