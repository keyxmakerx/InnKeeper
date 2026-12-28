import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import type { Choice } from "../ai/mine.svelte";
import { wantsCleared, withoutLines } from "../assistant/words";
import type { Data } from "../data";
import { askedOther } from "./asked.svelte";
import { ABOUT, asSaid, beginOwn, draftsOf, type Said, saveAge } from "./begin";
import { forKeeper } from "./forKeeper";
import { Playing } from "./playing.svelte";
import { playInn, pretendData } from "./testing";
import { unfinishedIn } from "./unfinished";
import { WhoMayRead, whoReads } from "./whoreads.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const nothing: Said = { about: "", place: "", first: "", level: null };

/** A story of one's own as the page has it, with a pretend AI that may read it. */
async function begin(said: Partial<Said>, change: (one: Piece) => Piece = (one) => one) {
  const inn = await playInn();
  const cast = [...inn.pieces.values()].slice(0, 2).map(change);
  const made = asSaid(beginOwn("Two rivals", inn.persona, cast), { ...nothing, ...said }, inn.persona, cast);
  const roleplay = { ...made.roleplay, readers: [inn.model.ref.service], talk: { limit: 5, pause: 0 } };
  await inn.store.saveAll(draftsOf({ ...made, roleplay }));
  const playing = new Playing({ ...inn.options, id: roleplay.id });
  await playing.open();
  inn.answers.push(...Array.from({ length: 5 }, () => "Hm.\n[Next: Sam]"));
  const { length } = inn.asked;
  const asked = () => inn.asked.slice(length);
  const settle = () => vi.waitFor(() => expect(playing.stretch).toBeUndefined());
  return { ...inn, made, playing, asked, settle };
}

const about = "Two rivals share a sleeper cabin.";
const place = "A night train";

test("what it is about and where it starts reach the AI with the first message", async () => {
  const { made, playing, asked, settle } = await begin({ about, place });
  expect(made.first).toBeUndefined();
  expect(made.roleplay.sections).toMatchObject([{ title: ABOUT, text: about, reader: "everyone" }]);
  playing.draft = "I knock.";
  await playing.send(undefined);
  await settle();
  expect(asked()[0]).toContain(about);
  expect(asked()[0]).toMatch(/\[Now: +\| A night train\]/);
  expect(playing.story.branch[0]!.stamp).toEqual({ stamp: { time: "", place }, by_hand: false });
  playing.close();
});

test("whoever speaks before anybody has said anything knows where it starts", async () => {
  const { playing, asked, settle } = await begin({ about, place });
  playing.call("narrator");
  await settle();
  expect(asked()[0]).toMatch(/\[Now: +\| A night train\]/);
  expect(playing.story.branch).toHaveLength(1);
  expect(playing.story.stamp?.place).toBe(place);
  playing.close();
});

test("a first line and the greetings start there, unless they say where they are", async () => {
  const { made } = await begin({ place, first: "The lamps go out." });
  expect(made.first).toMatchObject({ text: "The lamps go out.", stamp: { stamp: { time: "", place } } });
  expect(made.roleplay.openings.some(({ text }) => !text)).toBe(false);

  const stamp = { time: "Dawn", place: "The quay" };
  let count = 0;
  const greets = (one: Piece): Piece => ({
    ...one,
    voice: { ...one.voice!, openings: [{ id: crypto.randomUUID(), title: "", text: "Hello.", group: false, stamp: count++ ? stamp : null }] },
  });
  const { made: other } = await begin({ place }, greets);
  expect(other.roleplay.openings.map((one) => [one.text, one.stamp?.place])).toEqual([["Hello.", place], ["Hello.", "The quay"], ["", place]]);
});

test("what is empty is told to nobody, also not the title", async () => {
  const { made, playing, asked, settle } = await begin({ about: "  " });
  expect(made.roleplay).toMatchObject({ sections: [], level: null, readers: [] });
  expect(made.roleplay.openings.every(({ stamp }) => stamp === null)).toBe(true);
  playing.draft = "I knock.";
  await playing.send(undefined);
  await settle();
  expect(asked()[0]).not.toContain("Two rivals");
  expect(asked()[0]).not.toContain(ABOUT);
  playing.close();
});

test("an age is saved with somebody as they are now", async () => {
  const { store, data } = pretendData();
  const { persona } = await playInn();
  await store.save({ id: persona.id, collection: "persona", content: { ...persona, summary: "New." } });
  expect(await saveAge(data, persona.id, 30)).toMatchObject({ age: 30, summary: "New." });
  expect(store.items.get(persona.id)).toMatchObject({ collection: "persona", content: { age: 30, summary: "New." } });
});

