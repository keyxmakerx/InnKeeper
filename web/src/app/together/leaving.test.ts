import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import { takeMarkOff } from "../characters/drafted";
import { Story } from "../chat/story.svelte";
import type { Data } from "../data";
import { type Guest, openInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** What leaves the host's browser, with Tom at the table. */
async function sit(before?: Parameters<typeof openInn>[1]) {
  const inn = await openInn([], before);
  const tom = await inn.join("Tom");
  const host = new Story(inn.store as unknown as Data, inn.own.id);
  await host.open();
  const settle = async (guest: Guest = tom) => {
    for (let round = 0; round < 3; round++) {
      await inn.shared.pull();
      await inn.store.meet();
      await guest.shared.pull();
    }
    await vi.waitFor(() => expect(host.state).toBe("open"));
    await new Promise((done) => setTimeout(done));
  };
  await settle();
  const say = async (text: string, more: Partial<SavedMessage> = {}) => {
    const message = host.message({ from: { persona: host.saved!.playing }, name: host.persona!.name, text, ...more });
    await host.save([message], (now) => ({ ...now, newest: message.id }));
    await settle();
    return message;
  };
  const texts = async (guest: Guest = tom) => {
    const story = new Story(guest.store as unknown as Data, guest.store.id);
    await story.open();
    return story.branch.map(({ text }) => text);
  };
  const cast = (guest: Guest = tom) => guest.store.cast.map((one) => one.cast.name);
  /** All that Tom's browser could open. */
  const opened = (guest: Guest = tom) => JSON.stringify((["story", "cast", "message", "notes", "ledger"] as const).map((kind) => guest.shared.all(kind)));
  const sent = () => inn.server.sent.filter(({ account, call }) => account === "host" && call === "write").length;
  await say("Evening.");
  return { ...inn, inn, tom, host, settle, say, texts, cast, opened, sent };
}

const narrated = (known: string[]): Partial<SavedMessage> => ({ from: "narrator", name: "", present: { known } });

test("somebody who is not shown yet is nowhere, until they speak in front of a persona", async () => {
  const { store, host, who, say, cast, opened, book, texts, settle } = await sit();
  await store.reveal(who.Osric.character, false);
  await settle();
  const everybody = host.saved!.cast.filter(({ place }) => place === "stage").map(({ piece }) => piece);
  await say("A board creaks behind the curtain.", { ...narrated(everybody) });
  expect(await texts()).toContain("A board creaks behind the curtain.");
  expect(cast()).not.toContain("Osric Vane");
  const osric = host.pieces.get(who.Osric.character)!.name;
  expect(opened()).not.toContain(osric);
  expect(store.known).not.toContain(who.Osric.character);
  await say("Nobody move.", { from: who.Osric, name: osric, present: { known: everybody } });
  expect(book.now.known.unseen).toEqual([]);
  expect(cast()).toContain(osric);
  expect((await texts()).at(-1)).toBe("Nobody move.");
});

test("what has left stays as it left, also when the host edits it later", async () => {
  const { store, host, who, say, opened, tom, sent, shared, settle } = await sit();
  await store.reveal(who.Osric.character, false);
  await settle();
  const everybody = host.saved!.cast.filter(({ place }) => place === "stage").map(({ piece }) => piece);
  const creak = await say("A board creaks.", narrated(everybody));
  const id = await shared.idOf(`message/${creak.id}`);
  const before = structuredClone(tom.shared.get(id)!.content) as { notes: unknown };
  await store.reveal(who.Osric.character, true);
  await settle();
  const osric = await shared.idOf(`cast/${who.Osric.character}`);
  expect(opened()).toContain(osric);
  expect(tom.shared.get(id)!.content).toEqual(before);
  const count = sent();
  await store.meet();
  expect(sent()).toBe(count);
  await host.edit(creak.id, "A board creaks twice.");
  await settle();
  expect(tom.shared.get(id)!.content).toEqual({ ...before, text: "A board creaks twice.", written_by: expect.anything() });
});

test("a scene without any persona stays, if somebody in it is not known, and never comes in later", async () => {
  const { host, who, say, texts, store, book, settle } = await sit();
  await store.reveal(who.Pim.character, false);
  await settle();
  const pim = host.pieces.get(who.Pim.character)!.name;
  const alone = await say("At last they are gone.", { from: who.Pim, name: pim, present: { known: [who.Pim.character] } });
  expect(await texts()).not.toContain("At last they are gone.");
  await store.reveal(who.Pim.character, true);
  await say("Who is there?");
  expect(await texts()).not.toContain("At last they are gone.");
  expect(book.now.stays).toContain(alone.id);
});

test("whatever was said out of character before the opening stays, also if all else goes along", async () => {
  const { texts } = await sit(async (own) => {
    const from = { persona: own.saved!.playing };
    const first = own.message({ from, name: "Sam", text: "The snow is deep." });
    await own.save([first], (now) => ({ ...now, newest: first.id }));
    const aside = own.message({ from, name: "Sam", text: "I had a bad day, be gentle.", out_of_character: { reader: "everyone", standing: false } });
    await own.save([aside], (now) => ({ ...now, newest: aside.id }));
    return {};
  });
  expect(await texts()).toEqual(expect.arrayContaining(["The snow is deep.", "Evening."]));
  expect(await texts()).not.toContain("I had a bad day, be gentle.");
});

test("after a new key everything but the messages is there again, and old words can still be taken away", async () => {
  const { tom, inn, host, settle, texts, cast, desk } = await sit();
  const una = await inn.join("Una", "from here on");
  const people = cast();
  await desk.takeOut(una.player);
  await settle();
  expect(cast()).toEqual(expect.arrayContaining(people));
  expect(tom.shared.seat.story_keys).toHaveLength(3);
  const old = host.branch.find(({ text }) => text === "Evening.")!;
  expect(await texts()).toContain("Evening.");
  await host.delete(old);
  await settle();
  expect(await texts()).not.toContain("Evening.");
  expect(tom.store.troubles).toEqual([]);
});

test("a new device of the host's writes nothing a second time", async () => {
  const { inn, sent, settle, data, book, shared, vault, server } = await sit();
  const { HostStore } = await import("./host");
  const { Shared } = await import("./shared");
  await settle();
  const count = sent();
  const again = await Shared.open(server.as("host"), book.now, vault, book.remember);
  await again.pull();
  const store = new HostStore({ data, book, shared: again, describe: () => ({ name: "Attic", local: true }), plays: () => true });
  await store.meet();
  expect(store.behind).toBeUndefined();
  expect(sent()).toBe(count);
  expect(again.messages().map(({ id }) => id)).toEqual(shared.messages().map(({ id }) => id));
  expect(inn.store.behind).toBeUndefined();
});

test("the host can share a scene that stayed, as long as nothing came after it", async () => {
  const { host, who, say, texts, cast, store, settle, book } = await sit();
  await store.reveal(who.Pim.character, false);
  await settle();
  expect(store.alone).toEqual([]);
  const pim = host.pieces.get(who.Pim.character)!.name;
  const by = { from: who.Pim, name: pim, present: { known: [who.Pim.character] } };
  await say("At last they are gone.", by);
  await say("Now, the cellar.", by);
  await say("The AI's own thoughts.", { from: "outside", name: "", out_of_character: { reader: { only: "outside" }, standing: false } });
  expect(store.alone.map(({ text }) => text)).toEqual(["At last they are gone.", "Now, the cellar.", "The AI's own thoughts."]);
  expect(cast()).not.toContain(pim);
  await store.shareAlone();
  await settle();
  expect((await texts()).slice(-3)).toEqual(["At last they are gone.", "Now, the cellar.", "The AI's own thoughts."]);
  expect(cast()).toContain(pim);
  expect(store.alone).toEqual([]);

  await store.reveal(who.Osric.character, false);
  await say("Hidden for now.", { ...by, from: who.Osric, name: "Osric Vane", present: { known: [who.Osric.character] } });
  expect(store.alone).toHaveLength(1);
  await say("Who is there?");
  expect(store.alone).toEqual([]);
  expect(book.now.stays).toHaveLength(1);
  expect(await texts()).not.toContain("Hidden for now.");
});

test("what the assistant wrote after reading something private waits until the host has read it over", async () => {
  const { data, host, who, say, texts, cast, store, settle, opened } = await sit();
  const { Osric } = who;
  await store.reveal(Osric.character, false);
  await settle();
  const osric = host.pieces.get(Osric.character)!;
  await data.save({ id: osric.id, collection: "character", content: { ...osric, summary: "Knows about the letter.", drafted_from_private: true } });
  // As long as nobody knows of him, he holds up nothing.
  await say("Good night.");
  expect((await texts()).at(-1)).toBe("Good night.");
  await store.reveal(Osric.character, true);
  await say("Who is that?");
  expect(store.behind).toBe("private");
  expect(await texts()).not.toContain("Who is that?");
  expect(opened()).not.toContain("letter");
  const [marked] = await store.unread();
  expect(await takeMarkOff(data, marked!)).toBe(true);
  await settle();
  expect(store.behind).toBeUndefined();
  expect((await texts()).at(-1)).toBe("Who is that?");
  expect(cast()).toContain(osric.name);
  expect(opened()).not.toContain("drafted_from_private");
});
