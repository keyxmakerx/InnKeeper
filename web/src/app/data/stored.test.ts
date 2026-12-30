// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import vectors from "../../../../crates/inn-vault/tests/vectors.json";
import { Names } from "../account/security/names.svelte";
import { Models } from "../ai/mine.svelte";
import { ownKey, Uses } from "../ai/uses.svelte";
import { Voices } from "../aloud/voices.svelte";
import type { KeptTalk } from "../assistant/kept";
import { Talk } from "../assistant/talk.svelte";
import { modelsOf, Store } from "../assistant/testing";
import { readPlaces, savePlace } from "../chat/shelf";
import { ownId } from "../chat/sources";
import { readNotes, saveChoices, saveFollow, saveLink } from "../library/notes";
import { bookmarks } from "../together/book";
import { readLevels, saveLevel } from "../levels/levels.svelte";
import { Taste } from "../taste/taste.svelte";
import { Tired } from "../tired/tired.svelte";
import { newRecoveryCode, createVault, type Place, toBase64 } from "../vault";
import { initSync } from "../../wasm/inn_wasm";
import type { Collection } from "../../protocol/Collection";
import type { Data, Draft, Item } from "./index";
import { hashOf, isAboutOldKeys, OldVaults } from "./old";
import first from "./stored/0.1.0.json";
import third from "./stored/0.1.0-beta.3.json";
import fourth from "./stored/0.1.0-beta.4.json";
import fifth from "./stored/0.1.0-beta.5.json";
import sixth from "./stored/0.1.0-beta.6.json";
import notAgain from "./stored/0.1.0-beta.8-not-again.json";

// The kinds of records that only the page knows. What people have stored has to open
// in every later version, so never edit the files in `stored`: something new goes into a
// file of its own beside them. `crates/inn-engine/tests/stored.rs` has the other kinds.

const stored = [...first, ...third, ...fourth, ...fifth, ...sixth, ...notAgain];
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const contentOf = (number: number) => stored.find((one) => one.id === id(number))!.content;

/** The parts of the store that readers use, holding what these versions wrote. */
function store() {
  const all = new Map<string, Item>(
    stored.map((one) => [one.id, { ...one, parent: null, synced: true, state: "open" } as Item]),
  );
  const data = {
    problem: null,
    list: async (collection: string) =>
      structuredClone([...all.values()].filter((one) => one.collection === collection)),
    get: async (id: string) => structuredClone(all.get(id)),
    save: async ({ id = crypto.randomUUID(), collection, content }: Draft) => {
      all.set(id, { id, collection, parent: null, synced: true, state: "open", content });
      return id;
    },
    subscribe: () => () => {},
    idFor: async (what: string) => (({ levels: id(200), not_again: id(210) })[what] ?? crypto.randomUUID()),
  } as unknown as Data;
  const now = (number: number) => {
    const item = all.get(id(number));
    return item?.state === "open" ? item.content : undefined;
  };
  return { data, now };
}

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("AI services and what was chosen for them", async () => {
  vi.stubGlobal("fetch", async () => Response.json([]));
  const { data, now } = store();
  const models = new Models(data);
  await vi.waitFor(() => expect(models.ready).toBe(true));
  expect(models.services).toEqual([{ ...contentOf(1), id: id(1) }]);
  expect(models.default?.model).toBe("made-up-model");
  expect(models.keeper).toBeNull();
  models.setDefault(models.default);
  await vi.waitFor(() => expect(now(2)).not.toBe(contentOf(2)));
  expect(now(2)).toEqual(contentOf(2));
  models.close();
});

test("names of devices, voices, and where a story stands", async () => {
  const { data, now } = store();
  const names = new Names(data);
  await names.set(id(20), {});
  expect(now(3)).toEqual(contentOf(3));

  const voices = new Voices(data);
  await voices.loaded;
  expect(voices.soundOf("device", "narrator")).toEqual({ voice: "a voice", pace: 1.2 });
  expect(voices.readsNew(id(30))).toBe(true);
  voices.setWhole(true);
  await vi.waitFor(() => expect(now(4)).not.toBe(contentOf(4)));
  expect(now(4)).toEqual(contentOf(4));

  const place = (await readPlaces(data)).get(id(30))!;
  expect(place).toEqual({ pinned: true, folder: "Harbour", archived: true });
  await savePlace(data, id(30), place);
  expect(now(5)).toEqual(contentOf(5));
});

