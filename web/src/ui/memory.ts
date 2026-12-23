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
  /** A word or two, such as "Silver key". The AI is told it before the text. */
  title: string;
  text: string;
  /** Story time, such as "Day 3". */
  when?: string;
  /** Ids of those who know it. */
  knows: readonly string[];
  /** Ids of those who are asked about: mostly the AI says that they know it, although they were not there. */
  claimed?: readonly string[];
  /** Those of `claimed` who were there, but may have been taken off it. */
  there?: readonly string[];
  pinned?: boolean;
  locked?: boolean;
  /** The words that count now are the person's own. */
  mine?: boolean;
  /** A message behind it was changed since. */
  doubtful?: boolean;
  /** A message behind it is hidden or deleted now, so nobody is told it until it is read again. */
  withheld?: boolean;
  /** What the person changed about it cannot be read. So no character is told it, and it can only be deleted. */
  unreadable?: boolean;
  /** Words from the messages it came from. */
  sources?: readonly { message: string; words: string }[];
  /** How many messages it came from, when they are too many to show. `sources` is then empty. */
  from?: number;
  /** Oldest first, undone ones included. */
  versions?: readonly MemoryVersion[];
  /** Changes that wait, because the memory is locked. */
  held?: readonly { id: string; text: string }[];
};

/** What the person did to a memory. */
export type MemoryChange =
  | { type: "edit"; title: string; text: string }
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
  const state = [
    memory.when,
    memory.pinned && "always told",
    memory.mine && "in your words",
    memory.held?.length && "a change waits for you",
    memory.claimed?.length && "somebody may know it too",
    memory.withheld ? "told to nobody for now" : memory.unreadable ? "told to no character for now" : memory.doubtful && "may be out of date",
  ]
    .filter(Boolean)
    .join(", ")
    .replace(/^./, (first) => first.toUpperCase());
  return [memory.title, state].filter(Boolean).join(" · ");
}

export type MemoryFilter = { who?: string | undefined; words?: string };

/** Those that one person knows and that have every word looked for. */
export function memoriesFor<Memory extends { title?: string; text: string; knows: readonly string[] }>(memories: readonly Memory[], { who, words = "" }: MemoryFilter): Memory[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return memories.filter(({ title = "", text, knows }) => {
    const lower = `${title} ${text}`.toLowerCase();
    return (who === undefined || knows.includes(who)) && wanted.every((word) => lower.includes(word));
  });
}
