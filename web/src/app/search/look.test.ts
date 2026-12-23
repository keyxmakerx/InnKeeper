import { expect, test } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { pretendData } from "../chat/testing";
import { goToMessage, openedFor } from "./going";
import { openStory, searchAll, searchIn, searchOne, type Step, type StoryFound, Unlocked } from "./look";
import { wordsIn } from "./words";

const DAY = Date.UTC(2026, 11, 1);

function message(id: string, after: string | null, text: string, more: Partial<SavedMessage> = {}) {
  const written = DAY + Number(id.replace(/\D/g, "")) * 1000;
  return {
    id, after, text, written, from: "narrator", name: "", hidden: false, stamp: null,
    present: { known: ["sam"] }, out_of_character: null, ...more,
  } as SavedMessage;
}
const stamp = (time: string) => ({ stamp: { time, place: "" }, by_hand: false });

async function shelf(stories: { story: Partial<SavedRoleplay>; messages: SavedMessage[] }[]) {
  const { store, data } = pretendData();
  await store.saveAll([
    { id: "marta", collection: "character", content: { name: "Marta Quill" } },
    { id: "sam", collection: "persona", content: { name: "Sam" } },
  ]);
  for (const { story, messages } of stories) {
    const saved = { cast: [{ piece: "marta" }], personas: [{ id: "sam" }], playing: "sam", stamps: "shown", ...story };
    await store.saveAll([
      { id: story.id, collection: "chat", content: saved },
      ...messages.map((one) => ({ id: one.id, collection: "message" as const, parent: story.id, content: one })),
    ]);
  }
  return { store, data };
}

async function all(data: Parameters<typeof searchAll>[0], typed: string) {
  const steps: Step[] = [];
  for await (const step of searchAll(data, wordsIn(typed))) steps.push(step);
  return { steps, found: steps.flatMap(({ found }): StoryFound[] => (found ? [found] : [])) };
}

const inn = {
  story: { id: "inn", name: "Snowed In", newest: "m3" },
  messages: [
    message("m1", null, "The key lies here.", { stamp: stamp("Day 1, dusk") }),
    message("m2", "m1", "I take the key.", { from: { persona: "sam" }, name: "Sam" }),
    message("m3", "m2", "“My key!”", { from: { character: "marta" }, name: "Marta", stamp: stamp("Day 2") }),
    message("m4", "m1", "The key breaks.", { from: { character: "marta" }, name: "" }),
    message("m5", "m4", "No more key.", { hidden: true }),
  ],
};

test("a hit says who, when and where it is, the newest first", async () => {
  const { data } = await shelf([inn]);
  const found = await searchOne(data, "inn", ["key"]);
  expect(found?.hits.map(({ message, who, when, where, hidden }) => [message, who, when, where, hidden])).toEqual([
    ["m5", "The narrator", "Day 1, dusk", "branch", true],
    ["m4", "Marta Quill", "Day 1, dusk", "version", false],
    ["m3", "Marta", "Day 2", "here", false],
    ["m2", "You", "Day 1, dusk", "here", false],
    ["m1", "The narrator", "Day 1, dusk", "here", false],
  ]);
});

test("a story that hides its time shows the date", async () => {
  const { data } = await shelf([{ ...inn, story: { ...inn.story, stamps: "background" } }]);
  const found = await searchOne(data, "inn", ["breaks"]);
  expect(found?.hits[0]!.when).toContain("2026");
});

test("all stories are searched, the one played last first, a few hits of each", async () => {
  const attic = {
    story: { id: "attic", name: "The attic", newest: "m90" },
    messages: [message("m90", null, "A key turns.")],
  };
  const cellar = {
    story: { id: "cellar", name: "Cellar", newest: "m80" },
    messages: [message("m80", null, "Nothing.")],
  };
  const { data } = await shelf([inn, cellar, attic]);
  const { steps, found } = await all(data, "key");
  expect(found.map(({ id, count, hits }) => [id, count, hits.length])).toEqual([
    ["attic", 1, 1],
    ["inn", 5, 3],
  ]);
  expect(steps.map(({ done, all }) => `${done}/${all}`)).toEqual(["1/3", "2/3", "3/3"]);
});

test("stories are found by their name and by who is in them", async () => {
  const { data } = await shelf([inn]);
  expect((await all(data, "snowed")).found).toMatchObject([{ id: "inn", people: [], count: 0 }]);
  expect((await all(data, "quill snowed")).found).toMatchObject([{ people: ["Marta Quill"] }]);
  // Two names are not one.
  expect((await all(data, '"snowed in marta"')).found).toEqual([]);
});

