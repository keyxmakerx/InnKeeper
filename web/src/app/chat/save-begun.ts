import type { Scene } from "../../protocol/Scene";
import { toast } from "../../ui/toasts.svelte.ts";
import type { Data } from "../data";
import { mapsFromScene } from "../map/from-scene";
import { type beginFrom, copyPicture, draftsOf } from "./begin";

/** How long whoever begins a story waits for its pictures. */
const WAIT_MS = 4000;

/**
 * Saves a story that begins from a scene, with a copy of the scene's map, all of it or
 * nothing. Its pictures are worth a short wait, not a long one: those of the map come
 * after it too, and if something of the map stays behind the person is told.
 */
export async function saveBegun(
  data: Data,
  scene: Pick<Scene, "id" | "picture">,
  { roleplay, first }: ReturnType<typeof beginFrom>,
): Promise<void> {
  const map = await mapsFromScene(data, scene.id, roleplay);
  await data.saveAll([...draftsOf({ roleplay: map.roleplay, first }), ...map.drafts]);
  const wait = new AbortController();
  const brought = map.bring().then((problem) => problem && toast(problem));
  const picture = scene.picture ? copyPicture(data, scene.picture, map.roleplay, wait.signal) : undefined;
  const waited = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  await Promise.race([Promise.all([brought, picture]), waited]);
  // From here on the story's own page saves it.
  wait.abort();
}
