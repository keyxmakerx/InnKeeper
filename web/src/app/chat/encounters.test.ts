import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { lengthForEvents } from "../../engine";
import { askForShort } from "../../engine/own";
import { initSync } from "../../wasm/inn_wasm";
import { Things } from "../assistant/things";
import { comesSomeTime, isOnlyHere, nameFor, takeOut, WHEN, whenOf, wishFor } from "./encounters";
import Events from "./Events.svelte";
import { eventsIn, whatHappened } from "./happens";
import { sceneOf, storyOf } from "./scene";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
type Inn = Awaited<ReturnType<typeof playInn>>;
const WISH = "A pedlar with a brass telescope asks for a bed.";
const wishes = ({ story }: Inn) => eventsIn(story).filter(comesSomeTime);
async function say({ playing }: Inn, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(2000);
  await sent;
  await later(200);
}

test("a wish is an event of this story alone, with the person's own words", async () => {
  const inn = await playInn();
  const before = new Set(inn.store.items.keys());
  await wishFor(inn.story, `  ${WISH} `, "soon");
  const [wish] = wishes(inn);
  expect(wish).toMatchObject({ name: WISH, spoiler: false, usage: { always: false } });
  expect(wish!.sections.map(({ text, reader }) => [text, reader])).toEqual([[WISH, "narrator"]]);
  const since = lengthForEvents(storyOf(inn.story.moment(inn.story.saved!.newest)!, 0));
  expect(since).toBeGreaterThan(0);
  expect(wish!.plan).toEqual({
    starts: [{ sometime: { since, from: 10, until: 25 } }],
    lasts: 14,
    outcomes: [],
    again: "never",
  });
  expect(whenOf(wish!)).toBe("soon");
  const made = [...inn.store.items.values()].filter(({ id }) => !before.has(id));
  expect(made.map(({ collection, parent }) => [collection, parent])).toEqual([["own", inn.story.id]]);
  // It was wished for in the story as a whole, so going back does not lose it.
  await inn.story.rewind(inn.story.branch[0]!.id);
  expect(wishes(inn)).toHaveLength(1);
});

test("without a narrator whoever speaks may read a wish", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: "none" } }));
  await wishFor(inn.story, WISH, "some");
  expect(wishes(inn)[0]!.sections[0]!.reader).toBe("everyone");
});

test("nothing but spaces is no wish", async () => {
  const inn = await playInn();
  await wishFor(inn.story, "  \n ", "some");
  expect(wishes(inn)).toEqual([]);
});

test("a wish typed over several lines is kept as one", async () => {
  const inn = await playInn();
  await wishFor(inn.story, "Somebody turns up.\n\n They want\tmoney. ", "some");
  expect(wishes(inn)[0]!.sections.map(({ text }) => text)).toEqual(["Somebody turns up. They want money."]);
});

test("the name is short and ends with a whole word", () => {
  expect(nameFor(" Somebody\n turns up. ")).toBe("Somebody turns up.");
  const name = nameFor("An old friend of my father turns up at the door and wants to be paid back.");
  expect(name).toBe("An old friend of my father turns up at the door and wants…");
  expect(nameFor("x".repeat(80))).toBe(`${"x".repeat(60)}…`);
});

