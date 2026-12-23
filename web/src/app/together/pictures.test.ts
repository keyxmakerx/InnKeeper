import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { ApiError, type Data } from "../data";
import { Story } from "../chat/story.svelte";
import { type Guest, openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const bytes = (text: string) => new TextEncoder().encode(text.padEnd(200, "."));
const text = (picture: Uint8Array) => new TextDecoder().decode(picture).replace(/\.+$/, "");

async function pieceOf(store: { list: Data["list"]; get: Data["get"] }, name: string, chat: string): Promise<Piece> {
  const story = await store.get<SavedRoleplay>(chat);
  if (story?.state !== "open") throw new Error("No story");
  const pieces = await Promise.all(story.content.cast.map(({ piece }) => store.get<Piece>(piece)));
  return pieces.flatMap((one) => (one?.state === "open" && one.content.name === name ? [one.content] : []))[0]!;
}
const meet = async ({ shared, store }: Awaited<ReturnType<typeof openInn>>) => {
  await shared.pull();
  await store.meet();
};
const shows = async ({ store }: Guest, id: string | null | undefined) => (id ? text(await store.loadPicture(id)) : id);
const newest = async (guest: Guest): Promise<SavedMessage> => {
  const chat = await guest.store.get<SavedRoleplay>(guest.store.id);
  const item = await guest.store.get<SavedMessage>(chat!.state === "open" ? chat!.content.newest! : "");
  return item!.state === "open" ? item!.content : Promise.reject(new Error("Not open"));
};

test("portraits of characters and players arrive, under ids of their own", async () => {
  const inn = await openInn();
  const marta = await pieceOf(inn.data, "Marta Quill", inn.own.id);
  const own = await inn.data.savePicture(marta.id, bytes("Marta Quill"));
  await inn.data.save({ id: marta.id, collection: "character", content: { ...marta, picture: own } });
  const tom = await inn.join("Tom", "from the beginning", bytes("Tom"));
  await meet(inn);
  const una = await inn.join("Una");
  await meet(inn);
  await tom.shared.pull();
  await una.shared.pull();

  for (const guest of [tom, una]) {
    const seen = await pieceOf(guest.store, "Marta Quill", guest.store.id);
    expect(await shows(guest, seen.picture)).toBe("Marta Quill");
    expect(seen.picture).not.toBe(own);
  }
  expect(await shows(una, (await pieceOf(una.store, "Tom", una.store.id)).picture)).toBe("Tom");
  // The host keeps one of their own.
  const toms = inn.book.now.people.find(({ name }) => name === "Tom")!;
  expect(text(inn.pictures.get(toms.persona!.picture!)!)).toBe("Tom");
  // The server has them locked only, and the key of the one that Tom brought stays inside.
  const stored = JSON.stringify([...inn.record.pictures.values()].map(({ blob }) => text(blob)));
  expect(stored).not.toMatch(/Marta|Tom/);
  // Una has no way to the one that is for the host alone.
  const alone = [...inn.record.pictures].find(([, { author }]) => author === tom.player)![0];
  await expect(una.server.getPicture({ story: inn.story, id: alone })).rejects.toThrow("not_found");
  // A second look sends nothing anew.
  const before = inn.record.seq;
  await meet(inn);
  expect(inn.record.seq).toBe(before);
});

test("a message's picture comes along without its description, and goes with it", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  const message = { ...inn.own.message({ from: "narrator", name: "", text: "Snow falls." }) };
  const picture = await inn.data.savePicture(message.id, bytes("Snow"));
  const shown = { ...message, picture: { picture, description: "A secret door in the snow" } };
  await inn.own.save([shown], (now) => ({ ...now, newest: shown.id }));
  await meet(inn);
  await tom.shared.pull();
  const seen = await newest(tom);
  expect(seen.text).toBe("Snow falls.");
  expect(seen.picture!.description).toBe("");
  expect(await shows(tom, seen.picture!.picture)).toBe("Snow");
  const isStored = () => inn.record.pictures.has(seen.picture!.picture);
  expect(isStored()).toBe(true);

  // Hidden again: nobody can fetch it any more, not even from the server.
  await inn.own.save([{ ...shown, hidden: true }]);
  await meet(inn);
  expect(isStored()).toBe(false);
});

test("a picture that the server has swapped is not shown", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom", "from the beginning", bytes("Tom"));
  await meet(inn);
  await tom.shared.pull();
  const { picture } = (await tom.store.cast.find(({ player }) => player === tom.player)!).cast;
  const kept = inn.record.pictures.get(picture!.id)!;
  inn.record.pictures.set(picture!.id, { ...kept, blob: kept.blob.map((byte, at) => (at === 150 ? byte ^ 1 : byte)) });
  await expect(tom.store.loadPicture(picture!.id)).rejects.toThrow("damaged");
});

test("one that broke off on its way is sent again", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom");
  const marta = await pieceOf(inn.data, "Marta Quill", inn.own.id);
  const own = await inn.data.savePicture(marta.id, bytes("Marta Quill"));
  // It is stored, and the answer is lost.
  inn.server.loses = "putPicture";
  await inn.data.save({ id: marta.id, collection: "character", content: { ...marta, picture: own } });
  await meet(inn);
  expect(inn.server.loses).toBeUndefined();
  await meet(inn);
  expect(inn.store.behind).toBeUndefined();
  await tom.shared.pull();
  expect(await shows(tom, (await pieceOf(tom.store, "Marta Quill", tom.store.id)).picture)).toBe("Marta Quill");
  expect(inn.record.pictures.size).toBe(1);
});

test("a portrait that does not arrive keeps nobody's messages away, and comes later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const inn = await openInn();
    const get = inn.shared.getPicture.bind(inn.shared);
    let end!: () => void;
    const tries = vi.spyOn(inn.shared, "getPicture");
    tries.mockImplementationOnce(() => new Promise((_, fail) => (end = () => fail(new ApiError("offline")))));
    const tom = await inn.join("Tom", "from the beginning", bytes("Tom"));
    await meet(inn);
    const toms = () => inn.book.now.people[0]!.persona!;
    expect(toms().picture).toBeNull();

    await tom.shared.pull();
    const story = new Story(tom.store as unknown as Data, tom.store.id);
    await story.open();
    const message = story.message({ from: { persona: story.saved!.playing }, name: "Tom", text: "Tom knocks." });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
    story.close();
    await meet(inn);
    const newest = await inn.data.list<SavedMessage>("message", inn.own.id);
    expect(newest.some((one) => one.state === "open" && one.content.text === "Tom knocks.")).toBe(true);

    end();
    await meet(inn);
    expect(tries).toHaveBeenCalledTimes(1);
    tries.mockImplementation(get);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await meet(inn);
      expect(toms().picture).not.toBeNull();
    });
    expect(tries).toHaveBeenCalledTimes(2);
    expect(text(inn.pictures.get(toms().picture!)!)).toBe("Tom");
  } finally {
    vi.useRealTimers();
  }
});
