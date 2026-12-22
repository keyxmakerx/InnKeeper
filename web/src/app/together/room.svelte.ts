import type { Models } from "../ai/mine.svelte";
import { ApiError, type Data } from "../data";
import type { OpenVault } from "../vault";
import { togetherApi } from "./api";
import { type Bookmark, bookmarks, type HostBook, NotAllTaken, type PlayerBook, NoKeys, withoutKeys } from "./book";
import { Desk } from "./desk";
import { HostStore } from "./host";
import { takeBack } from "./keep";
import type { Server } from "./parts";
import { PlayerStore } from "./player";
import { describe } from "./services";
import { Shared } from "./shared";
import { HostTable, PlayerTable } from "./table.svelte";

/** Names this window for the server, whichever page of it has the story open. */
const TAB = crypto.randomUUID();

interface Around {
  server: Server;
  shared: Shared;
  close: () => void;
}

/** All that a screen needs of a shared story while it is open. */
export type HostRoom = Around & { role: "host"; book: Bookmark<HostBook>; store: HostStore; table: HostTable; desk: Desk };
export type PlayerRoom = Around & { role: "player"; book: Bookmark<PlayerBook>; store: PlayerStore; table: PlayerTable };
export type Room = HostRoom | PlayerRoom;

export interface Home {
  data: Data;
  vault: OpenVault;
}

/** The one in which the host shares this story of theirs. Throws `NoKeys` if it is
 * there and does not open. */
export async function sharedAs(data: Data, chat: string): Promise<Bookmark<HostBook> | undefined> {
  const found = (await bookmarks(data)).find((one) => one.now.role === "host" && one.now.chat === chat);
  if (!found && (await withoutKeys(data)).has(chat)) throw new NoKeys();
  return found as Bookmark<HostBook> | undefined;
}

/** What the server may take to have a story that is being opened to others. */
const BEGINS_MS = 30_000;
const AGAIN_MS = 300;

/** Another window or device may have opened it to others in this moment. Then the server
 * has it soon, and nobody may take that for its end. */
export async function sharedOnce(server: Server, book: Bookmark<HostBook>, vault: OpenVault): Promise<Shared> {
  for (;;) {
    try {
      return await Shared.open(server, book.now, vault, book.remember);
    } catch (error) {
      const isNew = Math.abs(Date.now() - book.now.begun) < BEGINS_MS && book.now.seen === null;
      if (!isNew || !(error instanceof ApiError && error.code === "not_found")) throw error;
      await new Promise((done) => setTimeout(done, AGAIN_MS));
      await book.read();
    }
  }
}

/**
 * Opens a story as its host. `models` have to be read already: what the others are told
 * about a service must not change because it is not known yet. Throws `not_found` if the
 * server no longer has it.
 */
export async function openAsHost({ data, vault }: Home, book: Bookmark<HostBook>, models: Pick<Models, "services" | "offered">): Promise<HostRoom> {
  const server = togetherApi(vault);
  const shared = await sharedOnce(server, book, vault);
  const desk = new Desk(server, vault, book, shared);
  let table: HostTable;
  const store: HostStore = new HostStore({ data, book, shared, describe: (service) => describe(models, service), plays: () => table.plays });
  table = new HostTable(shared, server, store, desk, book, TAB);
  void table.follow();
  const close = () => {
    table.close();
    store.close();
  };
  return { role: "host", server, book, shared, desk, store, table, close };
}

/** For a story that has ended, here or somewhere else, such as by a new lock. What the
 * others wrote while the host was away goes along. */
export async function finish(data: Data, { shared, store, book, close }: HostRoom): Promise<void> {
  try {
    await shared.pull();
    await store.meet();
  } finally {
    close();
  }
  // The bookmark has the keys to what is left, so it stays until all of it is here.
  if (store.behind === "offline") throw new ApiError("offline");
  if (store.behind) throw new NotAllTaken();
  await takeBack(data, book);
}

export async function openAsPlayer({ data, vault }: Home, book: Bookmark<PlayerBook>): Promise<PlayerRoom> {
  const server = togetherApi(vault);
  const shared = await Shared.open(server, book.now, vault, book.remember);
  const store = new PlayerStore(data, book, shared);
  const table = new PlayerTable(shared, server, store, book, TAB);
  try {
    await shared.pull();
    // Without a connection the host gets it later.
    if (shared.state === "open") await store.bring();
  } catch (error) {
    table.close();
    store.close();
    throw error;
  }
  void table.follow();
  const close = () => {
    table.close();
    store.close();
  };
  return { role: "player", server, book, shared, store, table, close };
}
