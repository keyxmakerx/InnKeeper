import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { Models } from "../ai/mine.svelte";
import { ApiError, type Data } from "../data";
import { togetherApi } from "./api";
import { type Bookmark, bookmarks, type HostBook, type PlayerBook } from "./book";
import { leave, standing } from "./join";
import { takeBack } from "./keep";
import type { Server } from "./parts";
import { type Home, type HostRoom, openAsHost } from "./room.svelte";

/** A story of the person's own that others play in, or one of somebody else's. */
export interface Running {
  book: Bookmark;
  name: string;
}

const isHosts = (book: Bookmark): book is Bookmark<HostBook> => book.now.role === "host";

/** Every story in which others play too, or in which they ask to play or have played. */
export async function running(data: Data): Promise<Running[]> {
  const found: Running[] = [];
  for (const book of await bookmarks(data)) {
    const { now } = book;
    if (now.role === "player") {
      found.push({ book, name: now.name });
      continue;
    }
    const story = await data.get<SavedRoleplay>(now.chat);
    found.push({ book, name: story?.state === "open" ? story.content.name : "" });
  }
  return found;
}

/** Ends a story as its host, who then has it alone. What was written a moment ago goes along. */
export async function endStory(data: Data, { store, desk, book, close }: Pick<HostRoom, "store" | "desk" | "book" | "close">): Promise<void> {
  await store.meet();
  await desk.end();
  close();
  await takeBack(data, book);
}

/**
 * Leaves or ends all of them. The server wants the vault that somebody had when they
 * joined, so this comes before a new one. If it breaks off, it can be called again.
 */
export async function endAll(home: Home, server: Server = togetherApi(home.vault), open = openHere): Promise<void> {
  for (const { book } of await running(home.data)) {
    if (isHosts(book)) await endOwn(home, server, book, open);
    else {
      await goFrom(server, book as Bookmark<PlayerBook>);
      // With another vault they can change nothing there any more.
      await home.data.remove(book.id);
    }
  }
}

async function endOwn(home: Home, server: Server, book: Bookmark<HostBook>, open: typeof openHere): Promise<void> {
  try {
    const { room, close } = await open(home, book);
    // The keys must go, also if the last words of the others cannot be taken in.
    try {
      if (room.shared.state !== "ended") await room.shared.pull().then(() => room.store.meet()).catch(() => undefined);
    } finally {
      close();
    }
    await server.end(book.now.story);
  } catch (error) {
    // The server no longer has it.
    if (!isMissing(error)) throw error;
  }
  await takeBack(home.data, book);
}

async function openHere(home: Home, book: Bookmark<HostBook>): Promise<{ room: Pick<HostRoom, "shared" | "store">; close: () => void }> {
  const models = new Models(home.data);
  try {
    const room = await openAsHost(home, book, models);
    return { room, close: () => (room.close(), models.close()) };
  } catch (error) {
    models.close();
    throw error;
  }
}

async function goFrom(server: Server, book: Bookmark<PlayerBook>): Promise<void> {
  const { story, me } = book.now;
  let { at } = await standing(server, book);
  if (at === "waiting") {
    try {
      await server.refuse({ story, player: me.player });
    } catch (error) {
      if (!isMissing(error)) throw error;
      // Let in at this very moment.
      ({ at } = await standing(server, book));
    }
  }
  if (at === "in") await leave(server, book, false);
}

const isMissing = (error: unknown) => error instanceof ApiError && error.code === "not_found";
