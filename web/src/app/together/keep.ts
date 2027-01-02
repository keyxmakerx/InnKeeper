import { saveMessage, saveRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { withMeanwhile } from "../chat/personas";
import { Tree } from "../chat/tree";
import { ApiError, type Data, type Draft, type Item } from "../data";
import type { Bookmark, HostBook, PlayerBook } from "./book";
import type { PlayerStore } from "./player";

/** One record of the copy. `shown` is its picture in the shared story. */
interface Kept {
  shown: string | null;
  draft: (picture: string | null) => Draft & { id: string };
}

/** Somebody else's app sent it, and it can say anything of itself. */
const theirs = ({ shipped: _, ...piece }: Piece): Piece => piece;

/**
 * Makes a story of the player's own from what their screen shows. Everything gets a
 * new id, and nothing goes along that proves who wrote what: no signature, no key and
 * nobody's id in the shared story. What is covered stays covered, because the copy
 * says who was there and whom others played, just as the story did.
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
  for (const { id } of [shown, ...others, ...messages, ...sections, ...shown.elsewhere]) {
    if (!ids.has(id)) ids.set(id, crypto.randomUUID());
  }
  const renamed = <T>(content: T): T =>
    JSON.parse(JSON.stringify(content), (_, value: unknown) => (typeof value === "string" ? (ids.get(value) ?? value) : value)) as T;

  // Nobody else is in it any more. An AI may play the others once the user says so.
  let told = renamed(shown);
  told = { ...told, personas: told.personas.map((one) => (one.id === told.playing ? one : { ...one, kind: "left" })) };
  // It would take the others' words for the user's own, once the user plays one of them.
  told = { ...told, taste: false };
  // Its map draws itself anew from where they were. The places on the host's stay there.
  told = { ...told, books: [], map: { on: told.map.on, seed: told.map.seed, everyone: false, homes: [] } };
  for (const { id } of told.personas) if (id !== told.playing) told = withMeanwhile(told, id, "stands_by");
  const made = Date.now();
  const start = made - messages.length;
  const kept: Kept[] = [
    ...others.map((one): Kept => {
      const piece = theirs(renamed(one));
      return { shown: one.picture, draft: (picture) => ({ id: piece.id, collection: "character", content: { ...piece, picture, for_story: true, made } }) };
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

/** The same for the page of a story that ends or that they leave. They play on as the
 * persona that they brought, which is saved again if it was deleted meanwhile. */
export async function keepOwn(data: Data, store: PlayerStore, book: Bookmark<PlayerBook>): ReturnType<typeof keepCopy> {
  const { persona } = book.now;
  const known = contentOf(await data.get<Piece>(persona.id));
  if (!known) await data.save({ id: persona.id, collection: "persona", parent: null, content: { ...persona, picture: null } });
  const kept = await keepCopy(data, store, known ?? { ...persona, picture: null });
  await book.change((now) => ({ ...now, kept: kept.story }));
  return kept;
}

/**
 * After the end the host's story is theirs alone again. The others' personas stay in
 * it and stand by, with records of their own. Call it when nothing else
 * has the story open. If it breaks off, it can be called again.
 */
export async function takeBack(data: Data, book: Bookmark<HostBook>): Promise<void> {
  const { chat, people } = book.now;
  const item = await data.get<SavedRoleplay>(chat);
  if (item && item.state !== "open") throw new ApiError("closed");
  if (item) {
    for (const { persona, portrait } of people) {
      if (!persona) continue;
      const draft = { id: persona.id, collection: "character", parent: null } as const;
      if (await data.get(persona.id)) continue;
      const content = { ...theirs(persona), for_story: true, made: Date.now() };
      await data.save({ ...draft, content: { ...content, picture: null } });
      if (!portrait) continue;
      try {
        const picture = await data.savePicture(persona.id, await data.loadPicture(portrait.own));
        await data.save({ ...draft, content: { ...content, picture } });
      } catch (error) {
        if (data.problem === "closed") throw error;
      }
    }
    const personas = item.content.personas.map((one) => (one.kind === "player" ? { ...one, kind: "left" as const } : one));
    await data.save({ id: chat, collection: "chat", content: JSON.parse(saveRoleplay({ ...item.content, personas, taste: false })) });
  }
  await data.remove(book.id);
}

const contentOf = <T>(item: Item<T> | undefined): T | undefined => (item?.state === "open" ? item.content : undefined);
