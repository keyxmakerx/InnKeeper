import { saveMessage, saveRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { withMeanwhile } from "../chat/personas";
import { Tree } from "../chat/tree";
import { ApiError, type Data, type Draft, type Item } from "../data";
import type { PlayerStore } from "./player";

/** One record of the copy. `shown` is its picture in the shared story. */
interface Kept {
  shown: string | null;
  draft: (picture: string | null) => Draft & { id: string };
}

/**
 * Makes a story of the player's own from what their screen shows. Everything gets a
 * new id, and nothing goes along that proves who wrote what: no signature, no key and
 * nobody's id in the shared story. What is covered stays covered, because the copy
 * says who was there just as the story did.
 */
export async function keepCopy(
  data: Data,
  store: PlayerStore,
  /** Their own, which goes on playing. A record of theirs. */
  persona: Piece,
): Promise<{ story: string; /** Pictures that could not be saved. */ lost: number }> {
  const shown = contentOf(await store.get<SavedRoleplay>(store.id));
  if (!shown) throw new ApiError("not_found");
  const all = (await store.list<SavedMessage>("message", store.id)).flatMap((one) => contentOf(one) ?? []);
  const { messages } = new Tree(all).branch(shown.newest);
  const others = (await Promise.all(shown.cast.map(({ piece }) => store.get<Piece>(piece)))).flatMap((one) => contentOf(one) ?? []);

  const ids = new Map([[shown.playing, persona.id]]);
  const sections = [shown, ...others].flatMap((one) => one.sections);
  for (const { id } of [shown, ...others, ...messages, ...sections]) {
    if (!ids.has(id)) ids.set(id, crypto.randomUUID());
  }
  const renamed = <T>(content: T): T =>
    JSON.parse(JSON.stringify(content), (_, value: unknown) => (typeof value === "string" ? (ids.get(value) ?? value) : value)) as T;

  // Nobody else is in it any more. An AI may play the others once the user says so.
  let told = renamed(shown);
  told = { ...told, personas: told.personas.map((one) => (one.id === told.playing ? one : { ...one, kind: "character" })) };
  for (const { id } of told.personas) if (id !== told.playing) told = withMeanwhile(told, id, "stands_by");
  const start = Date.now() - messages.length;
  const kept: Kept[] = [
    ...others.map((one): Kept => {
      const piece = renamed(one);
      return { shown: one.picture, draft: (picture) => ({ id: piece.id, collection: "character", content: { ...piece, picture } }) };
    }),
    { shown: shown.picture, draft: (picture) => ({ id: told.id, collection: "chat", content: JSON.parse(saveRoleplay({ ...told, picture })) }) },
    ...messages.map((one, at): Kept => {
      const message = { ...renamed(one), written: start + at };
      const draft = (picture: string | null) => JSON.parse(saveMessage({ ...message, picture: picture === null ? null : { picture, description: "" } }));
      return { shown: one.picture?.picture ?? null, draft: (picture) => ({ id: message.id, collection: "message", parent: told.id, content: draft(picture) }) };
    }),
  ];
  await data.saveAll(kept.map(({ draft }) => draft(null)));

  // The server takes a picture only for a record it has.
  let lost = 0;
  for (const { shown: picture, draft } of kept) {
    if (picture === null) continue;
    try {
      await data.save(draft(await data.savePicture(draft(null).id, await store.loadPicture(picture))));
    } catch (error) {
      if (data.problem === "closed") throw error;
      lost++;
    }
  }
  return { story: told.id, lost };
}

const contentOf = <T>(item: Item<T> | undefined): T | undefined => (item?.state === "open" ? item.content : undefined);
