import type { Piece } from "../../protocol/Piece";
import { ApiError, type Data } from "../data";
import { fromBase64, toBase64 } from "../vault";
import { type Book, Bookmark, type PlayerBook } from "./book";
import type { Ask } from "./desk";
import type { Agreed, Invitation, Member, Parts } from "./parts";
import { decode, encode } from "./shared";
import { isOldEnough } from "./words";

type Doors = Pick<Parts, "keys" | "server">;

/** What a link opens. Nothing of the story itself. */
export interface Invite extends Invitation {
  link: string;
  story: string;
  host: Member;
}

/** Looks at an invite. The link stays good until somebody asks with it. Throws a
 * `VaultError` if it is not by the host who made the link. */
export async function readInvite({ keys, server }: Doors, link: string): Promise<Invite> {
  const blob = await server.openLink(await keys.find(link));
  const { story, host, content } = await keys.openInvite(link, fromBase64(blob));
  const { name, services, explicit } = decode(content) as Invitation;
  return { link, story, host, name, services, explicit };
}

export type Refusal = "not old enough" | "in it already";

/** Why somebody cannot join with this persona. */
export async function whyNot(data: Data, { story, explicit }: Invite, persona: Pick<Piece, "age">): Promise<Refusal | undefined> {
  if (explicit && !isOldEnough(persona)) return "not old enough";
  const places = await data.list<Book>("together");
  if (places.some((one) => one.state === "open" && one.content.story === story && !isOver(one.content))) return "in it already";
  return undefined;
}

const isOver = (book: Book): boolean => book.role === "player" && book.state === "out";

/** Asks the host to be let in, which uses the link up. `code` is for comparing. */
export async function ask(
  data: Data,
  { keys, server }: Doors,
  invite: Invite,
  called: string,
  persona: Piece,
  agreed: Agreed,
): Promise<{ book: Bookmark<PlayerBook>; code: string }> {
  const { link, story, host, name, services, explicit } = invite;
  const player = crypto.randomUUID();
  const { keys: own, secrets } = await keys.newPlayer();
  const me = await keys.usePlayer({ player, keys: own }, secrets);
  // The keys first. Without them the host would let somebody in who can open nothing.
  const book = await Bookmark.create<PlayerBook>(data, {
    role: "player", story, player, keys: own, secrets, host, list: null, story_keys: [],
    name, state: "asking", called, link, terms: { services, explicit }, agreed, persona,
  });
  const content = encode({ name: called, agreed } satisfies Ask);
  const blob = toBase64(await keys.sealAsk(link, story, host, me, content));
  try {
    await server.ask({ find: await keys.find(link), player, blob });
  } catch (error) {
    // Without an answer nobody knows whether it arrived. `isIn` finds out.
    if (!(error instanceof ApiError && error.code === "offline")) await data.remove(book.id);
    throw error;
  }
  return { book, code: await codeFor({ keys }, book.now) };
}

/** The code that this person reads out to the host. */
export const codeFor = ({ keys }: Pick<Doors, "keys">, { link, story, host, player, keys: own, called }: PlayerBook): Promise<string> =>
  keys.code(link, story, host, { player, keys: own }, called);

/** Whether the host has opened. */
export async function isIn({ server }: Pick<Doors, "server">, book: Bookmark<PlayerBook>): Promise<boolean> {
  const { story, player, state } = book.now;
  const found = (await server.list()).some((one) => one.story === story && one.player === player);
  if (found && state === "asking") await book.change((now) => ({ ...now, state: "in", link: "" }));
  return found;
}

/** Leaves at once. `forget` also takes away everything this person wrote. */
export async function leave({ server }: Pick<Doors, "server">, book: Bookmark<PlayerBook>, forget: boolean): Promise<void> {
  await server.leave(book.now.story, forget);
  await book.change((now) => ({ ...now, state: "out" }));
}
