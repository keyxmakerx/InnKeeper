import type { Kind } from "../../protocol/Kind";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { Shelf } from "../characters/collection/shelf.svelte";
import type { Data } from "../data";
import { type Holdings, storiesIn } from "./publish";

/** Everything of the user's own that an item can be made from. */
export class Own {
  private readonly shelf: Shelf;
  private stories = $state.raw<readonly SavedRoleplay[]>([]);
  private kinds = $state.raw<readonly Kind[]>([]);
  opening = $state(true);

  readonly all: Holdings = $derived.by(() => ({
    characters: this.shelf.characters,
    scenes: this.shelf.scenes,
    stories: this.stories,
    kinds: this.kinds,
    books: this.shelf.books.flatMap(({ id }) => this.shelf.whole(id) ?? []),
  }));

  private readonly unsubscribe: () => void;

  /** The reading that runs, and whether something changed since it began. */
  private reading: Promise<void> | undefined;
  private stale = false;

  constructor(private readonly data: Data) {
    this.shelf = new Shelf(data);
    // The shelf looks after the rest itself.
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") return;
      if (changes.some(({ collection }) => collection === "chat" || collection === "kind")) {
        void this.read().catch(() => {});
      }
    });
  }

  /** One after the other, so that an older answer never replaces a newer one. */
  private read(): Promise<void> {
    this.stale = true;
    this.reading ??= (async () => {
      try {
        while (this.stale) {
          this.stale = false;
          const [stories, kinds] = await Promise.all([storiesIn(this.data), this.data.list<Kind>("kind")]);
          this.stories = stories;
          this.kinds = kinds.flatMap((one) => (one.state === "open" ? [one.content] : []));
        }
      } finally {
        this.reading = undefined;
      }
    })();
    return this.reading;
  }

  async open(): Promise<void> {
    try {
      await Promise.all([this.read(), this.shelf.open()]);
      this.opening = false;
    } catch (error) {
      // The store closed, and the shell takes the page away.
      if (this.data.problem !== "closed") throw error;
    }
  }

  close(): void {
    this.unsubscribe();
    this.shelf.close();
  }
}
