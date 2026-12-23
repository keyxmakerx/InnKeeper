import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { SkippedRound } from "../../engine/types/SkippedRound";
import type { Choice } from "../ai/mine.svelte";

/** What the page needs from the memory of the open story. What it gives is
 * watched, so the page follows. */
export interface Keeping {
  shown(): readonly ShownMemory[];
  skipped(): readonly SkippedRound[];
  /** False if it could not be saved. */
  act(action: MemoryAction): Promise<boolean>;
  /** Reads what is not read yet, without waiting for more messages. */
  remember(): Promise<void>;
  /** What it would take to read a chat that was brought in from a file, where memory
   * begins after it. */
  oldPart(): { messages: number; requests: number; tokens: number } | undefined;
  readonly reading: boolean;
  /** An AI service that would have to be allowed first. Nothing was sent to it. */
  readonly asking: Choice | undefined;
  allow(): Promise<void>;
  /** Why nothing is read until somebody does something about it. */
  readonly waits: string | undefined;
  readonly problem: string | undefined;
}
