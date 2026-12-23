import { openMap } from "../../engine/saved";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Data } from "../data";

/** The stored maps of a story as they are now, for those who only read them. */
export class StoredMaps {
  /** What does not open is left out, as on the map's own page. */
  all: readonly StoryMap[] = [];
  private isOpen = true;
  /** So that an older answer of the store never takes the place of a newer one. */
  private reading = 0;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly data: Pick<Data, "list" | "subscribe" | "problem">,
    private readonly story: string,
  ) {
    this.unsubscribe = data.subscribe((changes) => {
      if (data.problem === "closed") return this.close();
      const isOurs = changes.some((one) => one.collection === "map" && one.parent === story);
      // If the store does not answer, the maps stay as they were.
      if (isOurs) this.open().catch(() => {});
    });
  }

  async open(): Promise<void> {
    if (!this.isOpen) return;
    const reading = ++this.reading;
    const items = await this.data.list<StoryMap>("map", this.story);
    if (!this.isOpen || reading !== this.reading) return;
    this.all = items.flatMap((item) => {
      if (item.state !== "open") return [];
      try {
        return [openMap(JSON.stringify(item.content))];
      } catch {
        return [];
      }
    });
  }

  close(): void {
    this.isOpen = false;
    this.all = [];
    this.unsubscribe();
  }
}
