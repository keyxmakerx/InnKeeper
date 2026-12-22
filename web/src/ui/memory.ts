import type { IconName } from "./icons";

export const memoryKinds = {
  person: { group: "People", icon: "person" },
  relationship: { group: "Between them", icon: "thread" },
  place: { group: "Places", icon: "place" },
  item: { group: "Things", icon: "thing" },
  event: { group: "What happened", icon: "hourglass" },
  summary: { group: "The story so far", icon: "scroll" },
} as const satisfies Record<string, { group: string; icon: IconName }>;

export type MemoryKindName = keyof typeof memoryKinds;

/** One wording of a memory, by an AI or by the person. */
export type MemoryVersion = {
  id: string;
  text: string;
  mine?: boolean;
  undone?: boolean;
  /** It adds to the one before it instead of replacing it. */
  adds?: boolean;
};

export type MemoryView = {
  id: string;
  kind: MemoryKindName;
  text: string;
  /** Story time, such as "Day 3". */
  when?: string;
  /** Ids of those who know it. */
  knows: readonly string[];
  /** Ids of those the AI says know it, although they were not there. */
  claimed?: readonly string[];
  pinned?: boolean;
  locked?: boolean;
  /** The words that count now are the person's own. */
  mine?: boolean;
  /** A message behind it was changed since. */
  doubtful?: boolean;
  /** Words from the messages it came from. */
  sources?: readonly { message: string; words: string }[];
  /** Oldest first, undone ones included. */
  versions?: readonly MemoryVersion[];
  /** Changes that wait, because the memory is locked. */
  held?: readonly { id: string; text: string }[];
};

/** What the person did to a memory. */
export type MemoryChange =
  | { type: "edit"; text: string }
  | { type: "pin"; pinned: boolean }
  | { type: "lock"; locked: boolean }
  | { type: "tell"; who: string; knows: boolean }
  | { type: "undo"; version: string; undone: boolean }
  | { type: "held"; change: string; accept: boolean }
  | { type: "read-again" }
  | { type: "open"; message: string }
  /** With `hide`, also the messages it came from, so that it does not come up again. */
  | { type: "remove"; hide: boolean };

/** What stands under a memory while it is closed. */
export function memoryLine(memory: MemoryView): string {
  return [
    memory.when,
    memory.pinned && "always told",
    memory.mine && "in your words",
    memory.held?.length && "a change waits for you",
    memory.claimed?.length && "somebody may know it too",
    memory.doubtful && "may be out of date",
  ]
    .filter(Boolean)
    .join(", ")
    .replace(/^./, (first) => first.toUpperCase());
}

export type MemoryFilter = { who?: string | undefined; words?: string };

/** Those that one person knows and that have every word looked for. */
export function memoriesFor<Memory extends { text: string; knows: readonly string[] }>(memories: readonly Memory[], { who, words = "" }: MemoryFilter): Memory[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return memories.filter(({ text, knows }) => {
    const lower = text.toLowerCase();
    return (who === undefined || knows.includes(who)) && wanted.every((word) => lower.includes(word));
  });
}
