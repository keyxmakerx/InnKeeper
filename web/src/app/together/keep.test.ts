import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { isCovered } from "../chat/groups";
import { newPersona } from "../characters/personas";
import { beginOwn } from "../chat/begin";
import { playAs } from "../chat/personas";
import { pretendData } from "../chat/testing";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { keepCopy, takeBack } from "./keep";
import { type Guest, openInn, reads } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

test("a copy reads the same and names nothing of the shared story", async () => {
  const inn = await openInn();
  const tom = await inn.join("Tom", "from the beginning", new TextEncoder().encode("Tom".padEnd(200)));
  const una = await inn.join("Una");
  const settle = async (...guests: Guest[]) => {
    for (let round = 0; round < 2; round++) {
      await inn.shared.pull();
      await inn.store.meet();
      for (const { shared } of guests) await shared.pull();
    }
  };
  await settle(tom, una);
  const say = async ({ store }: Guest, text: string) => {
    const story = new Story(store as unknown as Data, store.id);
    await story.open();
    const message = story.message({ from: { persona: story.saved!.playing }, name: story.persona!.name, text });
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  };
  await say(tom, "Evening.");
  await settle(tom, una);
  // Una is away while the narrator tells something.
  const host = new Story(inn.store as unknown as Data, inn.own.id);
  await host.open();
  const whisper = host.message({ from: "narrator", name: "", text: "A floorboard creaks behind Tom." });
  const present = { known: host.saved!.cast.filter(({ piece }) => piece !== inn.book.now.people[1]!.persona!.id).map(({ piece }) => piece) };
  await host.save([{ ...whisper, present }], (now) => ({ ...now, newest: whisper.id }));
  await settle(tom, una);

  const chat = await una.store.get<SavedRoleplay>(una.store.id);
  const shown = chat!.state === "open" ? chat!.content : undefined;
  const said = await reads(una.store, shown!);
  expect(said.slice(-2)).toEqual(["Tom: Evening.", "narrator: A floorboard creaks behind Tom."]);

  const { data, store: own, pictures } = una.own;
  const persona = una.book.now.persona;
  await data.save({ id: persona.id, collection: "persona", content: persona });
  const before = new Set(own.items.keys());
  // Somebody's app can say of anything that it came with the app.
  const get = una.store.get.bind(una.store);
  una.store.get = (async (id: string) => {
    const one = await get<object>(id);
    return one?.state === "open" && id !== una.store.id ? { ...one, content: { ...one.content, shipped: true } } : one;
  }) as typeof una.store.get;
  const { story, lost } = await keepCopy(data, una.store, persona);
  expect(lost).toBe(0);
  const made = [...own.items.values()].filter(({ id }) => !before.has(id));
  const copy = own.items.get(story) as { content: SavedRoleplay } | undefined;
  expect(await reads(data, copy!.content)).toEqual(said);
  expect(copy!.content).toMatchObject({ playing: persona.id, readers: [], name: shown!.name });

  // Nobody can say from it which shared story it was, or who anybody was there.
  const there = new Set((JSON.stringify([shown, await una.store.list("message", una.store.id), una.store.cast, inn.server.sent, inn.book.now, una.book.now]).match(UUID) ?? []));
  const people = made.flatMap((one) => (one.collection === "character" && one.state === "open" ? [one.content as Piece] : []));
  expect(people.length > 0 && people.every((one) => one.for_story)).toBe(true);
  expect(people.some((one) => one.shipped)).toBe(false);
  const written = JSON.stringify(made);
  expect((written.match(UUID) ?? []).filter((id) => there.has(id) && id !== persona.id)).toEqual([]);
  expect(written).not.toMatch(/signing|receiving|"hash"|"key"/);

  // Covered for Una there, and here.
  const last = own.items.get(copy!.content.newest!) as { content: SavedMessage } | undefined;
  expect(last!.content.present).not.toBe("unknown");
  expect(JSON.stringify(last!.content.present)).not.toContain(persona.id);
  const toms = made.find(({ state, ...one }) => state === "open" && (one as { content: Piece }).content.name === "Tom") as { content: Piece } | undefined;
  expect(new TextDecoder().decode(pictures.get(toms!.content.picture!)).trim()).toBe("Tom");
  // He stands by until Una has an AI play him.
  expect(copy!.content.personas.find(({ id }) => id === toms!.content.id)?.kind).toBe("left");
  // Nor does what Tom's player wrote count as what Una enjoys, also once she plays him.
  expect(copy!.content.taste).toBe(false);
  expect(copy!.content.cast.find(({ piece }) => piece === toms!.content.id)?.muted).toBe(true);
  // What Una missed stays covered, until she plays him.
  expect(isCovered(copy!.content)(last!.content)).toBe(true);
  expect(isCovered(playAs(copy!.content, toms!.content.id))(last!.content)).toBe(false);
});

test("a persona that somebody brought never says that it came with the app", async () => {
  const { data } = pretendData();
  const story = beginOwn("Inn", newPersona("Sam", ""), []);
  await data.save({ id: story.id, collection: "chat", content: story });
  const persona = { ...newPersona("Una", ""), shipped: true };
  await takeBack(data, { id: crypto.randomUUID(), now: { chat: story.id, people: [{ persona, portrait: null }] } } as never);
  const [una] = await data.list<Piece>("character");
  expect(una).toMatchObject({ content: { name: "Una", for_story: true } });
  expect(una).not.toHaveProperty("content.shipped");
});
