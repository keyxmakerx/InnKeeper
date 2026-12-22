import { toast } from "../../ui/toasts.svelte.ts";
import type { MapPage } from "./page.svelte";

/** A phone may want plain shapes and a computer more, so this stays on the device and needs no account. */
const NAME = "innkeeper-map-detail";

function saved(): boolean {
  try {
    return localStorage.getItem(NAME) === "more";
  } catch {
    return false; // Storage is blocked.
  }
}
let isMore = $state(saved());
/** Chosen by hand after it was too slow: then it stays, however slow. */
let isWanted = false;
let wasSlow = false;

export const detail = {
  get more() {
    return isMore;
  },
  set more(more: boolean) {
    isMore = more;
    isWanted = more && wasSlow;
    try {
      if (more) localStorage.setItem(NAME, "more");
      else localStorage.removeItem(NAME);
    } catch {
      // Then it lasts until the page is closed.
    }
  },
};

/**
 * What `GroundMap` needs to draw a map the way it was asked for. `src` is the
 * address of the picture under it. Without one it is drawn, so that nobody ever
 * looks at an empty map.
 */
export const drawnAs = (page: MapPage, src?: string) => ({
  look:
    page.drawnAs === "raised"
      ? ("solid" as const)
      : page.drawnAs === "painted" && src
        ? ("picture" as const)
        : ("drawn" as const),
  ...(src ? { src } : {}),
  rich: detail.more,
  onflat: () => toast("This browser cannot show the map in 3D, so it is drawn flat."),
  onslow: () => {
    if (isWanted) return;
    detail.more = false;
    wasSlow = true;
    toast("The map was slow, so it shows less detail now. You can turn that on again in its settings.");
  },
});
