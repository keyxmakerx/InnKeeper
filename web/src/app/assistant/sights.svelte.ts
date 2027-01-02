import type { MapPlace } from "../../protocol/MapPlace";
import type { Data } from "../data";
import type { MapOf, OffPageMap } from "../map/off-page.svelte";
import type { Missing } from "./missing";
import { onMap, type OpenMap } from "./onmap.svelte";

/** The map of the open story or scene, by which the app finds places that nobody described.
 * No AI is asked for that. */
export class Sights {
  private of = $state<string>();
  /** Opened here, because the page of the map is not open. */
  private own = $state.raw<OffPageMap>();

  constructor(private readonly data: Data) {}

  /** Of this story or scene from now on, or of none. */
  async look(to: MapOf | undefined): Promise<void> {
    const of = to && ("story" in to ? to.story : to.scene);
    if (of !== this.of) this.letGo();
    this.of = of;
    if (!to || this.map) return;
    // What draws maps is loaded with the first one.
    const { OffPageMap } = await import("../map/off-page.svelte");
    // A story that does not open says so on its own page.
    const map = await OffPageMap.open(this.data, to).catch(() => undefined);
    if (of !== this.of || this.own) map?.close();
    else this.own = map;
  }

  get map(): OpenMap | undefined {
    const open = onMap.map;
    return open && open.of === this.of ? open : this.own;
  }

  /** Those that may be offered, as the line names them. */
  get lacking(): Missing[] {
    const all = this.map?.undescribed() ?? [];
    return all.map(({ place, name }) => ({ id: place, name, gaps: [{ part: "place", title: "" }], isBare: false }));
  }

  letGo(): void {
    this.own?.close();
    this.own = this.of = undefined;
  }
}

/** A place on a map is named like this, and never by the id of a record. */
export const isOnMap = (id: string): id is MapPlace => id.startsWith("loose:") || id.startsWith("piece:");
/** The id of its page, if it has one. */
export const pageOf = (place: MapPlace): string | undefined => (place.startsWith("piece:") ? place.slice("piece:".length) : undefined);