test("what is covered says only that something is there", async () => {
  const { data, store } = await shelf([inn]);
  const saved = (store.items.get("inn") as { content: SavedRoleplay }).content;
  const story = await openStory(data, saved);
  const covered = ({ id }: SavedMessage) => id === "m1";
  const found = searchIn(story, ["key"], { most: 9, nameOf: () => "Someone", covered });
  expect(found.covered).toBe(true);
  expect(found.count).toBe(4);
  // Neither its words nor its time come out of anything else.
  expect(JSON.stringify(found)).not.toMatch(/lies here|dusk|m1"/);
  expect(searchIn(story, ["lies"], { most: 9, nameOf: () => "", covered })).toEqual({ hits: [], count: 0, covered: true });
  expect(searchIn(story, ["breaks"], { most: 9, nameOf: () => "", covered }).covered).toBe(false);
});

test("a story that has the words only where they are covered is not found among all", async () => {
  const wren = [{ id: "sam", kind: "persona" }, { id: "wren", kind: "left" }] as SavedRoleplay["personas"];
  const attic = {
    story: { id: "attic", name: "The attic", newest: "m92", personas: wren },
    messages: [
      message("m90", null, "The lantern goes out.", { present: { known: ["wren"] }, stamp: stamp("Midnight") }),
      message("m91", "m90", "I hide the violin.", { from: { persona: "wren" }, name: "Wren", present: { known: ["wren"] } }),
      message("m92", "m91", "The lantern burns."),
    ],
  };
  const { data } = await shelf([attic]);
  expect(await all(data, "violin")).toMatchObject({ found: [], steps: [{ done: 1, partly: false }] });
  expect(await searchOne(data, "attic", ["violin"])).toMatchObject({ hits: [], count: 0 });
  const { found } = await all(data, "lantern");
  expect(found).toMatchObject([{ id: "attic", count: 1, hits: [{ message: "m92" }] }]);
  expect(JSON.stringify(found)).not.toMatch(/goes out|Midnight|Wren/);
});

test("whoever cannot go to another branch finds only what is on theirs", async () => {
  const { data, store } = await shelf([inn]);
  const story = await openStory(data, (store.items.get("inn") as { content: SavedRoleplay }).content);
  const covered = ({ id }: SavedMessage) => id === "m4";
  const found = searchIn(story, ["key"], { most: 9, nameOf: () => "", covered, onlyHere: true });
  expect(found.hits.map(({ message }) => message)).toEqual(["m3", "m2", "m1"]);
  expect(found).toMatchObject({ count: 3, covered: false });
});

test("what no longer opens is searched as it last was, and what is missing is told", async () => {
  const { data, store } = await shelf([inn]);
  const { content, ...rest } = store.items.get("m2") as { content: SavedMessage } & Record<string, unknown>;
  store.items.set("m2", { ...rest, state: "damaged", last: content } as never);
  expect((await searchOne(data, "inn", ["take"]))?.hits[0]).toMatchObject({ message: "m2", hidden: true });
  expect((await all(data, "take")).steps[0]!.partly).toBe(false);
  store.items.set("m2", { ...rest, state: "damaged" } as never);
  const { steps, found } = await all(data, "take");
  expect(found).toEqual([]);
  expect(steps[0]!.partly).toBe(true);
});

test("a deleted message is not found, and a story in a circle ends", async () => {
  const { data } = await shelf([
    { story: { id: "odd", name: "Odd", newest: "m1" }, messages: [message("m1", "m2", ""), message("m2", "m1", "A key")] },
  ]);
  expect((await searchOne(data, "odd", ["key"]))?.count).toBe(1);
});

test("where someone goes is told once, only to that story, and is not in the address", () => {
  goToMessage("inn", "m3");
  expect(location.hash).toBe("#/story/inn");
  expect(openedFor("inn")).toBe("m3");
  expect(openedFor("inn")).toBeUndefined();
  goToMessage("inn", "m3");
  expect(openedFor("attic")).toBeUndefined();
  expect(openedFor("inn")).toBeUndefined();
});

test("one more word needs no story to be unlocked again, unless it has changed", async () => {
  const { data, store } = await shelf([inn]);
  const unlocked = new Unlocked();
  let read = 0;
  const list = store.list;
  store.list = async (collection, parent) => {
    if (collection === "message") read++;
    return list(collection, parent);
  };
  const count = async (word: string) => (await searchOne(data, "inn", [word], unlocked))?.count;
  expect(await count("key")).toBe(5);
  expect(await count("breaks")).toBe(1);
  expect(read).toBe(1);
  await store.save({ id: "m6", collection: "message", parent: "inn", content: message("m6", "m3", "It breaks.") });
  unlocked.forget("inn");
  expect(await count("breaks")).toBe(2);
  expect(read).toBe(2);

  // A change while it is being read counts for the next time.
  unlocked.forget("inn");
  const reading = unlocked.read(data, "inn");
  unlocked.forget("inn");
  await reading;
  await count("breaks");
  expect(read).toBe(4);
  unlocked.clear();
  await count("breaks");
  expect(read).toBe(5);

  // Nor is anything kept that was still being read when the search ended.
  unlocked.clear();
  const late = unlocked.read(data, "inn");
  unlocked.clear();
  await late;
  await count("breaks");
  expect(read).toBe(7);
});

test("only so much is kept in memory", async () => {
  const { data } = await shelf([inn]);
  const unlocked = new Unlocked(20);
  const first = await unlocked.read(data, "inn");
  expect(await unlocked.read(data, "inn")).not.toBe(first);
});
