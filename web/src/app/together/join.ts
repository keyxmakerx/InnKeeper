import type { Piece } from "../../protocol/Piece";
import type { TogetherState } from "../../protocol/TogetherState";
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
    const { name, host, ...rest } = fieldsOf(opened.about, ["name", "host", "services", "explicit"]);
    if (typeof name !== "string" || typeof host !== "string") throw new TypeError("Not a name");
    return { link, opened, says: { name, host, ...agreedFrom(rest) } };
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
  const { name, host: by, ...agreed } = says;
  const { me: player, secrets } = await together.newPlayer();
  const me = await together.Me.from(player, secrets, own);
  // The keys first. Without them the host would let somebody in who can open nothing.
  const book = await Bookmark.create<PlayerBook>(data, {
    role: "player", story, me: player, secrets, host, seen: null, story_keys: [],
    name, by, state: "asking", called, link, terms: agreed, agreed, persona, kept: null, unseen: false,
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

export type Standing =
  | { at: "in"; state: TogetherState; /** Once it has ended: the last day on which it can be read. */ last_day: number | null }
  | { at: "waiting" }
  /** They said no, the link ran out, or this person is no longer in it. */
  | { at: "gone"; /** The last day on which they can delete what they wrote. */ erase_until: number | null };

/** Whether the host has opened, and how the story stands. */
export async function standing(server: Server, book: Bookmark<PlayerBook>): Promise<Standing> {
  const { story, me } = book.now;
  const isMine = (one: { story: string; player: string }) => one.story === story && one.player === me.player;
  const { stories, asked, left } = await server.list();
  const found = stories.find(isMine);
  if (!found) return asked.includes(me.player) ? { at: "waiting" } : { at: "gone", erase_until: left.find(isMine)?.last_day ?? null };
  if (book.now.state === "asking") await book.change((now) => ({ ...now, state: "in", link: "" }));
  return { at: "in", state: found.state, last_day: found.last_day };
}

export const whereAt = async (server: Server, book: Bookmark<PlayerBook>): Promise<Standing["at"]> => (await standing(server, book)).at;

/** Leaves at once. `erase` also takes away everything this person wrote. */
export async function leave(server: Server, book: Bookmark<PlayerBook>, erase: boolean): Promise<void> {
  await server.leave({ story: book.now.story, erase });
  await book.change((now) => ({ ...now, state: "out" }));
}