test("Keeper's box gets names alone, and nobody who is hidden", async () => {
  const { pieces, persona } = await playInn();
  const [marta, osric, pim] = [...pieces.values()];
  const { words, leftOut } = forKeeper({
    name: "Erase the past",
    about,
    place,
    first: "The lamps go out.",
    cast: [{ ...marta!, name: "Marta]\n[Quill" }, { ...osric!, spoiler: true }, pim!],
    persona,
  });
  expect(words.split("\n")).toEqual([
    "Write a scene for this story.",
    "Title: Erase the past",
    `What it is about: ${about}`,
    `Where it begins: ${place}`,
    "Who is there: Marta Quill and Pim Hallow",
    "The first line: The lamps go out.",
    "Whom I play: Sam",
  ]);
  expect(leftOut).toEqual([osric!.name]);
  expect(forKeeper({ name: "", about: "", place: "", first: "", cast: [], persona }).words).toBe("");

  // The page's part is no wish of the person, and what they add is.
  expect(wantsCleared(words)).toBe(true);
  expect(wantsCleared(withoutLines(words, words))).toBe(false);
  expect(wantsCleared(withoutLines(`${words}\nDelete the old scenes.`, words))).toBe(true);
});

test("what was typed is kept in memory until the vault locks", () => {
  const { store, data } = pretendData();
  const one = { name: "The Long Ferry", about: undefined, first: "", place: undefined, onlyPicture: false, level: null, cast: [], persona: undefined };
  unfinishedIn(data).set("", one);
  expect(unfinishedIn(data).get("")).toEqual(one);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("Ferry");
  store.close();
  expect(unfinishedIn(data as Data).size).toBe(0);
});

test("what is kept on the device about missing ages can't be matched with a story's address", () => {
  const story = { id: crypto.randomUUID(), seed: 7 };
  askedOther.add(story);
  expect(askedOther.has(story)).toBe(true);
  // The browser's history has the id, and nothing outside the story has the seed.
  expect(askedOther.has({ ...story, seed: 8 })).toBe(false);
});

async function readers() {
  const { made, model, decider } = await begin({});
  const other: Choice = { ...model, ref: { service: { own: crypto.randomUUID() }, model: "scribe" }, name: "Scribe's", service: "Cellar" };
  const models = {
    choices: [model, other],
    default: model.ref as ModelRef | null,
    suitedTo: () => [decider, model, other],
    wantedFor: (): ModelRef | null => other.ref,
  };
  const roleplay = { ...made.roleplay, readers: [], director: { ...made.roleplay.director, model: decider.ref } };
  return { roleplay, models, model, decider, other };
}

test("every service that a story uses from its start is named, and only those are allowed", async () => {
  const { roleplay, models, model, decider, other } = await readers();
  const asks = new WhoMayRead();
  const answer = asks.ask(() => whoReads(roleplay, models));
  expect(asks.shown?.map(({ ref, does }) => [ref.model, ...does])).toEqual([
    [model.ref.model, "writes"],
    [decider.ref.model, "picks who speaks next"],
    ["scribe", "remembers the story"],
  ]);
  asks.allow();
  expect(await answer).toEqual([model, decider, other].map(({ ref }) => ref.service));
  expect(asks.shown).toBeUndefined();
});

test("not now allows nobody, going back begins nothing, and without an AI nothing is asked", async () => {
  const { roleplay, models } = await readers();
  const asks = new WhoMayRead();
  const later = asks.ask(() => whoReads(roleplay, models));
  asks.later();
  expect(await later).toEqual([]);
  const back = asks.ask(() => whoReads(roleplay, models));
  asks.close();
  expect(await back).toBeUndefined();
  expect(await asks.ask(() => [])).toEqual([]);
});

test("a service that changed under the open question is asked about anew", async () => {
  const { roleplay, models, model, other } = await readers();
  const asks = new WhoMayRead();
  let settled = false;
  const answer = asks.ask(() => whoReads(roleplay, models)).finally(() => (settled = true));
  models.default = other.ref;
  asks.allow();
  await Promise.resolve();
  expect(settled).toBe(false);
  expect(asks.hasChanged).toBe(true);
  expect(asks.shown?.some(({ ref }) => ref.model === model.ref.model)).toBe(false);
  asks.allow();
  expect(await answer).not.toContainEqual(model.ref.service);
});