test("what the library remembers, and how often an AI was used", async () => {
  const { data, now } = store();
  const { choices, links, taken, follows } = await readNotes(data);
  expect({ about: "library_item", ...links[0] }).toEqual(contentOf(7));
  expect({ about: "library_copy", ...taken[0] }).toEqual(contentOf(8));
  await saveChoices(data, choices);
  await saveLink(data, links[0]!);
  expect(now(6)).toEqual(contentOf(6));
  expect(now(7)).toEqual(contentOf(7));
  expect(follows).toEqual([{ creator: id(81), seen: new Map([[id(82), 3], [id(83), 1]]) }]);
  await saveFollow(data, follows[0]!);
  expect(now(80)).toEqual(contentOf(80));

  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) });
  const uses = new Uses(data);
  await vi.waitFor(() => expect(uses.of(ownKey(id(1))).at(-1)?.count).toBe(3));
  uses.close();
});

test("what the user enjoys in stories", async () => {
  const { data, now } = store();
  const taste = new Taste(data);
  await taste.loaded;
  taste.setNotices(true);
  await vi.waitFor(() => expect(now(13)).not.toBe(contentOf(13)));
  expect(now(13)).toEqual(contentOf(13));
  taste.close();
});

test("what the user wants in stories of a level", async () => {
  const { data, now } = store();
  const { sfw, nsfw, edge } = await readLevels(data);
  expect({ about: "levels", form: 1, sfw, nsfw, edge }).toEqual(contentOf(200));
  await saveLevel(data, "sfw", sfw);
  expect(now(200)).not.toBe(contentOf(200));
  expect(now(200)).toEqual(contentOf(200));
});

test("words that nobody may open with any more", async () => {
  const { data, now } = store();
  const tired = new Tired(data);
  await tired.loaded;
  expect(tired.phrases).toEqual((contentOf(210) as { phrases: string[] }).phrases);
  tired.remove("Not on it");
  await vi.waitFor(() => expect(now(210)).not.toBe(contentOf(210)));
  expect(now(210)).toEqual(contentOf(210));
  tired.close();
});

test("one's place in a story with others", async () => {
  const { data, now } = store();
  const [host, player] = await bookmarks(data);
  expect(host!.now).toEqual(contentOf(11));
  expect(player!.now).toEqual(contentOf(12));
  await host!.remember({ seen: null, story_keys: [] });
  expect(now(11)).toEqual(contentOf(11));
});

test("a conversation with Keeper goes on with its drafts, and is saved as it was", async () => {
  const all = new Store();
  for (const { id, collection, content } of structuredClone(fifth)) all.put(collection as Collection, { ...content, id });
  const before = contentOf(100) as unknown as KeptTalk;
  const talk = new Talk({ data: all.data, models: modelsOf([]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
  await talk.loaded;
  expect(talk.said.map(({ from, text }) => ({ from, text }))).toEqual(before.said.map(({ from, text }) => ({ from, text })));
  expect(talk.said.flatMap(({ drafts }) => drafts.map(({ ref }) => ref))).toEqual(before.drafts.map(({ ref }) => ref));

  // One decision more, so that it is saved again.
  const pell = talk.drafts.byRef("draft-6")!;
  const [name, line, age] = before.drafts[5]!.fields;
  talk.drafts.throwAway(pell, age!.id);
  await talk.keep();
  const saved = (await all.get(id(100)))!;
  const { at, ...now } = (saved.state === "open" ? saved.content : {}) as KeptTalk;
  expect(at).toBeGreaterThan(before.at);
  const drafts = before.drafts.with(5, { ...before.drafts[5]!, fields: [name!, line!], decided: [{ what: "age", title: "", state: "gone" }] });
  expect(now).toEqual({ ...before, id: id(100), at: undefined, drafts });
  talk.close();
});

test("the key of an earlier vault, and the list of what it may open", async () => {
  const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16));
  const { unlocker } = await newRecoveryCode();
  const old = new OldVaults((await createVault([unlocker])).vault);
  const { vault, vaultKey } = vectors;
  const record = vectors.records[0]!;
  const blob = toBase64(bytes(record.blob));
  const hash = "UqUWDzqzd6grEFyMfJpkUqfe0XKzrw5QGUoTbG+EcNQ=";
  expect(await hashOf(blob)).toBe(hash);
  const key = { about: "old key", vault, key: toBase64(bytes(vaultKey)) };
  const list = { about: "old key records", vault, records: [[record.id, hash]] };
  for (const content of [key, list]) {
    if (!isAboutOldKeys(content)) throw new Error("not known any more");
    await old.learn(crypto.randomUUID(), content);
  }
  const opened = await old.read(record as unknown as Place, blob, false);
  expect(new TextDecoder().decode(opened)).toBe(record.text);
});

test("two devices make the same id for a story's own version of a piece", async () => {
  const [first, above] = vectors.ids;
  const [chat, message] = vectors.records;
  const idFor = async (what: string) => vectors.ids.find((one) => one.what === what)?.id ?? "";
  expect(await ownId({ idFor }, chat!.id, message!.id)).toBe(first!.id);
  expect(await ownId({ idFor }, chat!.id, message!.id, vectors.method)).toBe(above!.id);
});
