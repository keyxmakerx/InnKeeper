import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { SkippedRound } from "../../engine/types/SkippedRound";
import type { Choice } from "../ai/mine.svelte";

/** How many stored records cannot be read. The others may be read again one day. */
export interface Unreadable {
  damaged: number;
  others: number;
}

/** What the page needs from the memory of the open story. What it gives is
 * watched, so the page follows. */
export interface Keeping {
  shown(): readonly ShownMemory[];
  skipped(): readonly SkippedRound[];
  /** False if it could not be saved. */
  act(action: MemoryAction): Promise<boolean>;
  /** Reads what is not read yet, without waiting for more messages, and once more what
   * could not be read or may be out of date. */
  remember(): Promise<void>;
  /** Whether it asks by itself, after an event that came some time, what has changed. */
  readonly asksAfter: boolean;
  /** About how many tokens the second part of that takes. */
  lookCosts(): number;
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
  readonly unreadable: Unreadable;
  /** Deletes the damaged ones. False if that did not work for all. */
  dropDamaged(): Promise<boolean>;
}
