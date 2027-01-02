import type { Scene } from "../../protocol/Scene";
import type { Data } from "../data";

/** What changes in a scene once somebody is out of it: its cast, its groups and its ways to begin. */
export function withoutPerson(scene: Scene, id: string): Pick<Scene, "cast" | "groups" | "openings"> {
  const cast = scene.cast.filter(({ piece }) => piece !== id);
  return {
    cast,
    groups: scene.groups.filter((group) => cast.some((one) => one.group === group.id)),
    openings: scene.openings.map((one) => ({
      ...one,
      speaker: one.speaker === id ? null : one.speaker,
      stage: one.stage.filter((piece) => piece !== id),
    })),
  };
}

/** Those of these that were deleted. A new device may not have all of them yet, so it asks
 * the server first. Without an answer nobody counts as deleted. */
export async function goneOf(data: Pick<Data, "get" | "sync">, ids: readonly string[]): Promise<string[]> {
  const missing = async () => {
    const found = await Promise.all(ids.map((id) => data.get(id)));
    return ids.filter((_, at) => !found[at]);
  };
  if (!(await missing()).length) return [];
  const asked = await data.sync().then(() => true, () => false);
  return asked ? missing() : [];
}

/**
 * Takes somebody or a lorebook that was deleted out of every scene. A scene has no copy
 * of its own, so it would keep an empty place. One that does not open stays as it is,
 * and its page offers the same once it does.
 */
export async function leaveScenes(data: Pick<Data, "list" | "saveAll">, id: string): Promise<void> {
  const scenes = await data.list<Scene>("scene");
  const drafts = scenes.flatMap((item) => {
    if (item.state !== "open") return [];
    const { content } = item;
    const isIn = content.cast.some(({ piece }) => piece === id);
    if (!isIn && !content.books.includes(id)) return [];
    const books = content.books.filter((one) => one !== id);
    return [{ id: item.id, collection: item.collection, parent: item.parent, content: { ...content, ...(isIn ? withoutPerson(content, id) : {}), books } }];
  });
  if (drafts.length) await data.saveAll(drafts);
}
