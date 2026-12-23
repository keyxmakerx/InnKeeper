import type { Knowers } from "../../engine/types/Knowers";
import type { MemoryAction } from "../../engine/types/MemoryAction";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { ShownVersion } from "../../engine/types/ShownVersion";
import type { SkippedRound } from "../../engine/types/SkippedRound";
import type { Wording } from "../../engine/types/Wording";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { Stamp } from "../../protocol/Stamp";
import { type MemoryChange, memoryKinds, type MemoryView } from "../../ui/memory";
import type { WrittenThen } from "../../ui/written";

/** What the engine remembers, and the messages on screen it came from. */
export interface Remembered {
  memories: readonly ShownMemory[];
  branch: readonly SavedMessage[];
  /** Ids of the characters who can be told something. */
  cast: readonly string[];
  /** Ids of everyone the user plays. They know things too, but nobody tells them. */
  personas: readonly string[];
}

/** One line of the page: a wording of a memory that is told. */
export interface Shown extends MemoryView {
  memory: string;
  /** The round it came from. Null if the user wrote it. */
  run: string | null;
  wording: Wording;
  /** Another wording of the same memory adds to it, with a line of its own. */
  shared: boolean;
}

/** More messages than this are counted instead of quoted. */
const MOST_QUOTED = 3;
const LONGEST_QUOTE = 160;
/** How the screen names the wording that the user wrote. */
const WRITTEN = "written";

const includes = (knowers: Knowers, who: string) =>
  knowers === "everyone" || knowers.only.includes(who);

/**
 * The wordings that count, oldest first: the newest, and any before it that it
 * only adds to. This is the engine's `Remembered::told`, with those that are
 * told to nobody for now beside them.
 */
function counted(versions: readonly ShownVersion[]): ShownVersion[] {
  const counted: ShownVersion[] = [];
  let replaced = false;
  for (const version of versions.toReversed()) {
    if (version.undone || (version.withheld && replaced)) continue;
    counted.unshift(version);
    if (version.adds) continue;
    if (!version.withheld) break;
    replaced = true;
  }
  return counted;
}

const lineOf = ({ time, place }: Stamp) => time || place;

function whenOf({ stamps }: ShownVersion): string | undefined {
  const lines = [...new Set(stamps.map(lineOf).filter(Boolean))];
  return lines.length > 1 ? `${lines[0]} to ${lines.at(-1)}` : lines[0];
}

function quote(text: string): string {
  const letters = [...text.trim()];
  if (letters.length <= LONGEST_QUOTE) return letters.join("");
  return `${letters.slice(0, LONGEST_QUOTE).join("").trimEnd()}…`;
}

/** Whether the user holds on to it, so that it outlives its messages. */
const isKept = ({ pinned, locked, versions }: ShownMemory) =>
  pinned || locked || versions.some(({ edited, run }) => edited || run === null);

/** The page, for everyone or as one character knows the story. */
export class MemoryPage {
  readonly #messages: ReadonlyMap<string, SavedMessage>;
  readonly #places: ReadonlyMap<string, number>;

  constructor(private readonly known: Remembered) {
    this.#messages = new Map(known.branch.map((message) => [message.id, message]));
    this.#places = new Map(known.branch.map(({ id }, at) => [id, at]));
  }

  /** Everything but summaries. `who` leaves out what they do not know. */
  facts(who?: string): Shown[] {
    return this.#lines(who).filter(({ kind }) => kind !== "summary");
  }

