import type { Data } from "../data";
import type { MapOf, OffPageMap } from "../map/off-page.svelte";
import type { Draft, Drafts } from "./drafts.svelte";

/** A map that was drawn in the talk, for a scene or story whose page need not be open. */
export class MapCard {
  constructor(
    readonly map: OffPageMap,
    readonly name: string,
    /** The scene, if it was only drafted when the map was. */
    readonly scene?: Draft,
  ) {}

  /** The scene has to be kept first, by a press on its own card. */
  get waits(): boolean {
    return !!this.scene && !this.scene.exists;
  }

  async keep(): Promise<void> {
    if (this.waits) return;
    if (this.scene) await this.map.renew();
    await this.map.keep();
  }

  /** Undefined if it does not open. What draws maps is loaded with the first one. */
  static async open(data: Data, drafts: Drafts, { id, what, name }: { id: string; what: "scene" | "story"; name: string }): Promise<MapCard | undefined> {
    const { OffPageMap } = await import("../map/off-page.svelte");
    const scene = drafts.all.find((one) => one.id === id && one.isNew && !one.exists);
    const to: MapOf = what === "story" ? { story: id } : { scene: id, ...(scene ? { unsaved: () => drafts.unsaved(scene) } : {}) };
    const map = await OffPageMap.open(data, to);
    return map && new MapCard(map, name, scene);
  }
}
