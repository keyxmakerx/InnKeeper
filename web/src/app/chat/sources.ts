import { openOwn, piecesHere, stepOf } from "../../engine/own";
import { openMessage } from "../../engine/saved";
import type { Holding } from "../../engine/types/Holding";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { Same } from "../../engine/types/Same";
import type { ShortHere } from "../../engine/types/ShortHere";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Book } from "../../protocol/Book";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Data, Item } from "../data";
import { memoriesOf } from "../memory/stored";
import { isAdded, standingOwn } from "./standing";
import { Tree } from "./tree";

/** What memory holds at the end of a branch. */
export type Held = (branch: readonly SavedMessage[], same: readonly Same[]) => readonly ShownMemory[];

/**
 * All that the pieces of a story are worked out from. Only `piecesHere` says what
 * somebody is in the story, so read nothing about them in here.
 */
export interface Sources {
  /** Originals: the cast, the personas and whoever one of them turned out to be. */
  characters: Piece[];
  books: StoryBook[];
  /** The story's own versions, of every branch. */
  own: OwnPiece[];
  /** Names of what does not open any more. No AI is told of it. */
  damaged: string[];
  /** Records of the story's own that do not open, and nobody here knows which piece
   * they are about, or they said that one is another. The original may show what the person has hidden here, so no AI
   * may be asked before they have said to go on. */
  unknown: string[];
  /** Whether one of the user's own personas is among the damaged, so that no AI can
   * be told what they do not want. */
  limitsUnknown: boolean;
  /** What ties lead to and is not in the story, if its name may be told to an AI. */
  beyond: string[];
  /** The ids of everything that was looked for, whether it is here yet or not. */
  named: ReadonlySet<string>;
  /** Only looked at if a memory has added something to lore. */
  held: Held;
}

export const peopleOf = (saved: SavedRoleplay): string[] => [
  ...saved.cast.map(({ piece }) => piece),
  ...saved.personas.map(({ id }) => id),
];
export const shelfOf = (saved: SavedRoleplay, people: Iterable<Piece>): Set<string> =>
  new Set([...saved.books, ...[...people].flatMap(({ voice }) => voice?.books ?? [])]);

const pieceIn = ({ now }: OwnPiece) => ("piece" in now ? now.piece : undefined);

/** The pieces of a story at the end of one branch. */
export interface Here {
  /** With one entry for those who are the same. Only to read. */
  roleplay: SavedRoleplay;
  /** One who turned out to be another is under both ids. */
  pieces: ReadonlyMap<string, Piece>;
  books: readonly StoryBook[];
  same: readonly Same[];
  holding: readonly Holding[];
  /** What an AI is sent in place of a long text. */
  short: readonly ShortHere[];
}

/**
 * What the pieces of a story are at the end of `branch`. Everybody who needs them
 * asks here. Say `giving` for anything that leaves the story.
 *
 * What a memory added to lore is left out here, for every AI, page and share alike, as
 * soon as that memory does not stand any more or somebody in the story does not know it.
 */
export function storyHere(
  saved: SavedRoleplay,
  branch: readonly SavedMessage[],
  { characters, books, own, held }: Pick<Sources, "characters" | "books" | "own" | "held">,
  giving = false,
): Here {
  const hasSecrets = books.some(({ pieces }) => pieces.some(({ plan }) => plan?.reveals));
  if (own.length === 0 && !hasSecrets) {
    const people = new Set(peopleOf(saved));
    const shelf = shelfOf(saved, characters.filter(({ id }) => people.has(id)));
    return {
      roleplay: saved,
      pieces: new Map(characters.flatMap((one) => (people.has(one.id) ? [[one.id, one]] : []))),
      books: books.filter(({ book }) => shelf.has(book.id)),
      same: [],
      short: [],
      holding: [],
    };
  }
  const steps = branch.map(stepOf);
  const work = (own: OwnPiece[]) =>
    piecesHere({ roleplay: saved, branch: steps, characters, books, own, giving });
  let here = work(own);
  if (own.some(isAdded)) {
    here = work(standingOwn(here.roleplay, branch, own, held(branch, here.same)));
  }
  const pieces = new Map(here.characters.map((piece) => [piece.id, piece]));
  for (const { piece, is } of here.same) {
    const other = pieces.get(is);
    if (other) pieces.set(piece, other);
  }
  const { roleplay, same, short, holding } = here;
  return { roleplay, pieces, books: here.books, same, short, holding };
}

/**
 * Versions that may hold on this branch, and nobody here can say so, because the branch
 * has a gap and a message that they rest on is not on the part that is here. It may be
 * beyond the gap, also if it is here itself. They count like `unknown`: the original may
 * show what was hidden. `branch` is what is here of it and opens.
 */
export function unplaced(
  own: readonly OwnPiece[],
  whole: boolean,
  branch: readonly Pick<SavedMessage, "id">[],
): string[] {
  if (whole) return [];
  const placed = new Set(branch.map(({ id }) => id));
  return own.flatMap(({ id, now, state, from, because }) => {
    if (state !== "holds" || "short" in now) return [];
    // What only says who may read rests on no message that could come.
    if (from === id) return [];
    const rests = [...(from === null ? [] : [from]), ...because.map(({ message }) => message)];
    return rests.every((id) => placed.has(id)) ? [] : [id];
  });
}