test("no AI is told of a wish that waits, and the narrator is once it begins", async () => {
  const inn = await playInn(Array.from({ length: 60 }, () => "Hm.\n[Next: Sam]"));
  await inn.direct({ marks: false });
  await wishFor(inn.story, WISH, "soon");
  // Its words come up in the talk, which brings in other lore.
  await say(inn, "Is there a bed for a guest?");
  await say(inn, "Who is at the door?");
  const stories = () => inn.story.moment(inn.story.saved!.newest)!;
  const told = () =>
    JSON.stringify([inn.asked, inn.read, inn.remembering, inn.noticing, inn.directing, inn.loreAsked, inn.questions]);
  expect(inn.asked.length).toBeGreaterThan(0);
  expect(inn.directing.length).toBeGreaterThan(0);
  expect(told()).not.toMatch(/pedlar|telescope/);
  for (const voice of ["narrator", "outside", inn.who.Marta] as const) {
    expect(JSON.stringify(sceneOf(stories(), voice, 1))).not.toMatch(/pedlar|telescope/);
  }
  // The Scribe shortens what is long and used.
  expect(JSON.stringify(askForShort(storyOf(stories(), 0), [...inn.story.own]) ?? null)).not.toMatch(/pedlar/);
  // Keeper finds nothing of it, in no list.
  const things = new Things(inn.data, () => undefined);
  await things.ready();
  expect(things.list().length).toBeGreaterThan(0);
  expect(JSON.stringify(things.list())).not.toMatch(/pedlar|telescope/);

  const begun = () => inn.story.branch.some(({ events }) => events.some(({ event }) => event === wishes(inn)[0]!.id));
  for (let n = 0; n < 45 && !begun(); n++) {
    expect(told()).not.toMatch(/pedlar|telescope/);
    await say(inn, "Hm.");
  }
  expect(begun()).toBe(true);
  // Not even now does the chat say that it was this.
  expect(inn.story.branch.map((one) => whatHappened(inn.story, one)).filter(Boolean)).toEqual([]);
  await say(inn, "Hm.");
  expect(JSON.stringify(sceneOf(stories(), "narrator", 1))).toContain(WISH);
  expect(JSON.stringify(sceneOf(stories(), inn.who.Marta, 1))).not.toContain(WISH);
});

test("one is written, taken out and brought back on the page", async () => {
  const inn = await playInn();
  const target = document.createElement("div");
  document.body.append(target);
  const page = mount(Events, { target, props: { playing: inn.playing } });
  const settle = async () => {
    flushSync();
    await later(50);
    await vi.waitFor(() => expect(target.querySelector("[aria-busy=true]")).toBeNull());
    flushSync();
  };
  const button = (label: string) => [...target.querySelectorAll("button")].find((one) => one.textContent?.includes(label));
  const press = async (label: string) => {
    button(label)!.click();
    await settle();
  };
  const isThere = (yes: boolean) => vi.waitFor(() => expect(wishes(inn)).toHaveLength(yes ? 1 : 0));
  try {
    flushSync();
    expect(button("Leave it to the story")!.disabled).toBe(true);
    const box = target.querySelector("textarea")!;
    box.value = WISH;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(target.textContent).toContain("between 25 and 80 messages from now");
    await press("Leave it to the story");
    await isThere(true);
    await settle();
    expect(box.value).toBe("");
    expect(target.textContent).toContain(WISH);
    expect(target.textContent).toContain("Comes by itself, some time");

    const [first] = wishes(inn);
    expect(isOnlyHere(inn.story, first!)).toBe(true);
    await press(WISH);
    await press("Take it out");
    await isThere(false);
    await settle();
    await press("Undo");
    await isThere(true);
    expect(wishes(inn)[0]!.plan).toEqual(first!.plan);

    // Once it runs there is nothing left to take out.
    await settle();
    if (!button("Begin now")) await press(WISH);
    await press("Begin now");
    await vi.waitFor(() => { flushSync(); expect(target.textContent).toContain("Happening now"); });
    expect(button("Take it out")).toBeUndefined();
  } finally {
    await unmount(page);
    target.remove();
  }
});

test("only a wish of this story can be taken out", async () => {
  const inn = await playInn();
  for (const piece of eventsIn(inn.story)) expect(isOnlyHere(inn.story, piece)).toBe(false);
  await wishFor(inn.story, WISH, "later");
  const [wish] = wishes(inn);
  expect(whenOf(wish!)).toBe("later");
  expect(WHEN.later.from).toBe(80);
  const back = await takeOut(inn.story, wish!);
  expect(wishes(inn)).toEqual([]);
  await back();
  expect(wishes(inn)).toHaveLength(1);
});
