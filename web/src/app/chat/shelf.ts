import type { Data, Draft, Item } from "../data";

/** Where the user keeps one story in their list. */
export interface Place {
  /** Stands before the others. */
  pinned: boolean;
  /** The name of its folder. A folder is there as long as something is in it. */
  folder: string | null;
  /** Out of the way, and nothing else about it changes. */
  archived: boolean;
}

export const NOWHERE: Place = { pinned: false, folder: null, archived: false };

/** What the `settings` record of one story holds. It is no part of the story, so
 * that putting it away on one device does not cross with playing it on another. */
interface SavedPlace extends Place {
  about: "story";
  story: string;
}

const isPlace = (item: Item<Partial<SavedPlace>>) =>
  item.state === "open" && item.content.about === "story" && item.content.story !== undefined;

export async function placesOf(data: Data) {
  const settings = await data.list<Partial<SavedPlace>>("settings");
  return settings
    .filter(isPlace)
    .flatMap((item) => (item.state === "open" ? [{ id: item.id, ...item.content }] : []))
    // Two devices can each have made one. Both then use the same of the two.
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** The place of every story that has one, by the story's id. */
export async function readPlaces(data: Data): Promise<Map<string, Place>> {
  const saved = await placesOf(data);
  return new Map(
    saved.map(({ story, pinned, folder, archived }) => [
      story!,
      { pinned: pinned ?? false, folder: folder || null, archived: archived ?? false },
    ]),
  );
}

export async function savePlace(data: Data, story: string, place: Place): Promise<void> {
  const known = (await placesOf(data)).filter((one) => one.story === story).at(-1);
  const content: SavedPlace = { about: "story", story, ...place };
  const draft: Draft = { id: known?.id, collection: "settings", parent: null, content };
  await data.save(draft);
}

/** Deletes a story with its messages and pictures, and forgets where it was. */
export async function removeStory(data: Data, story: string): Promise<void> {
  const places = (await placesOf(data)).filter((one) => one.story === story);
  await data.remove(story);
  for (const { id } of places) await data.remove(id);
}

/** Pinned ones first, then the ones played last. */
export const inShelfOrder = (
  a: { place: Place; played: number },
  b: { place: Place; played: number },
): number => Number(b.place.pinned) - Number(a.place.pinned) || b.played - a.played;

/** The names of the folders in use, in the order of the alphabet. */
export const foldersOf = (places: Iterable<Place>): string[] =>
  [...new Set([...places].flatMap(({ folder }) => folder ?? []))].sort((a, b) =>
    a.localeCompare(b),
  );
