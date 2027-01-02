import { firstMap, offerMaps } from "../../engine/map";
import type { MapOffer } from "../../engine/types/MapOffer";
import type { MapPick } from "../../engine/types/MapPick";
import type { Data } from "../data";
import { OwnMaps, scenePick, stillThere } from "../library/own-map.svelte";
import type { OwnMap } from "../library/publish";

/** The map of a story that is shared: whether it goes along, and what of it. */
export class SharedMap {
  /** The user wants it to go along. */
  on = $state(false);
  opening = $state(false);
  /** Why it stays behind, though it was asked for. */
  problem = $state("");
  pick = $state.raw<MapPick>();
  private maps = $state.raw<OwnMaps>();
  private look = "";
  private closed = false;

  constructor(
    private readonly data: Data,
    private readonly story: string,
  ) {}

  readonly offer = $derived.by((): MapOffer | undefined => {
    const whole = this.maps?.whole;
    return whole && this.pick && offerMaps(whole, this.pick.map);
  });

  /** See `OwnMaps.secret`. */
  readonly secret: ReadonlySet<string> = $derived.by(() => this.maps?.secret ?? new Set<string>());

  /** Undefined while it stays behind. */
  readonly own = $derived.by((): OwnMap | undefined => {
    const { maps, offer, pick, on } = this;
    if (!on || !maps?.whole || !offer || !pick) return undefined;
    return { id: pick.map, name: "", summary: "", whole: maps.whole, look: this.look, pick: stillThere(pick, offer) };
  });

  async put(on: boolean): Promise<void> {
    this.on = on;
    this.problem = "";
    if (!on || this.maps || this.opening) return;
    this.opening = true;
    const maps = new OwnMaps(this.data, this.story);
    try {
      await maps.open();
      const first = firstMap(this.story);
      const start = maps.maps.some(({ id }) => id === first) ? first : maps.maps[0]?.id;
      const { whole, why } = maps;
      if (why || !whole || !start) {
        this.problem = why ?? "There is nothing on the map of this story yet, or it cannot be opened.";
      } else if (!this.closed) {
        const outer = maps.around(start);
        this.look = maps.lookOf(outer);
        this.maps = maps;
        this.pick = scenePick(offerMaps(whole, outer), outer, maps.secret, true);
      }
    } catch {
      this.problem = "The map could not be opened, so it stays with you.";
    } finally {
      this.opening = false;
      if (this.maps !== maps) {
        maps.close();
        this.on = false;
      }
    }
  }

  close(): void {
    this.closed = true;
    this.maps?.close();
  }
}
