import { openBook, openKind, openPiece, makeShare, checkShare, type ToShare } from "../../engine";
import type { ImportedBook } from "../../engine/types/ImportedBook";
import type { ShareChoice } from "../../engine/types/ShareChoice";
import type { Shared } from "../../engine/types/Shared";
import { messagesHere } from "../../engine/own";
import { openMessage, openRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Collection } from "../../protocol/Collection";
import type { Kind } from "../../protocol/Kind";
import type { PersonaKind } from "../../protocol/PersonaKind";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Share } from "../../protocol/Share";
import { type Marked, marked } from "../characters/drafted";
import { sourcesOf, storyHere } from "../chat/sources";
import { withoutWaiting } from "../chat/waiting";
import type { Data } from "../data";
import { ApiError } from "../data";
import { finishMap, type OwnMap, piecesIn } from "../library/publish";
import type { Shareable } from "../shell/address";
import { redraw } from "../characters/pictures.svelte";
import { isPerson } from "../characters/story/values";
import { sealShare, type SealedShare, toBase64 } from "../vault";

/** A piece with the record it is saved in. */
export interface Kept {
  piece: Piece;
  collection: Collection;
  parent: string | null;
}

/** All that may go along with one thing of the user's. */
export interface Gathered {
  name: string;
  what: { character: Piece } | "lorebook" | { story: SavedRoleplay };
  /** The story as it is saved, without what is only so in it by now. */
  saved?: SavedRoleplay;
  cast: Kept[];
  personas: Kept[];
  /** With the character or the lorebook itself, if that is what is shared. */
  pieces: Kept[];
  books: ImportedBook[];
  kinds: Kind[];
  /** All of the user's, to tell whom a lorebook belongs to. */
  characters: Piece[];
  /** The branch on screen, oldest first. */
  messages: SavedMessage[];
  /** How many events of a story stay behind, because they have not begun. */
  waiting: number;
  /** Whom ties lead to that are not in any of it, only to tell what may be named. */
  tied: Piece[];
}

/** Something that it needs does not open, or is not on this device. */
export class Incomplete extends Error {}

export async function gather(data: Data, what: Shareable, id: string): Promise<Gathered> {
  const read = async <T>(id: string, open: (saved: unknown) => T): Promise<T | undefined> => {
    const item = await data.get(id);
    if (item && item.state !== "open") throw new Incomplete();
    return item && open(item.content);
  };
  const all = async <T>(collection: Collection, open: (saved: unknown) => T, parent?: string) =>
    (await data.list(collection, parent ?? null)).flatMap((item) =>
      item.state === "open" ? [open(item.content)] : [],
    );
  const book = async (id: string): Promise<ImportedBook[]> => {
    const book = await read<Book>(id, openBook);
    if (!book) return [];
    const items = await data.list("lore", id);
    // Half a lorebook must not pass for the whole.
    if (items.some(({ state }) => state !== "open")) throw new Incomplete();
    return [{ book, pieces: items.flatMap((one) => (one.state === "open" ? [openPiece(one.content)] : [])) }];
  };
  const books = async (ids: Iterable<string>) =>
    (await Promise.all([...new Set(ids)].map(book))).flat();
  const kept = async (ids: readonly string[], collection: Collection): Promise<Kept[]> => {
    const pieces = await Promise.all(ids.map((id) => read<Piece>(id, openPiece)));
    return pieces.flatMap((piece) => (piece ? [{ piece, collection, parent: null }] : []));
  };

  /** None of them goes along. One that is not there or does not open is missing here. */
  const tied = async (all: Gathered): Promise<Gathered> => {
    const pieces = [...[...all.pieces, ...all.cast, ...all.personas].map(({ piece }) => piece), ...all.books.flatMap((one) => one.pieces)];
    const known = new Set([...pieces, ...characters].map(({ id }) => id));
    const asked = new Set(pieces.flatMap(({ ties = [] }) => ties.flatMap(({ to }) => (to && !known.has(to) ? [to] : []))));
    const items = await Promise.all([...asked].map((id) => data.get(id)));
    return {
      ...all,
      tied: items.flatMap((item) =>
        item?.state === "open" && (item.collection === "lore" || item.collection === "persona") ? [openPiece(item.content)] : [],
      ),
    };
  };

  const [kinds, characters] = await Promise.all([all("kind", openKind), all("character", openPiece)]);
  const nothing = { cast: [], personas: [], pieces: [], books: [], messages: [], waiting: 0, tied: [], kinds, characters };
  if (what === "character") {
    const [own] = await kept([id], "character");
    if (!own) throw new Incomplete();
    const its = await books(own.piece.voice?.books ?? []);
    return tied({ ...nothing, name: own.piece.name, what: { character: own.piece }, pieces: [own], books: its });
  }
  if (what === "lorebook") {
    const [own] = await book(id);
    if (!own) throw new Incomplete();
    return tied({ ...nothing, name: own.book.name, what: "lorebook", books: [own] });
  }
  const story = await read(id, (saved) => openRoleplay(JSON.stringify(saved)));
  if (!story) throw new Incomplete();
  const sources = await sourcesOf(data, story);
  if (sources.damaged.length + sources.unknown.length > 0) throw new Incomplete();
  const messages = branch(
    (await data.list("message", story.id)).flatMap((one) =>
      one.state === "open" ? [openMessage(JSON.stringify(one.content))] : [],
    ),
    story.newest,
  );
  const here = withoutWaiting(storyHere(story, messages, sources, true), sources.own, messages);
  const { roleplay } = here;
  const keep = (ids: readonly string[], collection: Collection): Kept[] =>
    ids.flatMap((id) => {
      const piece = here.pieces.get(id);
      return piece ? [{ piece: openPiece(piece), collection, parent: null }] : [];
    });
  const own = roleplay.personas.flatMap(({ id, kind }) => (kind === "persona" ? [id] : []));
  // Lore of this story alone is in a book with the story's id, and a copy needs its own.
  const itsOwn = crypto.randomUUID();
  const as = (id: string) => (id === story.id ? itsOwn : id);
  return tied({
    ...nothing,
    name: story.name,
    what: { story: { ...roleplay, books: roleplay.books.map(as) } },
    saved: story,
    cast: keep(roleplay.cast.map(({ piece }) => piece), "character"),
    personas: keep(own, "persona"),
    books: here.books.map(({ book, pieces }) => ({
      book: { ...openBook(book), id: as(book.id), name: book.name || story.name },
      pieces: pieces.map(openPiece),
    })),
    messages: messagesHere(messages, [...here.same]),
    waiting: here.waiting,
  });
}

