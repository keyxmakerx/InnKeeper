import type { CatalogueEntry } from "../../protocol/CatalogueEntry";
import type { LibraryKind } from "../../protocol/LibraryKind";
import { isSeen } from "../../ui/library";
import type { Data } from "../data";
import { LibraryApi } from "../library/api";
import { type Catalogue, EMPTY, follow } from "../library/catalogue";
import { readNotes } from "../library/notes";
import { best } from "./search";

/**
 * What others have published, as far as the person's own choices show it. The
 * whole catalogue comes down and is searched here, so our server never learns
 * what anybody looks for. No item is fetched, because that would tell it.
 */
export class Published {
  private known: Catalogue = EMPTY;
  private stale = true;
  private closed = false;

  constructor(
    private readonly data: Data,
    private readonly api: Pick<LibraryApi, "catalogue"> = new LibraryApi(),
  ) {}

  /** Looks for what is new with the next search. Not with each one, or an AI
   * could signal to our server by how often it searches. */
  expire(): void {
    this.stale = true;
  }

  /** The best first. Throws a `LibraryError`. */
  async find(words: string, kind: LibraryKind | "any"): Promise<CatalogueEntry[]> {
    if (this.stale) {
      const next = await follow(this.api, this.known);
      this.stale = false;
      if (!this.closed) this.known = next;
    }
    // Read each time, so that what was just hidden stays hidden.
    const { choices } = await readNotes(this.data);
    if (this.closed) return [];
    const shown = [...this.known.entries.values()].filter(
      (one) => (kind === "any" || one.kind === kind) && isSeen(one, choices),
    );
    // The newest first among those that fit equally well.
    return best(shown.reverse(), words, ({ name, kind, tags, themes, summary, creator }) => [
      [8, name],
      [4, [kind, creator.name, ...tags, ...themes].join(" ")],
      [3, summary],
    ]);
  }

  close(): void {
    this.closed = true;
    this.known = EMPTY;
  }
}