  /** The summaries that are told, oldest first. */
  story(who?: string): (Shown & { when: string })[] {
    const told = this.known.memories.filter(({ condensed, side, untold }) =>
      who === undefined ? !condensed && !side : !untold.includes(who),
    );
    const parts = this.#lines(who, told).filter(({ kind }) => kind === "summary");
    const placed = parts.map((part) => ({ part, places: this.#placesOf(part) }));
    return placed
      .sort((a, b) => (a.places[0] ?? -1) - (b.places[0] ?? -1))
      .map(({ part, places }) => ({ ...part, when: part.when ?? numbered(places) }));
  }

  /** What the user took back. It is told to nobody and can be brought back. */
  undone(): Shown[] {
    return this.known.memories.flatMap((memory) => {
      const last = memory.versions.at(-1);
      if (!last || memory.versions.some(({ undone }) => !undone)) return [];
      return [{ ...this.#line(memory, last, memory.versions), knows: [], claimed: [] }];
    });
  }

  /** The `many` that came from the newest messages, in the order they were in. What the
   * user pinned or wrote is always among them, and so is whatever `keep` names. */
  newest(lines: readonly Shown[], many: number, keep: (line: Shown) => boolean): readonly Shown[] {
    if (lines.length <= many) return lines;
    const last = new Map<string, number>();
    for (const { id, versions } of this.known.memories) {
      for (const { run, messages } of versions) {
        last.set(JSON.stringify([id, run]), this.#inOrder(messages).at(-1) ?? -1);
      }
    }
    const placed = lines.map((line, at) => {
      const place = last.get(JSON.stringify([line.memory, line.run])) ?? -1;
      return { line, at, place, always: line.pinned || line.run === null || keep(line) };
    });
    const others = placed.filter(({ always }) => !always);
    others.sort((a, b) => b.place - a.place || b.at - a.at);
    const chosen = new Set(others.slice(0, many).map(({ at }) => at));
    return placed.flatMap(({ line, at, always }) => (always || chosen.has(at) ? [line] : []));
  }

  /** What stays although a message behind it is hidden, because the user pinned,
   * locked or changed it. */
  outliving(): Shown[] {
    return this.#keptFrom((id) => this.#messages.get(id)?.hidden ?? false);
  }

  /** What would stay if this message were hidden. */
  keptAfterHiding(message: string): Shown[] {
    return this.#keptFrom((id) => id === message);
  }

  /** What the AI wrote down or changed after the message `seen`. */
  news(seen: string | null): { id: string; text: string; before?: string }[] {
    const from = seen === null ? undefined : this.#places.get(seen);
    if (from === undefined) return [];
    return this.known.memories.filter(({ unreadable }) => !unreadable).flatMap(({ id, versions }) =>
      counted(versions).flatMap((version) => {
        const { run, kind, edited, withheld, adds, wording, messages } = version;
        if (run === null || kind === "summary" || edited || withheld) return [];
        if (!this.#inOrder(messages).some((place) => place > from)) return [];
        const older = versions.slice(0, versions.indexOf(version));
        const before = adds ? undefined : older.findLast(({ undone }) => !undone)?.wording.text;
        const item = { id: JSON.stringify([id, run]), text: wording.text };
        return [before === undefined ? item : { ...item, before }];
      }),
    );
  }

  /** Everything that an AI wrote down on this branch, with the date, if that was noted. */
  written(): WrittenThen[] {
    return this.known.memories.flatMap(({ id, versions, unreadable }) =>
      versions.flatMap(({ run, written, kind, wording, adds, edited, undone, withheld }, at) => {
        if (run === null || written === null) return [];
        const older = versions.slice(0, at).findLast((one) => !one.undone);
        const { group, icon } = memoryKinds[kind];
        const name = kind === "summary" ? group : wording.title || group;
        const item = {
          id: JSON.stringify([id, run]),
          about: "memory" as const,
          icon,
          at: written,
          title: `Memory: ${name}`,
          text: wording.text,
          undone,
        };
        if (unreadable) {
          return [{ ...item, settled: "No character is told this now, because what you changed about it cannot be read." }];
        }
        if (edited) return [{ ...item, settled: "These are your words now." }];
        const change = older && !adds ? { ...item, before: older.wording.text } : item;
        // To take it back would change nothing.
        const settled = "Nobody is told this now, because a message behind it is hidden or deleted.";
        return [withheld && !undone ? { ...change, settled } : change];
      }),
    );
  }

  /** The newest message that something came from. */
  readTo(): string | null {
    const versions = this.known.memories.flatMap(({ versions }) => versions);
    const places = this.#inOrder(versions.flatMap(({ messages }) => messages));
    return this.known.branch[places.at(-1) ?? -1]?.id ?? null;
  }

  /** Where the messages of a round are, such as "Messages 61 to 90, Day 2". */
  where({ messages }: SkippedRound): string {
    const places = this.#inOrder(messages);
    const stamped = this.known.branch.slice(0, (places.at(-1) ?? -1) + 1);
    const stamp = stamped.findLast(({ stamp }) => stamp)?.stamp?.stamp;
    return [numbered(places), stamp && lineOf(stamp)].filter(Boolean).join(", ");
  }

  #inOrder(messages: readonly string[]): number[] {
    return messages.flatMap((id) => this.#places.get(id) ?? []).sort((a, b) => a - b);
  }

  #heard(message: string, who: string): boolean {
    const present = this.#messages.get(message)?.present;
    return typeof present === "object" && present.known.includes(who);
  }

  #placesOf({ memory, run }: Shown): number[] {
    const { versions } = this.known.memories.find(({ id }) => id === memory)!;
    return this.#inOrder(versions.find((one) => one.run === run)!.messages);
  }

  #keptFrom(isIt: (message: string) => boolean): Shown[] {
    return this.known.memories.filter(isKept).flatMap((memory) =>
      counted(memory.versions)
        .filter(({ messages, withheld }) => !withheld && messages.some(isIt))
        .map((version) => this.#line(memory, version, memory.versions)),
    );
  }

  #lines(who?: string, memories = this.known.memories): Shown[] {
    return memories.flatMap((memory) => {
      const versions = memory.versions.filter(
        ({ wording }) => who === undefined || includes(wording.known_by, who),
      );
      const told = counted(versions);
      return told.map((version) => {
        // The newest keeps the id of the memory, so that its line stays open
        // when the wording changes.
        if (version === told.at(-1)) {
          const line = this.#line(memory, version, versions);
          // A change that waits is not known to anyone yet.
          const held = who === undefined ? line.held : [];
          return { ...line, held, shared: told.length > 1 && !memory.unreadable };
        }
        const line = this.#line(memory, version, []);
        return { ...line, id: JSON.stringify([memory.id, version.run]), held: [], shared: !memory.unreadable };
      });
    });
  }

  #line(memory: ShownMemory, version: ShownVersion, versions: readonly ShownVersion[]): Shown {
    const { cast } = this.known;
    const { wording, run, claimed, doubtful, withheld } = version;
    // What was deleted has no words left to show.
    const messages = version.messages.flatMap((id) => {
      const message = this.#messages.get(id);
      return message?.text ? [message] : [];
    });
    const many = messages.length > MOST_QUOTED;
    const when = whenOf(version);
    return {
      id: memory.id,
      memory: memory.id,
      run,
      wording,
      shared: false,
      kind: version.kind,
      title: wording.title,
      text: wording.text,
      knows: cast.filter((id) => includes(wording.known_by, id)),
      claimed: claimed.filter((id) => cast.includes(id)),
      there: claimed.filter((id) => version.messages.every((one) => this.#heard(one, id))),
      pinned: memory.pinned,
      locked: memory.locked,
      mine: isMine(version),
      doubtful,
      withheld,
      unreadable: memory.unreadable,
      sources: many ? [] : messages.map(({ id, text }) => ({ message: id, words: quote(text) })),
      versions: versions.map((one) => ({
        id: one.run ?? WRITTEN,
        text: one.wording.text,
        mine: isMine(one),
        undone: one.undone,
        adds: one.adds,
      })),
      held: memory.held.map(({ run, wording }) => ({ id: run, text: wording.text })),
      ...(when === undefined ? {} : { when }),
      ...(many ? { from: messages.length } : {}),
    };
  }

  /** What the engine has to do. Opening and hiding messages is up to the page. */
  actionFor(line: Shown, change: MemoryChange): MemoryAction | undefined {
    const { memory, run, wording } = line;
    switch (change.type) {
      case "edit":
        return { type: "edit", memory, run, wording: { ...wording, title: change.title, text: change.text } };
      case "pin":
        return { type: "pin", memory, pinned: change.pinned };
      case "lock":
        return { type: "lock", memory, locked: change.locked };
      case "tell": {
        const { who, knows } = change;
        if (run !== null && line.claimed?.includes(who)) {
          return { type: "tell", memory, run, who, knows };
        }
        if (wording.known_by === "everyone") {
          // The engine does not know who that is.
          const { cast, personas } = this.known;
          const only = [...cast, ...personas].filter((id) => knows || id !== who);
          return { type: "edit", memory, run, wording: { ...wording, known_by: { only } } };
        }
        return { type: "set_knows", memory, run, who, knows };
      }
      case "undo": {
        const version = line.versions?.find(({ id }) => id === change.version);
        if (!version || version.id === WRITTEN) return undefined;
        if (version.mine && change.undone) return { type: "drop_edit", memory, run: version.id };
        return { type: "undo", memory, run: version.id, undone: change.undone };
      }
      case "held": {
        const type = change.accept ? "accept_held" : "dismiss_held";
        return { type, memory, run: change.change };
      }
      case "read-again":
        return run === null ? undefined : { type: "read_again", run };
      case "remove":
        // The other wordings of a memory can be known to other people.
        if (line.shared && run !== null) return { type: "undo", memory, run, undone: true };
        return { type: "delete", memory };
      case "open":
        return undefined;
    }
  }
}

const isMine = ({ edited, run }: ShownVersion) => edited || run === null;

/** Undoes one line of `MemoryPage.news` or `MemoryPage.written`, or brings it back. */
export function undoNews(id: string, undone = true): MemoryAction {
  const [memory, run] = JSON.parse(id) as [string, string];
  return { type: "undo", memory, run, undone };
}

function numbered(places: readonly number[]): string {
  if (places.length === 0) return "Written by you";
  const first = places[0]! + 1;
  const last = places.at(-1)! + 1;
  return first === last ? `Message ${first}` : `Messages ${first} to ${last}`;
}
