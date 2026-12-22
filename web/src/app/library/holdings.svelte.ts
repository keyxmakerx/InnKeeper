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

  constructor(private readonly data: Data) {
    this.shelf = new Shelf(data);
  }

  async open(): Promise<void> {
    try {
      const [stories, kinds] = await Promise.all([
        storiesIn(this.data),
        this.data.list<Kind>("kind"),
        this.shelf.open(),
      ]);
      this.stories = stories;
      this.kinds = kinds.flatMap((one) => (one.state === "open" ? [one.content] : []));
      this.opening = false;
    } catch (error) {
      // The store closed, and the shell takes the page away.
      if (this.data.problem !== "closed") throw error;
    }
  }

  close(): void {
    this.shelf.close();
  }
}