/**
 * The id of the version that a person's first change to a piece makes, on top of the
 * version that holds, if there is one. Two devices that begin it at the same time make
 * the same record, so that the person is asked, as with everything else.
 */
export const ownId = (data: Pick<Data, "idFor">, story: string, piece: string, on = "") =>
  data.idFor(`own ${story} ${piece} ${on}`);

/** Loads them from the store. Give `held` if the memories are open already. */
export async function sourcesOf(
  data: Pick<Data, "get" | "list">,
  saved: SavedRoleplay,
  held?: Held,
): Promise<Sources> {
  const damaged: string[] = [];
  const { own, broken, unknown } = versionsIn(await data.list<OwnPiece>("own", saved.id), damaged);
  const others = own.flatMap(({ now }) => ("same_as" in now ? [now.same_as] : []));
  const people = new Set([...peopleOf(saved), ...others]);
  const mine = saved.personas.flatMap(({ id, kind }) => (kind === "player" ? [] : [id]));
  let limitsUnknown = mine.some((id) => broken.has(id));
  const read = async <T extends { name: string }>(id: string) => {
    const item = await data.get<T>(id);
    if (item && item.state !== "open" && mine.includes(id)) limitsUnknown = true;
    return item && opened(item, damaged);
  };
  const found = await Promise.all([...people].map((id) => read<Piece>(id)));
  // What was changed here may be a secret now, so the original does not stand in.
  const isWhole = (piece: Piece | undefined): piece is Piece => !!piece && !broken.has(piece.id);
  const characters = found.filter(isWhole);
  const versions = own.flatMap((one) => pieceIn(one) ?? []);
  const shelf = shelfOf(saved, [...characters, ...versions]);
  for (const { book } of own) if (book) shelf.add(book);
  const books = await Promise.all(
    [...shelf].map(async (id): Promise<StoryBook[]> => {
      const book = await read<Book>(id);
      if (!book) return [];
      const lore = await data.list<Piece>("lore", id);
      return [{ book, pieces: lore.map((item) => opened(item, damaged)).filter(isWhole) }];
    }),
  );
  const pieces = [...characters, ...versions, ...books.flat().flatMap((from) => from.pieces)];
  const here = new Set(pieces.map(({ id }) => id));
  const tied = new Set(pieces.flatMap(({ ties = [] }) => ties.flatMap(({ to }) => (to && !here.has(to) ? [to] : []))));
  const beyond = (await Promise.all([...tied].map((id) => (broken.has(id) ? [] : mayBeNamed(data, id))))).flat();
  const named = new Set([...people, ...shelf, ...tied]);
  held ??= own.some(isAdded) ? await memoriesOf(data, saved) : () => [];
  return { characters, books: books.flat(), own, damaged, unknown, limitsUnknown, beyond, named, held };
}

/**
 * The same for a story that is not open, on the branch on screen. Undefined if it
 * has nothing of its own, which takes only one look. See `Sources` for `unknown`,
 * which here also has those that are `unplaced`.
 */
export async function changedHere(
  data: Pick<Data, "get" | "list">,
  saved: SavedRoleplay,
  giving = false,
): Promise<(Here & Pick<Sources, "unknown" | "own"> & { branch: SavedMessage[] }) | undefined> {
  if ((await data.list("own", saved.id)).length === 0) return undefined;
  const items = await data.list<SavedMessage>("message", saved.id);
  const messages = items.flatMap((one) =>
    one.state === "open" ? [openMessage(JSON.stringify(one.content))] : [],
  );
  const tree = new Tree(messages);
  const { messages: branch, whole } = tree.branch(saved.newest);
  const sources = await sourcesOf(data, saved);
  const unknown = [...sources.unknown, ...unplaced(sources.own, whole, branch)];
  return { ...storyHere(saved, branch, sources, giving), unknown, own: sources.own, branch };
}

/** The id, if whoever a tie leads to is no surprise. Of somebody who was deleted only the name in
 * the tie is left, and that may be told. What does not open may be a surprise. */
async function mayBeNamed(data: Pick<Data, "get">, id: string): Promise<string[]> {
  const item = await data.get<Piece>(id);
  return !item || (item.state === "open" && !item.content.spoiler) ? [id] : [];
}

/** What a record holds. If it was altered or does not open, its name goes into
 * `damaged`, and nothing of it may reach an AI. */
function opened<T extends { name: string }>(item: Item<T>, damaged: string[]): T | undefined {
  if (item.state === "open") return item.content;
  damaged.push(item.last?.name ?? "Something without a name");
  return undefined;
}

/** The versions that open, and the pieces of those that do not. */
export function versionsIn(items: Item<OwnPiece>[], damaged: string[]) {
  const broken = new Set<string>();
  const unknown: string[] = [];
  const own = items.flatMap((item) => {
    if (item.state === "open") return [openOwn(item.content)];
    const { last } = item;
    if (!last) unknown.push(item.id);
    // A short form only stands in for a text, which is there.
    else if (!("short" in last.now)) {
      // One that waited may have been accepted on another device since.
      broken.add(last.piece);
      // Without it both are there again, and one of them may be a secret.
      if ("same_as" in last.now) unknown.push(item.id);
      damaged.push(pieceIn(last)?.name ?? "A change that was made in this story");
    }
    return [];
  });
  return { own: own.filter(({ piece }) => !broken.has(piece)), broken, unknown };
}
