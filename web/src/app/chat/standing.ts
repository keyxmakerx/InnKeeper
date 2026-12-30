import { checkLore, loreThatStands } from "../../engine/own";
import type { NewFact } from "../../engine/types/NewFact";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Section } from "../../protocol/Section";

/** Something that a memory added to lore, whether it counts or not: a person's version can
 * have been made from it. */
export const isAdded = ({ by, did }: OwnPiece): boolean => by === "ai" && did === "updated";

/** What an encounter has changed, as `readWhatStays` writes it: the one section that a yes
 * adds to the piece. The rest of the version is only how the piece was when it was asked. */
export const addedBy = ({ id, by, did, now }: OwnPiece): Section | undefined =>
  by === "ai" && did === "updated" && "piece" in now ? now.piece.sections.find((one) => one.id === id) : undefined;

/** Whether it is about somebody or something that the story had nothing about. */
export const isNewEntry = ({ by, did, now, original }: OwnPiece): boolean =>
  by === "ai" && did === null && original === null && "piece" in now;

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
  return memories.flatMap(({ id: memory, versions, unreadable }) => {
    // Nobody can say who knows it, until its record can be read again.
    if (unreadable) return [];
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

/** Every version, without what a memory added to lore if that memory is not here or
 * somebody who is in the story does not know it. */
export function standingOwn(
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  own: OwnPiece[],
  memories: readonly ShownMemory[],
): OwnPiece[] {
  const [story, facts] = asked(roleplay, branch, memories);
  return loreThatStands(story, own, facts);
}

/** As if what was undone waited for a yes, because it can be brought back. */
export const asWaiting = (own: readonly OwnPiece[]): OwnPiece[] =>
  own.map((one) => (one.state === "undone" ? { ...one, state: "waits" } : one));

/** Whom a yes would tell the memory behind a change to lore, by change and also for what was
 * undone. Null if that memory is gone. */
export type Learners = ReadonlyMap<string, readonly string[] | null>;

export function learnersOf(
  roleplay: SavedRoleplay,
  branch: readonly SavedMessage[],
  own: readonly OwnPiece[],
  memories: readonly ShownMemory[],
): Learners {
  const [story, facts] = asked(roleplay, branch, memories);
  const checks = checkLore(story, asWaiting(own), facts);
  return new Map(checks.map(({ change, is_gone, unaware }) => [change, is_gone ? null : unaware]));
}

/** As much of the story as the engine needs for these questions. */
function asked(roleplay: SavedRoleplay, branch: readonly SavedMessage[], memories: readonly ShownMemory[]) {
  const byId = new Map(branch.map((message) => [message.id, message]));
  const facts = factsOf(heldBy(memories, (id) => byId.get(id)));
  const story = { roleplay, branch: [...branch], characters: [], books: [], short: [], turn_seed: 0 };
  return [story, facts] as const;
}
