import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import { isSurprise } from "./ties";

/** Ties can lead to what is not on the page, such as lore of another story. Whether that is a
 * surprise only its own record says. Until it was read, and if it does not open, it is covered.
 * Make it while a component is being made. */
export class Beyond {
  private readonly covered = new SvelteMap<string, boolean>();
  private readonly here: ReadonlySet<string>;

  constructor(data: Pick<Data, "get">, pieces: () => readonly Piece[]) {
    this.here = $derived.by(() => new Set(pieces().map(({ id }) => id)));
    const asked = new Set<string>();
    $effect(() => {
      const others = pieces().flatMap(({ ties = [] }) => ties.flatMap(({ to }) => (to && !this.here.has(to) ? [to] : [])));
      untrack(() => {
        for (const id of others) {
          if (asked.has(id)) continue;
          asked.add(id);
          data.get(id).then(
            // Whoever was deleted is only a name by now.
            (item) => this.covered.set(id, !!item && (item.state !== "open" || (item.collection === "lore" && isSurprise(item.content as Piece)))),
            () => asked.delete(id),
          );
        }
      });
    });
  }

  covers(id: string): boolean {
    return !this.here.has(id) && this.covered.get(id) !== false;
  }
}
