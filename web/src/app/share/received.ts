import { checkShare, copyShare, EngineError, openKeptShare } from "../../engine";
import { takeMaps } from "../../engine/map";
import { saveMap, saveMessage, saveRoleplay } from "../../engine/saved";
import type { CopiedPicture } from "../../engine/types/CopiedPicture";
import type { KeptShare } from "../../protocol/KeptShare";
import type { Kind } from "../../protocol/Kind";
import type { Piece } from "../../protocol/Piece";
import type { Share } from "../../protocol/Share";
import type { ShareStatement } from "../../protocol/ShareStatement";
import type { StoryMap } from "../../protocol/StoryMap";
import { NotAPicture, redraw } from "../characters/pictures.svelte";
import { type NewRecord, recordsOf } from "../characters/records";
import { ApiError, type Data } from "../data";
import { mapsOf } from "../library/lines";
import { mapWith } from "../map/pictured";
import { cleanPicture } from "../../wasm/inn_wasm";
import { fromBase64, openShare, shareFinder, toBase64, VaultError } from "../vault";
import type { ShareApi } from "./api";

export type Received = Extract<KeptShare, { received: unknown }>["received"];
export type Sent = Extract<KeptShare, { sent: unknown }>["sent"];

/** Undefined if a newer version of the app wrote it. */
export function opened(content: unknown): KeptShare | undefined {
  try {
    return openKeptShare(content);
  } catch (error) {
    if (error instanceof EngineError) return undefined;
    throw error;
  }
}

export const received = (content: unknown): Received | undefined => {
  const kept = openKeptShare(content);
  return "received" in kept ? kept.received : undefined;
};

const save = (data: Data, id: string, one: Received) =>
  data.save({ id, collection: "share", parent: null, content: { received: one } satisfies KeptShare });

async function read(data: Data, id: string): Promise<Received> {
  const item = await data.get(id);
  const one = item?.state === "open" ? received(item.content) : undefined;
  if (!one) throw new ApiError("not_found");
  return one;
}

/** Fetches the copy behind a link, which uses the link up. Returns the record's id. */
export async function take(data: Data, api: ShareApi, secret: string): Promise<string> {
  // A second press, or a link that this account has opened before.
  for (const item of await data.list("share")) {
    if (item.state === "open" && received(item.content)?.secret === secret) return arrive(data, api, item.id);
  }
  const id = crypto.randomUUID();
  const token = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  // The token first. Without it, a page that closes now would lose the copy.
  await save(data, id, {
    secret,
    token,
    copy: null,
    last_day: null,
    opened: Date.now(),
    taken: false,
    reported: false,
  });
  return arrive(data, api, id);
}

/** Goes on where `take` stopped, as often as needed. Safe to repeat. */
export async function arrive(data: Data, api: ShareApi, id: string): Promise<string> {
  let one = await read(data, id);
  const find = await shareFinder(one.secret);
  if (one.copy === null) {
    let blob: Uint8Array<ArrayBuffer>;
    try {
      // The record has to be on the server before anything is used up.
      await data.sync();
      blob = await api.open(find, one.token);
    } catch (error) {
      if (error instanceof ApiError && error.code === "not_found") await data.remove(id);
      throw error;
    }
    one = { ...one, copy: await data.savePicture(id, blob) };
    await save(data, id, one);
    await data.sync();
  }
  if (one.last_day === null) {
    // Only now may the server delete its copy. If this fails, the next look asks again.
    const last_day = await api.done(find, one.token).catch(() => null);
    if (last_day !== null) await save(data, id, { ...one, last_day });
  }
  return id;
}

/** Opens a kept copy and checks it. Show the statement before anything else. */
export async function look(data: Data, id: string): Promise<{ share: Share; says: ShareStatement }> {
  const { secret, copy } = await read(data, id);
  if (copy === null) throw new ApiError("not_found");
  const bytes = await openShare(secret, await data.loadPicture(copy));
  let share: Share;
  try {
    share = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as Share;
  } catch {
    throw new VaultError("damaged");
  }
  return { share, says: checkShare(share) };
}

/** Whether `look` refused what is in the copy, so that it never opens. */
export const isRefused = (error: unknown): boolean =>
  error instanceof EngineError ||
  (error instanceof VaultError && !["locked", "worker"].includes(error.code));

/** A picture out of a share, drawn anew. Throws if it is none. */
export async function pictureOf(share: Share, number: number): Promise<Uint8Array> {
  // A small file can unpack to more than a phone has room for. This looks at the size first.
  const file = cleanPicture(fromBase64(share.pictures[number]!));
  if (!file) throw new NotAPicture();
  return redraw(new Blob([file as Uint8Array<ArrayBuffer>]));
}

export interface Taken {
  /** The story to go to, if it was one. */
  story?: string;
  /** Pictures that could not be saved. */
  lost: number;
}

