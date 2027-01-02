import type { Book } from "../../../protocol/Book";
import type { CastGroup } from "../../../protocol/CastGroup";
import type { Collection } from "../../../protocol/Collection";
import type { CastMember } from "../../../protocol/CastMember";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Scene } from "../../../protocol/Scene";
import { placesOf, removeStory } from "../../chat/shelf";
import { ApiError, type Data, type Draft, type Item, type Place, type Trash } from "../../data";
import { withoutPerson } from "../cast";
import { type Along, type Going, type Kept, STAYS, stillFree, USED, whyAllStay } from "../clearing";
import { isPlayedWithOthers } from "../level";
import { lyingItems } from "./lying";
import { keepCopies, whyNotRemoved } from "../removing";

/** How long something can be brought back. */
export const DAYS = 30;

/** There is no room to note what went into the trash can. Nothing has changed, except that
 * the stories with others in `ended` are gone for good. */
export class NoRoom extends Error {
  ended: readonly string[] = [];
}
/** What a window says then, beside the way to delete for good. */
export const NO_ROOM =
  "Your space on this server is full, so nothing more can go into the trash can. Nothing was deleted. Tick “Delete for good now” to make room.";
/** The same where a story with others has ended already. */
export const NO_ROOM_NOW =
  "Your space on this server is full, so nothing more can go into the trash can. Only what you play with others was deleted. Tick “Delete for good now” to make room.";

const isStory = ({ what }: Going) => what === "story";
const isHome = ({ what }: Going) => what === "story" || what === "scene";

/**
 * Puts these into the trash can in one step, and says what had to stay. A story that stays
 * keeps a copy of whoever it uses, as after a deletion for good, and a scene that stays
 * loses them, so that it can have them back. A story with others goes for good at once,
 * because it ends for them too. `losing`: see `removeOriginal`.
 */
export async function throwAway(
  data: Data,
  going: readonly Going[],
  along: readonly Along[],
  losing: readonly string[] = [],
): Promise<Kept[]> {
  const kept: Kept[] = [];
  const stay = ({ id, name }: Going, why: string) => void kept.push({ id, name, why });
  const homes: Going[] = [];
  const ended: string[] = [];
  for (const one of going.filter(isHome)) {
    const item = isStory(one) ? await data.get<SavedRoleplay>(one.id) : undefined;
    if (item?.state !== "open" || !isPlayedWithOthers(item.content)) {
      homes.push(one);
      continue;
    }
    try {
      await removeStory(data, one.id);
      ended.push(one.id);
    } catch (error) {
      if (data.problem === "closed") throw error;
      stay(one, "It could not be deleted. Try again.");
    }
  }
  const leaving = new Set(homes.map(({ id }) => id));

  let rest: readonly Going[] = going.filter((one) => !isHome(one));
  if (along.length) {
    const why = kept.length ? STAYS : await whyAllStay(data, going.filter(isHome));
    if (why) for (const one of along) stay(one, why);
    else rest = [...rest, ...(await stillFree(data, along, kept, leaving))];
  }
  const has = new Map(along.map(({ id, of }) => [id, of]));
  const things: Going[] = [];
  for (const one of rest) {
    // The people come before their lorebooks. Whoever stays still needs theirs.
    if (has.get(one.id)?.some((person) => kept.some(({ id }) => id === person))) {
      stay(one, USED);
      continue;
    }
    try {
      await keepCopies(data, one.id, losing, leaving);
      things.push(one);
    } catch (error) {
      if (data.problem === "closed") throw error;
      stay(one, whyNotRemoved(error));
    }
  }
  const ids = [...homes, ...things].map(({ id }) => id);
  try {
    await layAway(data, ids, going.map(({ id }) => id).filter((id) => ids.includes(id)));
  } catch (error) {
    if (error instanceof NoRoom) error.ended = ended;
    throw error;
  }
  return kept;
}

/** The same for one thing and no story. It throws as `removeOriginal` does. */
export async function throwOne(data: Data, id: string, losing: readonly string[] = []): Promise<void> {
  await keepCopies(data, id, losing);
  await layAway(data, [id], [id]);
}

async function layAway(data: Data, ids: readonly string[], chosen: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const { places, books, drafts } = await leavingScenes(data, new Set(ids));
  await data.putAway(ids, { chosen: [...chosen], places, books }, drafts);
  try {
    await data.sync();
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "storage_full") return;
    // No other device would ever hear of it.
    await bringBack(data, ids);
    throw new NoRoom("no room for a note of what lies there");
  }
}

/** Where these stand in the scenes that stay, and those scenes without them. */
async function leavingScenes(
  data: Pick<Data, "list">,
  ids: ReadonlySet<string>,
): Promise<Pick<Trash, "places" | "books"> & { drafts: Draft[] }> {
  const places: Place[] = [];
  const books: Trash["books"] = [];
  const drafts: Draft[] = [];
  for (const item of await data.list<Scene>("scene")) {
    // One that does not open keeps an empty place, and its page says so.
    if (item.state !== "open" || ids.has(item.id)) continue;
    let scene = item.content;
    for (const member of scene.cast.filter(({ piece }) => ids.has(piece))) {
      places.push(placeOf(item.content, member));
      scene = { ...scene, ...withoutPerson(scene, member.piece) };
    }
    for (const book of scene.books.filter((one) => ids.has(one))) {
      books.push({ scene: item.id, book });
      scene = { ...scene, books: scene.books.filter((one) => one !== book) };
    }
    if (scene !== item.content) drafts.push({ id: item.id, collection: "scene", content: scene });
  }
  return { places, books, drafts };
}

