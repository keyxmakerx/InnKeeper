import { SvelteMap } from "svelte/reactivity";
import type { Share } from "../../protocol/Share";
import { pictureOf } from "./received";

/** The pictures of a share that is on screen, each drawn anew first. */
export class SharePictures {
  private readonly urls = new SvelteMap<number, string>();
  private closed = false;

  constructor(share: Share) {
    void this.draw(share);
  }

  readonly get = (number: number): string | undefined => this.urls.get(number);

  private async draw(share: Share): Promise<void> {
    for (let number = 0; number < share.pictures.length && !this.closed; number++) {
      // One that is not a picture is never shown.
      const bytes = await pictureOf(share, number).catch(() => undefined);
      if (bytes && !this.closed) {
        this.urls.set(number, URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])));
      }
    }
  }

  close(): void {
    this.closed = true;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
