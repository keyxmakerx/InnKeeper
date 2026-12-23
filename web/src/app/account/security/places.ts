import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import { ApiError, type Data } from "../../data";
import { bookmarks } from "../../together/book";
import type { Server } from "../../together/parts";

/** The person's places in stories with several people. */
export interface Places {
  /** Stories of theirs that others play in, by name. */
  hosted: string[];
  /** Stories of others in which they play or wait to be let in. */
  joined: { name: string; host: string }[];
  /** There may be words of theirs in somebody else's story. */
  wrote: boolean;
}

type Calls = Pick<Server, "list" | "leave" | "end" | "refuse" | "erase">;

export async function placesOf(server: Pick<Server, "list">, data: Data): Promise<Places> {
  const { stories, asked, left } = await server.list();
  const books = (await bookmarks(data)).map(({ now }) => now);
  const places: Places = { hosted: [], joined: [], wrote: left.length > 0 };
  const join = (player: string) => {
    const book = books.find(({ me }) => me.player === player);
    places.joined.push(book?.role === "player" ? { name: book.name, host: book.by } : { name: "", host: "" });
  };
  for (const { player, host, state } of stories) {
    if (player !== host) places.wrote = true;
    if (state === "ended") continue;
    if (player !== host) {
      join(player);
      continue;
    }
    const book = books.find(({ me }) => me.player === player);
    const chat = book?.role === "host" ? await data.get<SavedRoleplay>(book.chat) : undefined;
    places.hosted.push(chat?.state === "open" ? chat.content.name : "");
  }
  asked.forEach(join);
  return places;
}

/**
 * Ends the stories that the person has opened to others, and takes them out of those
 * of others. Nobody can undo it. The list is read anew, so that it covers a place that
 * somebody else took with the old key. Can be called again if it breaks off.
 *
 * It changes none of the person's own records: a change of the lock counts those. The
 * pages of the stories find out by themselves. A story that has ended already stays
 * readable, because nothing new is written in it.
 */
export async function giveUpPlaces(server: Calls, data: Data, erase: boolean): Promise<void> {
  const { stories, asked, left } = await server.list();
  for (const { story, player, host, state } of stories) {
    if (player === host) {
      if (state !== "ended") await done(server.end(story));
    } else if (state !== "ended") await done(server.leave({ story, erase }));
    else if (erase) await done(server.erase({ story, player }));
  }
  if (erase) for (const { story, player } of left) await done(server.erase({ story, player }));
  const books = (await bookmarks(data)).map(({ now }) => now);
  for (const player of asked) {
    // Without a bookmark nobody has the keys that a host would let in.
    const story = books.find(({ me }) => me.player === player)?.story;
    if (story) await done(server.refuse({ story, player }));
  }
}

/** `not_found`: it is over already. `vault_unproven`: the place belongs to stories from
 * before a fresh start, which this change does not touch. */
async function done(call: Promise<void>): Promise<void> {
  try {
    await call;
  } catch (error) {
    if (!(error instanceof ApiError && (error.code === "not_found" || error.code === "vault_unproven"))) throw error;
  }
}