function placeOf(scene: Scene, member: CastMember): Place {
  const { piece, group } = member;
  return {
    scene: scene.id,
    member: { ...member },
    group: scene.groups.find(({ id }) => id === group) ?? null,
    speaks: scene.openings.filter(({ speaker }) => speaker === piece).map(({ id }) => id),
    stands: scene.openings.filter(({ stage }) => stage.includes(piece)).map(({ id }) => id),
  };
}

/**
 * Takes whoever lies in the trash can out of the scenes that still have them, as when
 * another device put them there meanwhile. Otherwise a story could begin without them.
 */
export async function leaveCasts(data: Data): Promise<void> {
  const ids = new Set((await data.lying()).flatMap(({ trash }) => trash.things.map(({ id }) => id)));
  if (ids.size === 0) return;
  const { drafts, ...left } = await leavingScenes(data, ids);
  if (drafts.length) await data.leaveLater(left, drafts);
}

/** Shows these again, and puts them back into the scenes that they were in. Says which
 * came back: something may be on its way out for good. */
export async function bringBack(data: Data, ids: readonly string[]): Promise<string[]> {
  const scenes = new Map<string, Scene>();
  const change = async (id: string, now: (scene: Scene) => Scene) => {
    // It may lie in the trash can itself by now, and comes back with them later.
    const item: Item<Scene> | undefined = scenes.has(id) ? undefined : await data.getLying<Scene>(id);
    const scene = scenes.get(id) ?? (item?.state === "open" ? item.content : undefined);
    if (scene) scenes.set(id, now(scene));
  };
  for (const { trash } of await data.lying()) {
    const back = new Set(trash.things.filter(({ id, sum }) => sum !== 0 && ids.includes(id)).map(({ id }) => id));
    for (const place of trash.places) if (back.has(place.member.piece)) await change(place.scene, (scene) => withPerson(scene, place));
    for (const { scene, book } of trash.books) {
      if (back.has(book)) await change(scene, (now) => (now.books.includes(book) ? now : { ...now, books: [...now.books, book] }));
    }
  }
  const drafts = [...scenes].map(([id, content]): Draft => ({ id, collection: "scene", content }));
  return data.takeBack(ids, drafts);
}

/** The scene with somebody in it again. Whatever they had there and is gone since is left out. */
export function withPerson(scene: Scene, { member, group, speaks, stands }: Place): Scene {
  const { piece } = member;
  if (scene.cast.some((one) => one.piece === piece)) return scene;
  const isMissing = group && !scene.groups.some(({ id }) => id === group.id);
  return {
    ...scene,
    cast: [...scene.cast, member as unknown as CastMember],
    groups: isMissing ? [...scene.groups, group as unknown as CastGroup] : scene.groups,
    openings: scene.openings.map((one) => ({
      ...one,
      // Somebody else may have been given the line.
      speaker: one.speaker ?? (speaks.includes(one.id) ? piece : null),
      stage: stands.includes(one.id) && !one.stage.includes(piece) ? [...one.stage, piece] : one.stage,
    })),
  };
}

/**
 * Deletes for good what lies in the trash can. Needs a connection. A story that began on
 * another device meanwhile keeps a copy first. It throws as `removeOriginal` does.
 */
export async function deleteForGood(data: Data, ids: readonly string[], losing: readonly string[] = []): Promise<void> {
  for (const id of ids) await keepForStories(data, id, losing);
  await data.clearLying(ids);
  // Whether a story was pinned, and its folder.
  for (const { id, story } of await placesOf(data)) if (story && ids.includes(story)) await data.remove(id);
}

/** Has the stories that are still there keep a copy of something that lies in the trash can. */
export async function keepForStories(data: Data, id: string, losing: readonly string[] = []): Promise<void> {
  const item = await data.getLying(id);
  if (!item || item.collection === "chat" || item.collection === "scene") return;
  const here = await lyingItems(await data.lying(), data);
  const people = ["character", "persona", "lorebook"];
  await keepCopies(
    {
      get: (one) => data.getLying(one),
      list: async <T>(collection: Collection, parent: string | null = null) => {
        if (parent !== null) return data.listLying<T>(collection, parent);
        const lies = [...here.values()].filter((one) => one.collection === collection) as Item<T>[];
        return [...(await data.list<T>(collection)), ...(people.includes(collection) ? lies : [])];
      },
      saveAll: (drafts) => data.saveAll(drafts),
      sync: () => data.sync(),
      loadPicture: (one) => data.loadPicture(one),
      savePicture: (record, bytes, picture) => data.savePicture(record, bytes, picture),
      remove: (one) => data.remove(one),
      lying: () => data.lying(),
      getLying: (one) => data.getLying(one),
      listLying: (collection, parent) => data.listLying(collection, parent),
    },
    id,
    losing,
  );
}

/** Lore stays hidden while its lorebook lies in the trash can too. Returns that lorebook. */
export async function bookToo(data: Data, id: string): Promise<Item<Book> | undefined> {
  const parent = (await data.getLying(id))?.parent;
  if (!parent) return undefined;
  const hidden = (await data.lying()).some(({ trash }) => trash.things.some((one) => one.id === parent));
  return hidden ? data.getLying<Book>(parent) : undefined;
}
