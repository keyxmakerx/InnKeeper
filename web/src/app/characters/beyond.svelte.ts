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

  constructor(data: Pick<Data, "get" | "getLying" | "subscribe">, pieces: () => readonly Piece[]) {
    this.here = $derived.by(() => new Set(pieces().map(({ id }) => id)));
    const asked = new Set<string>();
    /** What lies in the trash can may come back, so it is still a surprise. */
    const find = async (id: string) => (await data.get(id)) ?? data.getLying(id);
    const ask = (id: string) =>
      find(id).then(
        // Whoever was deleted for good is only a name by now.
        (item) => this.covered.set(id, !!item && (item.state !== "open" || (item.collection === "lore" && isSurprise(item.content as Piece)))),
        () => asked.delete(id),
      );
    $effect(() => {
      const others = pieces().flatMap(({ ties = [] }) => ties.flatMap(({ to }) => (to && !this.here.has(to) ? [to] : [])));
      untrack(() => {
        for (const id of others) {
          if (asked.has(id)) continue;
          asked.add(id);
          void ask(id);
        }
      });
    });
    // On a new device it can arrive after the page was opened, and elsewhere it can become a surprise.
    $effect(() =>
      data.subscribe((changes) => {
        for (const { id } of changes) if (asked.has(id)) void ask(id);
      }),
    );
  }

  covers(id: string): boolean {
    return !this.here.has(id) && this.covered.get(id) !== false;
  }
}
