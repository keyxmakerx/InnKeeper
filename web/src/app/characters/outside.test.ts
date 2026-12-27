// @vitest-environment node
import { expect, test } from "vitest";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { playInn } from "../chat/testing";
import { loadVault } from "../data/testing";
import { isFromOthers, isStoryFromOthers } from "./outside";

loadVault();

async function inn() {
  const { store, data, story, who } = await playInn();
  // The example names who made it.
  for (const item of store.items.values()) {
    if (item.state === "open" && "creator" in (item.content as object)) store.items.set(item.id, { ...item, content: { ...(item.content as object), creator: "" } });
  }
  const saved = () => (store.items.get(story.id) as unknown as { content: SavedRoleplay }).content;
  const put = (collection: "character" | "lorebook" | "lore" | "scene", content: object, parent: string | null = null) =>
    store.saveAll([{ id: (content as { id: string }).id, collection, parent, content }]);
  const change = async (part: Partial<SavedRoleplay>) => {
    await store.saveAll([{ id: story.id, collection: "chat", parent: null, content: { ...saved(), ...part } }]);
  };
  const look = (isShared = false) => isStoryFromOthers(data, saved(), isShared);
  const marta = (store.items.get(who.Marta.character) as unknown as { content: Piece }).content;
  return { store, story, saved, put, change, look, marta };
}

test("a piece is somebody else's by its creator, its file or its mark", () => {
  const own = { creator: "", kept: {}, drafted_from_private: true, drafted_from_outside: false };
  expect(isFromOthers(own)).toBe(false);
  expect(isFromOthers({ ...own, creator: "Gull" })).toBe(true);
  expect(isFromOthers({ ...own, kept: { data: 1 } })).toBe(true);
  expect(isFromOthers({ ...own, drafted_from_outside: true })).toBe(true);
});

test("a story that the person made from their own things is their own", async () => {
  const { look } = await inn();
  expect(await look()).toBe(false);
  expect(await look(true)).toBe(true);
});

test("one thing by somebody else makes a story somebody else's, and so does what is gone", async () => {
  const about = { summary: "", picture: null, tags: [], creator: "", look_back: null, kept: {} };
  const [book, scene] = [crypto.randomUUID(), crypto.randomUUID()];
  {
    const { put, look, marta } = await inn();
    await put("character", { ...marta, creator: "Gull" });
    expect(await look()).toBe(true);
    await put("character", { ...marta, drafted_from_outside: true });
    expect(await look()).toBe(true);
    await put("character", marta);
    expect(await look()).toBe(false);
  }
  {
    const { put, change, look, marta } = await inn();
    await change({ books: [book] });
    expect(await look()).toBe(true);
    await put("lorebook", { id: book, name: "Cellar", ...about });
    expect(await look()).toBe(false);
    const rat = { ...marta, id: crypto.randomUUID(), voice: null, kind: { built_in: "rule" }, creator: "Gull" };
    await put("lore", rat, book);
    expect(await look()).toBe(true);
  }
  {
    const { put, change, look } = await inn();
    await change({ scene });
    expect(await look()).toBe(true);
    await put("scene", { id: scene, name: "The Inn", ...about, creator: "Gull" });
    expect(await look()).toBe(true);
    await put("scene", { id: scene, name: "The Inn", ...about });
    expect(await look()).toBe(false);
  }
});

test("where others played, or it came from a file or a link, it is not the person's own", async () => {
  for (const kind of ["player", "left"] as const) {
    const { change, look, saved } = await inn();
    await change({ personas: [...saved().personas, { id: crypto.randomUUID(), kind }] });
    expect(await look()).toBe(true);
  }
  const { store, story, look } = await inn();
  const message = [...store.items.values()].find(({ collection }) => collection === "message")!;
  const content = { ...(message as unknown as { content: SavedMessage }).content, present: "unknown" };
  await store.saveAll([{ id: message.id, collection: "message", parent: story.id, content }]);
  expect(await look()).toBe(true);
});

test("a version of its own with text by others counts, and so does one that does not open", async () => {
  const { store, story, look, marta } = await inn();
  await story.changeHere(marta.id, (now) => ({ ...now, creator: "", summary: "Here" }));
  expect(await look()).toBe(false);
  await story.changeHere(marta.id, (now) => ({ ...now, drafted_from_outside: true }));
  expect(await look()).toBe(true);
  const own = [...store.items.values()].find(({ collection }) => collection === "own")!;
  const { now } = (own as unknown as { content: OwnPiece }).content;
  expect("piece" in now && now.piece.drafted_from_outside).toBe(true);
});

test("a story with a version that does not open cannot be told, so it counts", async () => {
  const { store, story, look, marta } = await inn();
  await story.changeHere(marta.id, (now) => ({ ...now, creator: "", summary: "Here" }));
  const own = [...store.items.values()].find(({ collection }) => collection === "own")!;
  const { id, parent, synced } = own;
  store.items.set(id, { id, collection: "own", parent, synced, state: "damaged" });
  expect(await look()).toBe(true);
});

test("what somebody by another person said stays theirs once they are taken out of the story", async () => {
  const { store, story, put, change, saved, look, marta } = await inn();
  const cast = saved().cast.filter(({ piece }) => piece !== marta.id);
  const message = [...store.items.values()].find(({ collection }) => collection === "message")!;
  const { content } = message as unknown as { content: SavedMessage };
  const say = (part: Partial<SavedMessage>) =>
    store.saveAll([{ id: message.id, collection: "message", parent: story.id, content: { ...content, ...part } }]);
  await say({ from: { character: marta.id } });
  await change({ cast });
  expect(await look()).toBe(false);
  await put("character", { ...marta, creator: "Gull" });
  expect(await look()).toBe(true);
  // Their lorebook too.
  const book = crypto.randomUUID();
  await put("lorebook", { id: book, name: "Cellar", summary: "", picture: null, tags: [], creator: "Gull", look_back: null, kept: {} });
  await put("character", { ...marta, voice: { ...marta.voice!, books: [book] } });
  expect(await look()).toBe(true);
  // Whoever is gone from the collection may have been anybody's.
  await put("character", marta);
  await say({ from: { character: crypto.randomUUID() } });
  expect(await look()).toBe(true);
});
