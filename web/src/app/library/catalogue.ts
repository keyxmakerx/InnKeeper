import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { LibraryKind } from "../../protocol/LibraryKind";
import type { Seen } from "../../ui/library";
import type { LibraryApi } from "./api";

/** Everyone starts with neither level turned on. */
export const START: Seen = { nsfw: false, edge: false, hidden: [] };

type Known = ReadonlyMap<string, CatalogueEntry>;

/** Every entry, the one that changed last at the end, and where to go on. */
export interface Catalogue {
  entries: Known;
  latest: number;
}

export const EMPTY: Catalogue = { entries: new Map(), latest: 0 };

/** Fetches what changed. The whole catalogue comes down, so that no search or
    choice goes up. The server still sees which items and pictures are fetched. */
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

export interface Search {
  kind: LibraryKind | "all";
  words: string;
  /** One word that a creator gave it. Empty for any. */
  tag?: string;
  order: "newest" | "name";
}

/** Searches what is shown already. Newest first, unless by name. */
export function search(shown: readonly CatalogueEntry[], { kind, words, tag, order }: Search): CatalogueEntry[] {
  const wanted = words.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = shown.filter((entry) => {
    if (kind !== "all" && entry.kind !== kind) return false;
    if (tag && !entry.tags.includes(tag)) return false;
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
