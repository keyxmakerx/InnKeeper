import { checkLore } from "../../engine/own";
import type { NewFact } from "../../engine/types/NewFact";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** Something that a memory added to lore, and that counts. */
export const isAdded = ({ by, did, state }: OwnPiece): boolean =>
  by === "ai" && did === "updated" && state === "holds";

/** One wording of a memory, as the engine compares it with lore. */
export interface HeldFact extends NewFact {
  memory: string;
  /** Null if the person wrote it. */
  run: string | null;
}

/**
 * The memories that count, as they are now: every wording that was not taken back. With
 * `run`, only what that round wrote, unless something has come after it.
 */
export function heldBy(
  memories: readonly ShownMemory[],
  find: (id: string) => SavedMessage | undefined,
  run?: string,
): HeldFact[] {
  return memories.flatMap(({ id: memory, versions }) => {
    const standing = versions.filter(({ undone, withheld }) => !undone && !withheld);
    const now = standing.at(-1);
    const wanted = run === undefined ? standing : now?.run === run && !now.doubtful ? [now] : [];
    return wanted.flatMap(({ kind, run: from, wording: { text, known_by }, messages }): HeldFact[] => {
      if (kind === "summary") return [];
      const because = messages.flatMap((id) => {
        const message = find(id);
        return message ? [{ message: id, revision: message.revision }] : [];
      });
      // One with a message that is gone rests on nothing.
      if (run !== undefined && because.length !== messages.length) return [];
      return [{ text, known_by: known_by === "everyone" ? null : known_by.only, because, memory, run: from }];
    });
  });
}

/** For the engine, which takes no more than it needs. */
export const factsOf = (held: readonly HeldFact[]): NewFact[] =>
  held.map(({ text, known_by, because }) => ({ text, known_by, because }));

/** The changes to lore that nobody may read now: the memory behind them is not here, or
 * somebody who is in the story does not know it. */
export function doubtful(
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  added: OwnPiece[],
  memories: readonly ShownMemory[],
): ReadonlySet<string> {
  const byId = new Map(branch.map((message) => [message.id, message]));
  const facts = factsOf(heldBy(memories, (id) => byId.get(id)));
  const story = { roleplay, branch: [...branch], characters: [], books: [], short: [], turn_seed: 0 };
  const checks = checkLore(story, added, facts);
  const out = checks.filter(({ is_gone, unaware }) => is_gone || unaware.length > 0);
  return new Set(out.map(({ change }) => change));
}