/** From the newest message back to the first, oldest first. Throws if one between is missing. */
export function branch(messages: readonly SavedMessage[], newest: string | null): SavedMessage[] {
  const byId = new Map(messages.map((one) => [one.id, one]));
  const found: SavedMessage[] = [];
  for (let id = newest; id !== null; ) {
    const one = byId.get(id);
    if (!one) throw new Incomplete();
    byId.delete(id);
    found.push(one);
    id = one.after;
  }
  return found.reverse();
}

export interface Chosen extends ShareChoice {
  messages: boolean;
  /** Ids of the lorebooks that go along. */
  books: readonly string[];
  /** The map, if it goes along with its story. */
  map?: OwnMap | undefined;
  /** Ids of ties that go along by name, though whom they lead to does not. */
  ties: readonly string[];
}

/** The personas who write or are present in the messages that go along, by id. */
function personasIn({ what, messages }: Gathered, chosen: Chosen): Set<string> {
  if (typeof what !== "object" || !("story" in what) || !chosen.messages) return new Set();
  const personas = new Set(what.story.personas.map(({ id }) => id));
  const told = messages.filter((one) => !one.hidden && one.out_of_character === null);
  return new Set(
    told
      .flatMap(({ from, present }) => [
        ...(typeof from === "object" && "persona" in from ? [from.persona] : []),
        ...(typeof present === "object" ? present.known.filter((id) => personas.has(id)) : []),
      ]),
  );
}

/** Whose words in the messages somebody else may have written: `others` play in the
 * story now or did, and `played` may have been the user or another before them. */
export function writtenAs({ what, messages }: Gathered): { others: string[]; played: string[] } {
  if (typeof what !== "object" || !("story" in what)) return { others: [], played: [] };
  const names = new Map<string, string>();
  for (const { hidden, out_of_character, from, name } of messages) {
    if (!hidden && !out_of_character && typeof from === "object" && "persona" in from) names.set(from.persona, name);
  }
  const of = (...are: PersonaKind[]) => what.story.personas.flatMap(({ id, kind }) => (are.includes(kind) && names.has(id) ? [names.get(id)!] : []));
  return { others: of("player", "left"), played: of("character") };
}

