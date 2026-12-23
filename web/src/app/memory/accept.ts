import { inStory } from "../chat/change";
import type { Data } from "../data";
import { StoryMemory, WITHOUT_AI } from "./memory.svelte";

/** Opens what a story remembers for one change, for a page without an open story. Undefined
 * if the story has no versions of its own or does not open. */
export function withMemories<T>(
  data: Data,
  id: string,
  act: (memory: StoryMemory) => Promise<T>,
): Promise<T | undefined> {
  return inStory(data, id, async (story) => {
    const memory = new StoryMemory({ data, story, ...WITHOUT_AI });
    try {
      await memory.open();
      return await act(memory);
    } finally {
      memory.close();
    }
  });
}

/** `StoryMemory.acceptLore`, for the same pages. */
export const acceptLore = async (data: Data, id: string, change: string): Promise<boolean> =>
  (await withMemories(data, id, (memory) => memory.acceptLore(change))) === true;
