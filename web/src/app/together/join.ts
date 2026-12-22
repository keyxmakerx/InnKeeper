import type { Piece } from "../../protocol/Piece";
import { ApiError, type Data } from "../data";
import { fromBase64, type OpenVault, toBase64, together, VaultError } from "../vault";
import { type Book, Bookmark, type PlayerBook } from "./book";
import { agreedFrom, fieldsOf } from "./desk";
import type { Agreed, Invitation, Server } from "./parts";
import { isOldEnough } from "./words";

/** What a link opens. Nothing of the story itself. */
export interface Invite {
  link: string;
  opened: together.Invite;
  says: Invitation;
}

/** Looks at an invite. The link stays good until somebody asks with it. Throws a
 * `VaultError` if it is not by the host who made the link. */
export async function readInvite(server: Server, link: string): Promise<Invite> {
  const blob = await server.openLink(await together.inviteFinder(link));
  const opened = await together.openInvite(link, fromBase64(blob));
  if (opened.until < Date.now()) throw new ApiError("not_found");
  try {
    const { name, ...rest } = fieldsOf(opened.about, ["name", "services", "explicit"]);
    if (typeof name !== "string") throw new TypeError("Not a name");
    return { link, opened, says: { name, ...agreedFrom(rest) } };
  } catch (error) {
    if (error instanceof TypeError) throw new VaultError("damaged");
    throw error;
  }
}

export type Refusal = "not old enough" | "in it already";

/** Why somebody cannot join with this persona. */
export async function whyNot(data: Data, { opened, says }: Invite, persona: Pick<Piece, "age">): Promise<Refusal | undefined> {
  if (says.explicit && !isOldEnough(persona)) return "not old enough";
  const places = await data.list<Book>("together");
  const isIn = places.some((one) => one.state === "open" && one.content.story === opened.story && !isOver(one.content));
  return isIn ? "in it already" : undefined;
}

const isOver = (book: Book): boolean => book.role === "player" && book.state === "out";

/** Asks the host to be let in, which uses the link up. The person says yes to all
 * that the invite says. */
export async function ask(
  data: Data,
  server: Server,
  own: OpenVault,
  { link, opened, says }: Invite,
  called: string,
  persona: Piece,
): Promise<Bookmark<PlayerBook>> {
  const { story, host } = opened;
  const { name, ...agreed } = says;
  const { me: player, secrets } = await together.newPlayer();
  const me = await together.Me.from(player, secrets, own);
  // The keys first. Without them the host would let somebody in who can open nothing.
  const book = await Bookmark.create<PlayerBook>(data, {
    role: "player", story, me: player, secrets, host, seen: null, story_keys: [],
    name, state: "asking", called, link, terms: agreed, agreed, persona,
  });
  try {
    const blob = toBase64(await together.sealAsk(me, link, opened, { name: called, about: agreed satisfies Agreed }));
    await server.ask({ find: await together.inviteFinder(link), player: player.player, blob });
  } catch (error) {
    // Without an answer nobody knows whether it arrived. `whereAt` finds out.
    if (!(error instanceof ApiError && error.code === "offline")) await data.remove(book.id);
    throw error;
  }
  return book;
}

/** The code that this person reads out to the host. */
export const codeFor = ({ link, story, host, me, called }: PlayerBook): Promise<string> =>
  together.codeOf(link, story, host, me, called);

/** Whether the host has opened. `gone`: they said no, the link ran out, or this person
 * is no longer in it. */
export async function whereAt(server: Server, book: Bookmark<PlayerBook>): Promise<"in" | "waiting" | "gone"> {
  const { story, me, state } = book.now;
  const { stories, asked } = await server.list();
  if (!stories.some((one) => one.story === story && one.player === me.player)) return asked.includes(me.player) ? "waiting" : "gone";
  if (state === "asking") await book.change((now) => ({ ...now, state: "in", link: "" }));
  return "in";
}

/** Leaves at once. `erase` also takes away everything this person wrote. */
export async function leave(server: Server, book: Bookmark<PlayerBook>, erase: boolean): Promise<void> {
  await server.leave({ story: book.now.story, erase });
  await book.change((now) => ({ ...now, state: "out" }));
}
