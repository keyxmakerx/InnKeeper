import { EngineError } from "../../engine";
import { openOwn } from "../../engine/own";
import { openRoleplay, SavedError } from "../../engine/saved";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { peopleOf } from "../chat/sources";
import type { Data, Item } from "../data";

/** What one story uses of the person's own things. */
export interface Using {
  id: string;
  /** Empty if it has none, or if nobody here can say. */
  name: string;
  /** Undefined if it does not open. */
  story: SavedRoleplay | undefined;
  /** People, scenes and lorebooks, by their ids. Those of every branch count, and so does
   * what the story uses only through a version of its own. */
  uses: ReadonlySet<string>;
  /** The story's own versions that open. */
  own: readonly OwnPiece[];
  /** The story, or a version in it, does not open. It may use more than `uses` says. */
  unsure: boolean;
  /** Somebody in it does not open, so it may use more lorebooks than `uses` says. */
  unsureOfBooks: boolean;
}

/** Whether nobody here can say what this story uses of `collection`. */
export const mayUseMore = (story: Using, collection: Item["collection"]): boolean =>
  story.unsure || (story.unsureOfBooks && (collection === "lorebook" || collection === "lore"));

/**
 * What every story uses. Whoever asks which stories use something, or who may read it for
 * that reason, asks here.
 */
export async function whatStoriesUse(data: Pick<Data, "list">): Promise<Using[]> {
  const [stories, ...lists] = await Promise.all([
    data.list<SavedRoleplay>("chat"),
    data.list<Piece>("character"),
    data.list<Piece>("persona"),
  ]);
  const people = new Map(lists.flat().map((one) => [one.id, one]));
  return Promise.all(
    stories.map(async (item) => using(item, people, await data.list<OwnPiece>("own", item.id))),
  );
}

function using(
  item: Item<SavedRoleplay>,
  people: ReadonlyMap<string, Item<Piece>>,
  versions: readonly Item<OwnPiece>[],
): Using {
  const story =
    item.state === "open" ? attempt(() => openRoleplay(JSON.stringify(item.content))) : undefined;
  const last = item.state === "open" ? item.content : item.last;
  let unsure = !story;
  const own = versions.flatMap((one) => {
    const version = one.state === "open" ? attempt(() => openOwn(one.content)) : undefined;
    // A short form only stands in for a text, and uses nothing.
    if (!version && !(one.state !== "open" && one.last && "short" in one.last.now)) unsure = true;
    return version ?? [];
  });
  const theirs = new Set(story ? peopleOf(story) : []);
  for (const { now } of own) if ("same_as" in now) theirs.add(now.same_as);
  const uses = new Set([...theirs, ...(story?.books ?? []), ...(story?.scene ? [story.scene] : [])]);
  let unsureOfBooks = false;
  for (const id of theirs) {
    const person = people.get(id);
    if (person && person.state !== "open") unsureOfBooks = true;
    else for (const book of person?.content.voice?.books ?? []) uses.add(book);
  }
  for (const { now, book } of own) {
    if (book) uses.add(book);
    if ("piece" in now) for (const one of now.piece.voice?.books ?? []) uses.add(one);
  }
  return { id: item.id, name: last?.name ?? "", story, uses, own, unsure, unsureOfBooks };
}

/** Undefined for what a newer app wrote. */
function attempt<T>(open: () => T): T | undefined {
  try {
    return open();
  } catch (error) {
    if (error instanceof EngineError || error instanceof SavedError) return undefined;
    throw error;
  }
}
