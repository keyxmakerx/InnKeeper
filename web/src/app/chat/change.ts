import type { Piece } from "../../protocol/Piece";
import type { Data } from "../data";
import { Story } from "./story.svelte";

/** Opens a story for one change to it, if it has versions of its own. */
export async function inStory<T>(data: Data, id: string | undefined, act: (story: Story) => Promise<T>): Promise<T | undefined> {
  if (id === undefined || (await data.list("own", id)).length === 0) return undefined;
  const story = new Story(data, id);
  try {
    await story.open();
    return story.state === "open" ? await act(story) : undefined;
  } finally {
    story.close();
  }
}

/** Writes down how old somebody is, for every story, and also for this one if it has a
 * version of them. Both count when they leave it. */
export async function saveAge(data: Data, storyId: string | undefined, id: string, age: number | null): Promise<void> {
  const change = (now: Piece): Piece => ({ ...now, age });
  const done = await inStory(data, storyId, async (story) => {
    if (!story.holding.some(({ piece }) => piece === id)) return false;
    await story.changePiece(id, change);
    return true;
  });
  if (done) return;
  const item = await data.get<Piece>(id);
  if (item?.state !== "open") return;
  const { collection, parent, content } = item;
  await data.save({ id, collection, parent, content: change(content) });
}
