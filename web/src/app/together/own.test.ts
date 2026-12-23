import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { OwnPiece } from "../../protocol/OwnPiece";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { takeMarkOff } from "../characters/drafted";
import { saveAge } from "../chat/change";
import type { Story } from "../chat/story.svelte";
import { HostStore } from "./host";
import { asIs, sit } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

/** An AI found out that one is the other. */
function same(story: Story, piece: string, other: string): OwnPiece {
  const { id: message, revision } = story.branch.at(-1)!;
  return {
    id: crypto.randomUUID(),
    piece,
    what: "character",
    book: null,
    now: { same_as: other },
    own_picture: false,
    from: message,
    turn: 0,
    change: crypto.randomUUID(),
    written: Date.now(),
    by: "ai",
    state: "holds",
    did: "joined",
    because: [{ message, revision }],
    original: null,
    gone: [],
  };
}

test("the others get everybody as they are in this story, and never the original", async () => {
  const { host, who, say, opened, data, settle } = await sit();
  const { Marta } = who;
  await host.changeHere(Marta.character, (now) => ({ ...now, name: "Marta the Grey", summary: "Runs the ferry now." }));
  await say("Who is on the ferry?");
  expect(opened()).toContain("Marta the Grey");
  expect(opened()).toContain("Runs the ferry now.");
  // The original belongs to other stories.
  const item = await data.get<Piece>(Marta.character);
  if (item?.state !== "open") throw new Error("Marta is gone");
  await data.save({ id: item.id, collection: "character", content: { ...item.content, summary: "Sleeps under the stairs." } });
  await settle();
  expect(opened()).not.toContain("under the stairs");
});

test("names are filled in before anything leaves, and a note for nobody stays", async () => {
  const { host, who, say, opened, settle, record } = await sit();
  const section = (text: string) => ({ id: crypto.randomUUID(), title: "Now{{// HUSH}}", text, reader: "everyone" as const, locked: false, place: null, shows: null });
  const text = "{{user}} came in out of the {{random::snow::rain::hail::fog}}.{{// HUSH}}";
  await host.changeHere(who.Marta.character, (now) => ({ ...now, summary: "{{char}} knows {{user}}.{{// HUSH}}", sections: [section(text)] }));
  await host.save([], (now) => ({ ...now, sections: [section(text), section("{{// HUSH}}")] }));
  await say("Good evening.");
  expect(opened()).toMatch(/Sam came in out of the (snow|rain|hail|fog)\./);
  expect(opened()).toContain("Marta Quill knows Sam.");
  expect(opened()).not.toMatch(/HUSH|\{\{/);
  // Chance does not fall anew each time that something is sent.
  const { seq } = record;
  await settle();
  expect(record.seq).toBe(seq);
});

test("while a change does not open, the others get nothing new until the host goes on without it", async () => {
  const { host, say, texts, store, settle, data } = await sit();
  const id = crypto.randomUUID();
  const list = data.list.bind(data);
  vi.spyOn(data, "list").mockImplementation(async (...where) => [
    ...(await list(...where)),
    ...(where[0] === "own" ? [{ id, collection: "own", parent: host.id, synced: true, state: "damaged" } as never] : []),
  ]);
  await host.open();
  expect(host.unsure).toBe(true);
  await say("Can you hear me?");
  expect(store.behind).toBe("unsure");
  expect(await texts()).not.toContain("Can you hear me?");
  store.goOnWithout(host.goOnWithout());
  await settle();
  expect(store.behind).toBeUndefined();
  expect(await texts()).toContain("Can you hear me?");
});

test("one who turned out to be another is only that one for the others", async () => {
  const { host, who, say, opened, cast, shared, store, settle } = await sit();
  const { Osric, Pim } = who;
  for (const { character } of [Osric, Pim]) await store.reveal(character, true);
  const pim = host.pieces.get(Pim.character)!.name;
  await say("Good evening.", { from: Pim, name: pim });
  expect(cast()).toContain(pim);
  await host.writeOwn([same(host, Pim.character, Osric.character)]);
  await settle();
  await say("So it was you.");
  expect(store.behind).toBeUndefined();
  expect(cast()).toContain(host.pieces.get(Osric.character)!.name);
  expect(cast()).not.toContain(pim);
  expect(opened()).not.toContain(await shared.idOf(`cast/${Pim.character}`));
});

test("out of sight under one name is out of sight under both", async () => {
  const { host, who, cast, store, settle, say, items } = await sit();
  const { Osric, Pim } = who;
  await store.reveal(Osric.character, false);
  await store.reveal(Pim.character, true);
  await settle();
  expect(store.known).toContain(Pim.character);
  await host.writeOwn([same(host, Pim.character, Osric.character)]);
  await settle();
  expect(store.behind).toBeUndefined();
  expect(store.known).not.toContain(Osric.character);
  expect(cast()).not.toContain(host.pieces.get(Osric.character)!.name);

  // That record no longer opens, and what it said is still known here.
  const [version] = host.own;
  items.set(version!.id, { id: version!.id, collection: "own", parent: host.id, synced: true, state: "damaged", last: version });
  await host.open();
  expect(host.unsure).toBe(true);
  await say("Who is behind the curtain?");
  expect(store.behind).toBe("unsure");
  expect(cast()).not.toContain("Osric Vane");
});

test("nobody is named before it is known who is who", async () => {
  const { data, book, shared } = await sit();
  const describe = () => ({ name: "Attic", local: true });
  const fresh = new HostStore({ data, book, shared, describe, plays: () => false, draw: asIs });
  expect(book.now.known.met).not.toEqual([]);
  expect(fresh.known).toEqual([]);
  await fresh.people();
  expect(fresh.known).not.toEqual([]);
  fresh.close();
});

test("whoever does not open has no age that counts", async () => {
  const { host, who, store, data, items } = await sit();
  const { Marta } = who;
  await store.reveal(Marta.character, true);
  await host.changeHere(Marta.character, (now) => ({ ...now, age: 16 }));
  await saveAge(data, undefined, Marta.character, 40);
  const [version] = host.own;
  items.set(version!.id, { id: version!.id, collection: "own", parent: host.id, synced: true, state: "damaged", last: version });
  expect(await store.withoutAge()).toContain("Marta Quill");
});

test("the youngest age counts, and is written down for the story as well", async () => {
  const { host, who, store, data } = await sit();
  const { Marta } = who;
  await store.reveal(Marta.character, true);
  await saveAge(data, host.id, Marta.character, 40);
  await host.changeHere(Marta.character, (now) => ({ ...now, age: 17 }));
  const { name } = host.pieces.get(Marta.character)!;
  expect(await store.withoutAge()).toContain(name);
  await saveAge(data, host.id, Marta.character, 41);
  expect(await store.withoutAge()).not.toContain(name);
});

test("what was written here after something private is read over here", async () => {
  const { host, who, store, data, say, opened } = await sit();
  const { Marta } = who;
  await store.reveal(Marta.character, true);
  await host.changeHere(Marta.character, (now) => ({ ...now, summary: "Knows about the letter.", drafted_from_private: true }));
  await say("Anybody there?");
  expect(store.behind).toBe("private");
  expect(opened()).not.toContain("letter");
  const [marked] = await store.unread();
  expect(await takeMarkOff(data, { ...marked!, content: { ...marked!.content, summary: "Something else." } })).toBe(false);
  expect(await takeMarkOff(data, marked!)).toBe(true);
  await say("Hello?");
  expect(store.behind).toBeUndefined();
  expect(opened()).toContain("letter");
});