/** Whether somebody in the messages has no record any more, so that nobody can say their age. */
export function someoneIsGone(all: Gathered, chosen: Chosen): boolean {
  const known = new Set([...all.personas, ...all.cast].map(({ piece }) => piece.id));
  return [...personasIn(all, chosen)].some((id) => !known.has(id));
}

/** Everyone in it who is a person, whose ages count. */
export function peopleIn(all: Gathered, chosen: Chosen): Kept[] {
  const there = personasIn(all, chosen);
  const lore = all.books
    .filter(({ book }) => chosen.books.includes(book.id))
    .flatMap(({ book, pieces }) =>
      pieces.map((piece): Kept => ({ piece, collection: "lore", parent: book.id })),
    );
  const people = [...all.pieces, ...all.cast, ...lore].filter(
    ({ piece }) => piece.voice !== null || isPerson(piece, all.kinds),
  );
  const played = all.personas.filter(({ piece }) => there.has(piece.id));
  return [...people, ...played];
}

/** Places on the map whose lorebook stays behind, but whose names go along. */
export function onlyOnMap(all: Gathered, { books, map }: Chosen): Kept[] {
  const placed = new Set(map ? piecesIn(map).map(({ id }) => id) : []);
  return all.books
    .filter(({ book }) => !books.includes(book.id))
    .flatMap(({ book, pieces }) =>
      pieces
        .filter(({ id }) => placed.has(id))
        .map((piece): Kept => ({ piece, collection: "lore", parent: book.id })),
    );
}

/** Written by the assistant after it read private things, and not read over yet. Out of
    a `story` everything is as it is there. */
export function toRead(all: Gathered, chosen: Chosen, story?: string): Marked[] {
  const as = ({ piece, ...place }: Kept): Marked => ({ ...place, content: piece, ...(story && { story }) });
  const books = all.books.filter(({ book }) => all.what === "lorebook" || chosen.books.includes(book.id));
  return marked([
    ...[...all.pieces, ...all.cast].map(as),
    ...(all.saved ? [{ collection: "chat" as const, parent: null, content: all.saved }] : []),
    ...books.flatMap(({ book, pieces }): Marked[] => [
      { collection: "lorebook", parent: null, content: book },
      ...pieces.map((piece) => as({ piece, collection: "lore", parent: book.id })),
    ]),
    ...onlyOnMap(all, chosen).map(as),
  ]);
}

/** The copy without its pictures, and what the screen has to say about it. */
export function put(all: Gathered, chosen: Chosen): Shared {
  const { messages, books, ties, map, ...choice } = chosen;
  const { what } = all;
  const pieces = (kept: readonly Kept[]) => kept.map(({ piece }) => piece);
  const story: ToShare =
    typeof what === "object" && "story" in what
      ? {
          story: {
            story: what.story,
            cast: pieces(all.cast),
            personas: pieces(all.personas),
            messages: messages ? all.messages : [],
            ...(map && { maps: [map.whole, map.pick] }),
          },
        }
      : what;
  const ticked = all.books.filter(({ book }) => what === "lorebook" || books.includes(book.id));
  const made = makeShare(story, ticked, all.kinds, all.characters, choice, ties);
  if (map) finishMap(made.share, map.look, ticked.length);
  return made;
}

/** What the server takes, before the lock adds its bytes. */
const MOST = 15 << 20;
/** The longest side of a picture. A smaller one is tried when all is too big. */
const SIDES = [1200, 800, 512, 320];

/** Adds the pictures, checks all of it and locks it. Needs a connection. */
export async function pack(
  data: Data,
  { share, pictures }: Shared,
): Promise<{ share: Share; sealed: SealedShare }> {
  const files = await Promise.all(pictures.map(async (id) => new Blob([await data.loadPicture(id)])));
  for (const side of files.length ? SIDES : [0]) {
    const drawn: string[] = [];
    // One by one, because each takes memory while it is drawn.
    for (const file of files) drawn.push(toBase64(await redraw(file, side)));
    const whole: Share = { ...share, pictures: drawn };
    const content = new TextEncoder().encode(JSON.stringify(whole));
    if (content.length > MOST - 4) continue;
    checkShare(whole);
    return { share: whole, sealed: await sealShare(content) };
  }
  throw new ApiError("too_large");
}

/** Locks the same copy with another secret, for another link. */
export const sealAgain = (share: Share): Promise<SealedShare> =>
  sealShare(new TextEncoder().encode(JSON.stringify(share)));
