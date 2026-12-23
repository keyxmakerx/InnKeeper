import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { ApiError, type Data } from "../data";
import { withLock } from "../data/lock";
import type { Agreed } from "./parts";
import type { Learned, Player, Seat } from "./shared";

/** A link that the host has made. An ask that came by any other is ignored. */
export interface OpenLink {
  /** As the server calls it. */
  id: string;
  /** Everything after `#join=`. */
  link: string;
  /** For the host alone, such as whom it is for. */
  label: string;
  last_day: number;
  state: "open" | "used" | "stopped";
}

/** Somebody else at the table, as the host's browser knows them. */
export interface Person {
  player: string;
  /** What they call themselves. */
  name: string;
  /** Their public keys. */
  member: Player;
  agreed: Agreed;
  /** Under the id that it has in the host's story. None until it has arrived. */
  persona: Piece | null;
  /** The picture on it, as it was brought and as it was saved among the host's own. */
  portrait: { hash: string; own: string } | null;
  /** The oldest key of the shared story that they have. If it is not known, they count
   * as having only the newest. */
  since?: string;
  /** They left or were taken out. Their persona stays in the story. */
  gone: boolean;
}

/** By the host's ids. `until` in `earlier` is the last message of the shared story that
 * left with these. */
export interface Known {
  /** Those of the cast whom somebody's persona has met, or whom the host has shown. */
  met: string[];
  /** Those whom the host does not show yet, such as somebody behind the curtain. It
   * wins over `met` and over the stage. */
  unseen: string[];
}

export interface HostBook extends Seat {
  role: "host";
  /** What the host calls themselves in this story. */
  called: string;
  /** The host's own story. */
  chat: string;
  /** When it was opened to others. Its keys are here a moment before the server has it. */
  begun: number;
  /** The last message that stays with the host, because it was there before. */
  from: string | null;
  /** What happened until then, as the others read it. */
  so_far: string;
  explicit: boolean;
  /** Waits until everybody has said yes. */
  wants_explicit: boolean;
  /** What the others were told about each AI service, for when it cannot be asked. */
  described: { service: ServiceRef; /** In the shared story. */ id: string; name: string; local: boolean }[];
  /** The characters wait until everybody who is here has written. */
  everyone_first: boolean;
  /** AI services that the host picked and that not everybody has agreed to. */
  wanted: ServiceRef[];
  /** The newest message when the story was opened. What was said out of character
   * until then stays, also if the rest is shared. */
  opened: string | null;
  /** Whom the others know by now. */
  known: Known;
  /** Whom they knew earlier, the oldest first. What has left stays as it left, and if
   * the host edits it, it is made with the same names again. */
  earlier: (Known & { until: string })[];
  /** Messages since then that stay with the host for good. */
  stays: string[];
  /** Messages that would stay and that the host shares all the same: an answer of the
   * AI's to the host, or a scene without any persona. */
  by_hand: string[];
  /** The newest message of the shared story that the host's story has taken in. */
  taken: string | null;
  links: OpenLink[];
  people: Person[];
}

export interface PlayerBook extends Seat {
  role: "player";
  /** Of the story, as the invite said. */
  name: string;
  /** What the host calls themselves, as the invite said. */
  by: string;
  state: "asking" | "in" | "out";
  /** What the person calls themselves. */
  called: string;
  link: string;
  /** What the invite said. */
  terms: Agreed;
  agreed: Agreed;
  persona: Piece;
  /** The story that they kept as a copy of their own. */
  kept: string | null;
  /** The others do not see when this person is here or writes. */
  unseen: boolean;
}

export type Book = HostBook | PlayerBook;

/** Something that the others wrote could not be taken in, so the story is not closed yet. */
export class NotAllTaken extends Error {}

/** The record with the keys to a shared story does not open here. */
export class NoKeys extends Error {}

/** The record of one shared story among a person's own, which holds their keys. */
export class Bookmark<T extends Book = Book> {
  constructor(
    private readonly data: Pick<Data, "get" | "save">,
    readonly id: string,
    /** As it was last read or saved here. */
    public now: T,
  ) {}

  static async create<T extends Book>(data: Pick<Data, "get" | "save">, content: T): Promise<Bookmark<T>> {
    const id = await data.save({ collection: "together", parent: null, content });
    return new Bookmark(data, id, content);
  }

  /** As another window or device may have left it. Once it is gone, it stays as it was. */
  read(): Promise<T> {
    return this.inTurn(async () => {
      const item = await this.data.get<T>(this.id);
      if (item?.state === "open") this.now = item.content;
      return this.now;
    });
  }

  /** One change after another, in all windows of this device, each made from what is
   * saved. A key that another window made must not be lost. */
  change(change: (now: T) => T): Promise<T> {
    return this.inTurn(async () => {
      const item = await this.data.get<T>(this.id);
      // Another window or device may have changed it.
      if (item?.state !== "open") throw new ApiError("closed");
      const next = change(item.content);
      if (next !== item.content) {
        await this.data.save({ id: this.id, collection: "together", parent: null, content: next });
      }
      this.now = next;
      return next;
    });
  }

  private inTurn(task: () => Promise<T>): Promise<T> {
    return withLock(`innkeeper-together-${this.id}`, task);
  }

  /** Never goes back to an older list, whichever window saw the newer one. */
  readonly remember = async ({ seen, story_keys }: Learned): Promise<void> => {
    await this.change((now) => {
      const isNewer = !now.seen || (seen !== null && seen.number >= now.seen.number);
      const known = new Set(now.story_keys.map(({ vault }) => vault));
      const keys = [...now.story_keys, ...story_keys.filter(({ vault }) => !known.has(vault))];
      return { ...now, seen: isNewer ? seen : now.seen, story_keys: keys };
    });
  };
}

export async function bookmarks(data: Data): Promise<Bookmark[]> {
  const items = await data.list<Book>("together");
  return items.flatMap((item) => (item.state === "open" ? [new Bookmark(data, item.id, item.content)] : []));
}

/** The person's own stories that others are in, though the record that says so does not
 * open here: it is damaged, or from a newer version of the app. Nobody knows then who
 * has agreed to what. */
export async function withoutKeys(data: Data): Promise<ReadonlySet<string>> {
  const closed = (await data.list<Book>("together")).filter(({ state }) => state !== "open");
  if (closed.length === 0) return new Set();
  const found = new Set(closed.flatMap((one) => ("last" in one && one.last?.role === "host" ? [one.last.chat] : [])));
  for (const item of await data.list<SavedRoleplay>("chat")) {
    if (item.state !== "open") continue;
    for (const { id, kind } of item.content.personas ?? []) {
      if (kind === "player" && !(await data.get(id))) found.add(item.id);
    }
  }
  for (const { now } of await bookmarks(data)) if (now.role === "host") found.delete(now.chat);
  return found;
}
