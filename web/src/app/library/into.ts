import { copyStory } from "../../engine";
import { takeMaps } from "../../engine/map";
import { openMap, openRoleplay, saveMap, saveRoleplay } from "../../engine/saved";
import type { Kind } from "../../protocol/Kind";
import type { MapPlace } from "../../protocol/MapPlace";
import type { MapOwnThing } from "../../protocol/MapOwnThing";
import type { Piece } from "../../protocol/Piece";
import type { PublicStory } from "../../protocol/PublicStory";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { StoryMap } from "../../protocol/StoryMap";
import { type NewRecord, recordsOf } from "../characters/records";
import { inTurnFor } from "../chat/one-by-one";
import type { Data } from "../data";
import { twoAtATime, withPictures } from "./copy";
import type { Numbers } from "../../engine/types/Numbers";
import type { MapBeside } from "../../engine/types/MapBeside";

/** The story that a map goes to. */
export type Into =
  /** Not saved yet. It is saved together with the map. */
  | { fresh: SavedRoleplay }
  /** One that is there, as it is when the map is put in. */
  | {
      story: string;
      stored: () => readonly StoryMap[];
      places: () => readonly MapPlace[];
      /** Places without a piece that are the same in both. */
      same: readonly MapPlace[];
    };

export interface Placed {
  story: string;
  map: string;
  numbers: Numbers;
  /** Pictures that could not be brought along. */
  missing: number;
}

const NOTHING: MapBeside = { under: [], suggested: [], drafted: [] };

/** Stands for a thing of somebody's own whose picture is not there. */
const PLAIN: MapOwnThing["made"] = { form: { form: "", colours: [], size: 100, tall: 100 } };

function mapWith(map: StoryMap, saved: ReadonlyMap<string, string | null>): StoryMap {
  const now = (id: string) => (saved.has(id) ? saved.get(id)! : id);
  return {
    ...map,
    floors: map.floors.map((floor) => ({ ...floor, picture: floor.picture && now(floor.picture) })),
    own: map.own.map((one) => {
      if (!("picture" in one.made)) return one;
      const picture = now(one.made.picture);
      return { ...one, made: picture ? { picture } : PLAIN };
    }),
  };
}

/**
 * Puts maps into a story as the user's own: the maps, what is written about their
 * places in a lorebook of their own, and the story, all of it or nothing. The item
 * must have passed `checkStory`. Nothing that the story has already is moved.
 */
