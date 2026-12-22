import { MemoryPage } from "../memory/view";
import type { Playing } from "./playing.svelte";

/** How many memories from a message are still told once it is hidden or deleted:
 * those that the user pinned, locked or wrote. */
export function keptMemories({ memory, story }: Playing, message: string): number {
  const { branch } = story;
  const page = new MemoryPage({ memories: memory.shown(), branch, cast: [], personas: [] });
  return page.keptAfterHiding(message).length;
}

export const memoriesStay = (count: number): string =>
  count === 1
    ? "A memory that you pinned, locked or wrote stays"
    : `${count} memories that you pinned, locked or wrote stay`;