/** Makes the user's own copy of what is in it. `persona` is a record of theirs. */
export async function keep(
  data: Data,
  id: string,
  share: Share,
  persona: Piece,
  kinds: readonly Kind[],
): Promise<Taken> {
  const { item, play } = copyShare(share, persona, kinds);
  const records: NewRecord[] = recordsOf(item);
  let pictures: Omit<CopiedPicture, "id">[] = item.pictures;
  if (play) {
    records.push(
      ...play.personas.map((one) => ({ id: one.id, collection: "persona" as const, parent: null, content: { ...one, made: Date.now() } })),
      { id: play.story.id, collection: "chat", parent: null, content: JSON.parse(saveRoleplay(play.story)) },
      ...play.messages.map((one) => ({
        id: one.id,
        collection: "message" as const,
        parent: play.story.id,
        content: JSON.parse(saveMessage(one)) as unknown,
      })),
    );
    const { story } = share;
    if (typeof story.body === "object" && "scene" in story.body && story.body.scene.picture !== null) {
      pictures = [...pictures, { number: story.body.scene.picture, record: play.story.id }];
    }
  }
  // The map lies below the story, and once more below its scene, so that another story
  // which begins from that one has it too.
  const { subject, numbers } = item;
  const scene = typeof subject === "object" && "scene" in subject ? subject.scene[0].id : undefined;
  const shared = mapsOf(share.story);
  const taken = [play?.story.id, scene].flatMap((below) => {
    if (!shared || !below) return [];
    const into = { story: below, maps: [], begun: false, loose: [], same: [], suggested: [] };
    return [{ below, ...takeMaps(shared, numbers, into) }];
  });
  const mapPictures = taken.flatMap(({ pictures }) => pictures);
  const onMap = new Map<string, string | null>(mapPictures.map(({ id }) => [id, null]));
  /** The maps as records, with the pictures that are saved so far. */
  const mapRecords = (which: (map: StoryMap) => boolean = () => true): NewRecord[] =>
    taken.flatMap(({ below, maps }) =>
      maps.filter(which).map((one) => ({
        id: one.id,
        collection: "map",
        parent: below,
        content: JSON.parse(saveMap(mapWith(one, onMap))) as unknown,
      })),
    );
  // Saved without pictures first: the server takes one only for a record it has.
  const bare = records.map((one) => ({ ...one, content: withPictures(one.content, item.pictures, new Map()) }));
  await data.saveAll([...bare, ...mapRecords()]);
  await save(data, id, { ...(await read(data, id)), taken: true });

  const saved = new Map<string, Map<number, string>>();
  /** Numbers of pictures. One can belong to the story and to its scene. */
  const lost = new Set<number>();
  for (const { number, record } of pictures) {
    try {
      const picture = await data.savePicture(record, await pictureOf(share, number));
      saved.set(record, (saved.get(record) ?? new Map<number, string>()).set(number, picture));
    } catch {
      if (data.problem === "closed") throw new ApiError("closed");
      lost.add(number);
    }
  }
  for (const { id, number, record } of mapPictures) {
    try {
      onMap.set(id, await data.savePicture(record, await pictureOf(share, number)));
    } catch {
      if (data.problem === "closed") throw new ApiError("closed");
      lost.add(number);
    }
  }
  const drawn = new Set(mapPictures.map(({ record }) => record));
  const done = records.flatMap((one) => {
    const its = saved.get(one.id);
    if (!its) return [];
    const content = withPictures(one.content, item.pictures, its);
    // The story shows the picture of its scene.
    const [first] = its.values();
    return [{ ...one, content: one.collection === "chat" ? { ...(content as object), picture: first } : content }];
  });
  done.push(...mapRecords(({ id }) => drawn.has(id)));
  if (done.length) await data.saveAll(done);
  return { story: play?.story.id, lost: lost.size };
}

/** Puts the saved pictures of one record in place of the ones it was copied
    with. One that is not saved is taken out. */
function withPictures(content: unknown, copied: readonly CopiedPicture[], saved: ReadonlyMap<number, string>) {
  const numbers = new Map(copied.map(({ id, number }) => [id, number]));
  return JSON.parse(JSON.stringify(content), (key, value: unknown) => {
    if (key === "picture" && typeof value === "string" && numbers.has(value)) {
      return saved.get(numbers.get(value)!) ?? null;
    }
    if (key === "blocks" && Array.isArray(value)) {
      return value.filter((block) => block?.picture === undefined || block.picture?.picture !== null);
    }
    return value;
  }) as unknown;
}

/** Sends the copy and its secret to whoever runs the server. */
export async function report(data: Data, api: ShareApi, id: string): Promise<void> {
  const one = await read(data, id);
  if (one.copy === null) throw new ApiError("not_found");
  const secret = fromBase64(`${one.secret.replaceAll("-", "+").replaceAll("_", "/")}=`);
  await api.report(secret, await data.loadPicture(one.copy));
  await save(data, id, { ...one, reported: true });
}