export async function placeMap(
  data: Pick<Data, "list" | "get" | "saveAll" | "savePicture">,
  item: PublicStory,
  creator: string,
  into: Into,
  /** The bytes of a picture by its number. Undefined if it is gone. */
  picture: (number: number) => Promise<Uint8Array | undefined>,
  /** Between two stories of one's own: what the item leaves out, and how to load a picture. */
  { under, suggested, drafted }: MapBeside = NOTHING,
  load: (id: string) => Promise<Uint8Array | undefined> = async () => undefined,
): Promise<Placed> {
  const { body } = item;
  if (body === "lorebook" || !("map" in body)) throw new TypeError("no map");
  const kinds = (await data.list<Kind>("kind")).flatMap((one) => (one.state === "open" ? [one.content] : []));
  const copied = copyStory(item, creator, kinds);
  const numbers = new Set(copied.pictures.map(({ number }) => number));
  for (const { made } of body.map.own) if ("picture" in made) numbers.add(made.picture);
  const blobs = new Map<number, Uint8Array>();
  await twoAtATime([...numbers], async (number) => {
    const bytes = await picture(number);
    if (bytes) blobs.set(number, bytes);
  });
  const below = new Map<string, Uint8Array>();
  await twoAtATime([...new Set(under.map(({ picture }) => picture))], async (id) => {
    const bytes = await load(id);
    if (bytes) below.set(id, bytes);
  });

  const id = "fresh" in into ? into.fresh.id : into.story;
  const none = new Map<string, string | null>();
  const unread = new Set(drafted.map((number) => pieceOf(copied.numbers, number)));
  const records = recordsOf(copied).map((one) =>
    unread.has(one.id) ? { ...one, content: { ...(one.content as Piece), drafted_from_private: true } } : one,
  );
  const mapRecord = (map: StoryMap): NewRecord => ({
    id: map.id,
    collection: "map",
    parent: id,
    content: JSON.parse(saveMap(map)) as unknown,
  });

  // A message can come in from somebody else, so the story is read and saved in one turn.
  const { taken, pictures } = await inTurnFor(data, id, async () => {
    const found = "fresh" in into ? undefined : await data.get<SavedRoleplay>(id);
    if (!("fresh" in into) && found?.state !== "open") throw new Error("the story is gone");
    const now = found?.state === "open" ? openRoleplay(JSON.stringify(found.content)) : (into as { fresh: SavedRoleplay }).fresh;
    const stored = "fresh" in into ? [] : into.stored();
    const places = "fresh" in into ? [] : into.places();
    const taken = takeMaps(body.map, copied.numbers, {
      story: id,
      maps: stored,
      begun: places.length > 0,
      loose: places.filter((place) => place.startsWith("loose:")),
      same: "fresh" in into ? [] : into.same,
      suggested,
    });

    const pictures = [...copied.pictures, ...taken.pictures].map(({ number, id, record }) => ({
      id,
      record,
      bytes: blobs.get(number),
    }));
    // The maps of the item come first, in its order.
    for (const { map, floor, picture, shows } of under) {
      const to = taken.maps[map]!;
      const id = crypto.randomUUID();
      to.floors[floor]!.picture = id;
      if (shows) to.look = "painted";
      pictures.push({ id, record: to.id, bytes: below.get(picture) });
    }
    for (const { id } of pictures) none.set(id, null);
    const story: SavedRoleplay = {
      ...now,
      books: [...now.books, ...copied.books.map(({ book }) => book.id)],
      map: { ...now.map, on: true },
    };
    const chat: NewRecord = {
      id,
      collection: "chat",
      parent: null,
      content: JSON.parse(saveRoleplay(story)) as unknown,
    };
    const all = records.map((one) => ({ ...one, content: withPictures(one.content, none) }));
    const maps = taken.maps.map((map) => mapRecord(mapWith(map, none)));
    // What others stand on comes first, and records are sent in this order.
    await data.saveAll("fresh" in into ? [...all, chat, ...maps] : [...all, ...maps, chat]);
    return { taken, pictures };
  });

  // A picture belongs to a record that is there. Without one, the map is still whole.
  const saved = new Map(none);
  let missing = 0;
  await twoAtATime(pictures, async ({ id, record, bytes }) => {
    try {
      if (!bytes) throw new Error("gone");
      saved.set(id, await data.savePicture(record, bytes));
    } catch {
      missing += 1;
    }
  });
  const shown = new Set(pictures.filter(({ id }) => saved.get(id)).map(({ record }) => record));
  if (shown.size) {
    try {
      await inTurnFor(data, id, async () => {
        const again: NewRecord[] = records
          .filter(({ id }) => shown.has(id))
          .map((one) => ({ ...one, content: withPictures(one.content, saved) }));
        for (const map of taken.maps.filter(({ id }) => shown.has(id))) {
          const kept = await data.get<StoryMap>(map.id);
          // Only the pictures are new. Whatever else happened to it stays.
          if (kept?.state === "open") again.push(mapRecord(withThese(openMap(JSON.stringify(kept.content)), mapWith(map, saved))));
        }
        await data.saveAll(again);
      });
    } catch {
      missing = pictures.length;
    }
  }
  return { story: id, map: taken.opens, numbers: copied.numbers, missing };
}

const pieceOf = ({ given }: Numbers, number: number) => Object.keys(given).find((id) => given[id] === number);

/** The map as it is now, with the pictures of the other one. */
function withThese(now: StoryMap, other: StoryMap): StoryMap {
  const floors = new Map(other.floors.map(({ id, picture }) => [id, picture]));
  const own = new Map(other.own.map(({ id, made }) => [id, made]));
  return {
    ...now,
    floors: now.floors.map((floor) => ({ ...floor, picture: floor.picture ?? floors.get(floor.id) ?? null })),
    own: now.own.map((one) => {
      const made = own.get(one.id);
      return made && "picture" in made ? { ...one, made } : one;
    }),
  };
}
