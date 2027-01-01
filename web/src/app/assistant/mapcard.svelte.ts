import type { Data } from "../data";
import type { MapOf, OffPageMap } from "../map/off-page.svelte";
import type { Draft, Drafts } from "./drafts.svelte";

export const OTHERS_PLAY = "Others play in this story. Ask for its map on the map itself.";

/** A map that was drawn in the talk, for a scene or story whose page need not be open. */
export class MapCard {
  /** It comes into view, because the person pressed “Look at it” elsewhere. */
  isWanted = $state(false);

  constructor(
    readonly map: OffPageMap,
    readonly name: string,
    /** The scene, if it was only drafted when the map was. */
    readonly scene?: Draft,
    /** Looks anew. Somebody can have joined since it was drawn. */
    private readonly isPlayedByOthers: () => Promise<boolean> = async () => false,
  ) {}

  /** The scene has to be kept first, by a press on its own card. */
  get waits(): boolean {
    return !!this.scene && !this.scene.exists;
  }

  /** Some of it would be kept. After a stranger's text the person ticks each line first. */
  get isTicked(): boolean {
    return !!this.map.draft?.lines.some(({ on }) => on);
  }

  async keep(): Promise<void> {
    if (this.waits || !this.isTicked) return;
    if (await this.isPlayedByOthers()) {
      this.map.problem = OTHERS_PLAY;
      return;
    }
    if (this.scene) await this.map.renew();
    await this.map.keep();
  }

  /** Undefined if it does not open. What draws maps is loaded with the first one. */
  static async open(data: Data, drafts: Drafts, { id, what, name }: { id: string; what: "scene" | "story"; name: string }, isPlayedByOthers?: () => Promise<boolean>): Promise<MapCard | undefined> {
    const { OffPageMap } = await import("../map/off-page.svelte");
    const scene = drafts.all.find((one) => one.id === id && one.isNew && !one.exists);
    const to: MapOf = what === "story" ? { story: id } : { scene: id, ...(scene ? { unsaved: () => drafts.unsaved(scene) } : {}) };
    const map = await OffPageMap.open(data, to);
    return map && new MapCard(map, name, scene, isPlayedByOthers);
  }
}
