import { checkStory, copyStory, EngineError } from "../../engine";
import type { Kind } from "../../protocol/Kind";
import { takeMaps } from "../../engine/map";
import { saveMap } from "../../engine/saved";
import type { LibraryItem } from "../../protocol/LibraryItem";
import type { StoryMap } from "../../protocol/StoryMap";
import { type NewRecord, recordsOf } from "../characters/records";
import type { Data } from "../data";
import { mapWith } from "../map/pictured";
import { type LibraryApi, LibraryError } from "./api";
import { type Into, placeMap } from "./into";
import { mapsOf } from "./lines";
import { saveTaken } from "./notes";

/** The item breaks a rule of this app, so nothing of it was kept. */
export class NotCopied extends Error {}

export interface Copy {
  /** The character, lorebook or scene in the collection. */
  record: string;
  /** The story that a map went to. */
  story?: string;
  /** Pictures that could not be brought along. */
  missing: number;
  /** Where it came from is remembered, so that updates can be found. */
  noted: boolean;
}

const AT_ONCE = 2;

/** Does all of them, two at a time, in any order. */
export async function twoAtATime<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  const left = [...all];
  const next = async () => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) await work(one);
  };
  const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, next));
  const failed = ends.find((end) => end.status === "rejected");
  if (failed) throw failed.reason;
}

/** Throws a `NotCopied` for what breaks a rule. The server checked it too, but may
    be an older version or not honest. */
export function checkItem({ entry, story, pictures }: LibraryItem): void {
  try {
    checkStory(story, entry.level !== "sfw", pictures.length);
  } catch (error) {
    if (error instanceof EngineError) throw new NotCopied();
    throw error;
  }
}

/** Undefined for one that is gone, which can stay away. Without a connection
    nothing starts. */
async function fetched(api: Pick<LibraryApi, "picture">, id: string): Promise<Uint8Array | undefined> {
  try {
    const blob = await api.picture(id);
    return new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    if (!(error instanceof LibraryError) || error.code !== "not_found") throw error;
    return undefined;
  }
}

/** Puts a published map into one of the user's stories. An update comes as another
    map beside the older copy. */
export async function copyMap(
  api: Pick<LibraryApi, "picture">,
  data: Pick<Data, "list" | "get" | "saveAll" | "save" | "remove" | "savePicture">,
  item: LibraryItem,
  into: Into,
): Promise<Copy> {
  checkItem(item);
  const { entry, pictures } = item;
  const picture = (number: number) => fetched(api, pictures[number]!);
  const { story, map, numbers, missing } = await placeMap(data, item.story, entry.creator.name, into, picture);
  const { id, revision } = entry;
  const noted = await saveTaken(data, { item: id, revision, passed: revision, record: map, story, numbers }).then(
    () => true,
    () => false,
  );
  return { record: map, story, missing, noted };
}

/**
 * Makes the item the user's own, with new ids. An update becomes a copy beside
 * the older one, so that nothing the user changed and no story in progress is
 * touched.
 */
export async function copyItem(
  api: Pick<LibraryApi, "picture">,
  data: Pick<Data, "list" | "saveAll" | "save" | "remove" | "savePicture">,
  item: LibraryItem,
): Promise<Copy> {
  checkItem(item);
  const { entry, story, pictures } = item;
  const kinds = (await data.list<Kind>("kind")).flatMap((one) =>
    one.state === "open" ? [one.content] : [],
  );
  const copied = copyStory(story, entry.creator.name, kinds);
  const { subject, books } = copied;
  // A scene can bring its map, which lies below the copy.
  const scene = typeof subject === "object" && "scene" in subject ? subject.scene[0].id : undefined;
  const maps = scene && mapsOf(story);
  const taken = maps
    ? takeMaps(maps, copied.numbers, { story: scene, maps: [], begun: false, loose: [], same: [], suggested: [] })
    : { maps: [], pictures: [] };
  const mapRecord = (map: StoryMap, saved: ReadonlyMap<string, string | null>): NewRecord => ({
    id: map.id,
    collection: "map",
    parent: scene!,
    content: JSON.parse(saveMap(mapWith(map, saved))) as unknown,
  });
  const pictured = [...copied.pictures, ...taken.pictures];

  // Before anything is saved, so that no copy is left half done.
  const blobs = new Map<number, Uint8Array>();
  await twoAtATime([...new Set(pictured.map(({ number }) => number))], async (number) => {
    const bytes = await fetched(api, pictures[number]!);
    if (bytes) blobs.set(number, bytes);
  });

  const records = recordsOf(copied);
  const none = new Map(pictured.map(({ id }) => [id, null]));
  await data.saveAll([
    ...records.map((one) => ({ ...one, content: withPictures(one.content, none) })),
    ...taken.maps.map((map) => mapRecord(map, none)),
  ]);
  const record =
    subject === "lorebook" || subject === "map"
      ? books[0]!.book.id
      : "character" in subject
        ? subject.character.id
        : subject.scene[0].id;
  // The copy is there from here on. Failing now would have the user copy it twice.
  const { id, revision } = entry;
  const noted = await saveTaken(data, { item: id, revision, passed: revision, record, numbers: copied.numbers }).then(
    () => true,
    () => false,
  );

  const saved = new Map<string, string | null>(none);
  let missing = 0;
  await twoAtATime(pictured, async ({ number, id, record }) => {
    const bytes = blobs.get(number);
    try {
      if (!bytes) throw new LibraryError("not_found");
      saved.set(id, await data.savePicture(record, bytes));
    } catch {
      missing += 1;
    }
  });
  const shown = new Set(pictured.filter(({ id }) => saved.get(id)).map(({ record }) => record));
  const changed = [
    ...records.filter(({ id }) => shown.has(id)).map((one) => ({ ...one, content: withPictures(one.content, saved) })),
    ...taken.maps.filter(({ id }) => shown.has(id)).map((map) => mapRecord(map, saved)),
  ];
  if (changed.length) {
    try {
      await data.saveAll(changed);
    } catch {
      missing = pictured.length;
    }
  }
  return { record, missing, noted };
}

/**
 * Puts the saved pictures in the place of those that the copy names. One that
 * was not saved leaves nothing behind, also not on a scene's page.
 */
export function withPictures(content: unknown, saved: ReadonlyMap<string, string | null>): unknown {
  if (typeof content === "string") return saved.has(content) ? saved.get(content) : content;
  if (Array.isArray(content)) {
    return content.flatMap((one) => {
      const picture: unknown = one?.picture?.picture;
      const isGone = typeof picture === "string" && saved.get(picture) === null;
      return isGone ? [] : [withPictures(one, saved)];
    });
  }
  if (typeof content !== "object" || content === null) return content;
  return Object.fromEntries(Object.entries(content).map(([key, value]) => [key, withPictures(value, saved)]));
}
