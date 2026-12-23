import { inStory } from "../chat/change";
import type { Data } from "../data";
import { StoryMemory, WITHOUT_AI } from "./memory.svelte";

/** `StoryMemory.acceptLore` for a page without an open story. No AI is asked. */
export async function acceptLore(data: Data, id: string, change: string): Promise<boolean> {
  const done = await inStory(data, id, async (story) => {
    const memory = new StoryMemory({ data, story, ...WITHOUT_AI });
    try {
      await memory.open();
      return await memory.acceptLore(change);
    } finally {
      memory.close();
    }
  });
  return done === true;
}
