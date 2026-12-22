import { SvelteMap } from "svelte/reactivity";
import type { Data } from "../data";

/** Decrypted pictures for as long as a screen is open, each fetched once. */
export class Pictures {
  private readonly ready = new SvelteMap<string, string>();
  private readonly asked = new Set<string>();
  private closed = false;

  constructor(private readonly data: Data) {}

  /** The address of a picture, once it is there. */
  src(id: string | null | undefined): string | undefined {
    return id ? this.ready.get(id) : undefined;
  }

  /** The same, and fetches it if nobody has. For a row that is just being drawn. */
  show(id: string): string | undefined {
    if (!this.asked.has(id)) queueMicrotask(() => this.want([id]));
    return this.src(id);
  }

  /** Call from an effect with whatever is about to be shown. */
  want(ids: Iterable<string | null | undefined>): void {
    for (const id of ids) {
      if (this.closed || !id || this.asked.has(id)) continue;
      this.asked.add(id);
      this.data
        .loadPicture(id)
        .then((bytes) => {
          if (!this.closed) this.ready.set(id, URL.createObjectURL(new Blob([bytes])));
        })
        // Without its picture a character shows an initial. Try again next time.
        .catch(() => this.asked.delete(id));
    }
  }

  close(): void {
    this.closed = true;
    for (const src of this.ready.values()) URL.revokeObjectURL(src);
    this.ready.clear();
  }
}
