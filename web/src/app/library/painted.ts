import type { PublicStory } from "../../protocol/PublicStory";
import { scenes } from "../../ui/scenes";

/** Painted scenes that come with the app, for a story without a picture. The ids
    are kept with what was published, so that an update finds the same one again. */
const IDS = ["painted:inn", "painted:hall", "painted:balcony", "painted:mountain"];
export const painted = scenes.flatMap(({ name, src }, at) => (IDS[at] ? [{ id: IDS[at], name, src }] : []));

/** Read like a private picture, from the app's own files. */
export const paintings = {
  async loadPicture(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const answer = await fetch(painted.find((one) => one.id === id)!.src);
    if (!answer.ok) throw new Error("not there");
    return new Uint8Array(await answer.arrayBuffer());
  },
};

/** The scene that goes out, if it has no picture of its own. */
export const barePlace = ({ body }: PublicStory) =>
  body !== "lorebook" && "scene" in body && body.scene.picture === null ? body.scene : undefined;
