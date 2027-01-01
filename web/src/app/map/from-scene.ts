import { firstMap } from "../../engine/map";
import { openMap, SavedError, saveMap } from "../../engine/saved";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import type { Data, Draft } from "../data";
import { twoAtATime } from "../library/copy";
import { mapWith, picturesOf, withThese } from "./pictured";
import { seedOf } from "./scene.svelte";

/** What a story gets of the maps of its scene. */
export interface FromScene {
  /** With the random number of the scene's map, so that everything lies where it lay. */
  roleplay: SavedRoleplay;
  /** To save together with the story, after it. */
  drafts: Draft[];
  /**
   * Once those are saved: copies the pictures on them, each to its own map. Never fails.
   * Says what the story begins without, for the person.
   */
  bring: () => Promise<string | undefined>;
}

const NOT_ALL = "The map of the scene could not be copied whole. The story has begun without the rest of it.";
const NO_PICTURES = "Some pictures on the map could not be copied, so it is drawn without them.";

/**
 * The maps of a scene for the story that begins from it: a copy, so that neither changes
 * with the other. Without a map everything stays as it is.
 */
export async function mapsFromScene(
  data: Pick<Data, "list" | "get" | "save" | "loadPicture" | "savePicture">,
  scene: string,
  roleplay: SavedRoleplay,
): Promise<FromScene> {
  const items = await data.list<StoryMap>("map", scene).catch(() => undefined);
  const theirs = (items ?? []).flatMap((item) => (item.state === "open" ? (opened(item.content) ?? []) : []));
  const isWhole = items !== undefined && theirs.length === items.length;
  // Nothing on a map names another one: they lie in each other's places.
  const copies = theirs.map((map) => {
    const id = map.id === firstMap(scene) ? firstMap(roleplay.id) : crypto.randomUUID();
    return { ...map, id };
  });
  const pictures = copies.flatMap((map) => picturesOf(map).map((picture) => ({ map, picture })));
  const none = new Map(pictures.map(({ picture }) => [picture, null]));

  const bring = async () => {
    const saved = new Map<StoryMap, Map<string, string>>();
    let missing = 0;
    await twoAtATime(pictures, async ({ map, picture }) => {
      try {
        const copy = await data.savePicture(map.id, await data.loadPicture(picture));
        saved.set(map, (saved.get(map) ?? new Map<string, string>()).set(picture, copy));
      } catch {
        missing += 1;
      }
    });
    for (const [map, copied] of saved) {
      try {
        // Somebody may have changed it already. Only the pictures are new.
        const now = await data.get<StoryMap>(map.id);
        const still = now?.state === "open" ? opened(now.content) : undefined;
        if (!still) throw new Error("the map is gone");
        await data.save(draftOf(withThese(still, mapWith(map, new Map([...none, ...copied]))), roleplay.id));
      } catch {
        missing += copied.size;
      }
    }
    if (!isWhole) return NOT_ALL;
    return missing ? NO_PICTURES : undefined;
  };
  return {
    roleplay: copies.length ? { ...roleplay, map: { ...roleplay.map, seed: seedOf(scene) } } : roleplay,
    drafts: copies.map((map) => draftOf(mapWith(map, none), roleplay.id)),
    bring,
  };
}

/** Undefined if it was damaged, or a newer InnKeeper wrote it. */
function opened(content: unknown): StoryMap | undefined {
  try {
    return openMap(JSON.stringify(content));
  } catch (error) {
    if (error instanceof SavedError) return undefined;
    throw error;
  }
}

const draftOf = (map: StoryMap, story: string): Draft => ({
  id: map.id,
  collection: "map",
  parent: story,
  content: JSON.parse(saveMap(map)) as unknown,
});
