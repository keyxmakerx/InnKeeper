import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { EventStep } from "../../protocol/EventStep";
import type { Piece } from "../../protocol/Piece";
import type { Plan } from "../../protocol/Plan";
import { planned } from "../assistant/events";
import { initSync } from "../../wasm/inn_wasm";
import Events from "./Events.svelte";
import { addEvents, calledFor, plannedIn, spokenToAway, todayIn, whatHappened } from "./happens";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
type Inn = Awaited<ReturnType<typeof playInn>>;
const OVER = "The bridge is mended";
const THAW = { id: "0197a000-0000-7000-8000-000000000001", outcome: "0197a000-0000-7000-8000-000000000002" };

/** The inn with one event more, in a lorebook that is there already. */
async function withEvent(answers: string[], starts: Plan<string>["starts"], what: Partial<Piece> = {}) {
  const inn = await playInn(answers);
  await addEvent(inn, starts, what);
  return inn;
}
async function addEvent(inn: Inn, starts: Plan<string>["starts"], what: Partial<Piece> = {}) {
  const { story } = inn;
  const [book] = story.books;
  const like = [...inn.pieces.values()][0]!;
  const plan: Plan<string> = {
    starts,
    lasts: null,
    outcomes: [{ id: THAW.outcome, point: OVER, watched: true, fact: "", unnoticed: false }],
    again: "never",
  };
  const event = { ...like, id: THAW.id, name: "The flood", voice: null, summary: "", spoiler: false, plan, ...what };
  await inn.store.saveAll([{ id: event.id, collection: "lore", parent: book!.book.id, content: event }]);
  await vi.waitFor(() => expect(JSON.stringify(story.books)).toContain("The flood"));
}
async function say({ playing }: Inn, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(2000);
  await sent;
  await later(200);
}
const steps = ({ story }: Inn): EventStep[][] =>
  story.branch.map(({ events }) => events.filter(({ event }) => event === THAW.id).map(({ change }) => change));
const words = (word: string): Plan<string>["starts"] => [
  {
    words: {
      any: [word],
      also: [],
      also_rule: "all",
      exact_case: false,
      whole_words: true,
      patterns: false,
      look_back: 1,
    },
  },
];

test("an event begins with the message that says its word, and going back undoes it", async () => {
  const inn = await withEvent(["Aye.\n[Next: Sam]", "Hm.\n[Next: Sam]"], words("flood"));
  await say(inn, "Hello.");
  expect(steps(inn).flat()).toEqual([]);
  await say(inn, "Is that the flood?");
  // The narrator tells of it, and then somebody answers.
  expect(steps(inn).at(-3)).toEqual(["started"]);
  expect(steps(inn).flat()).toHaveLength(1);
  await inn.story.rewind(inn.story.branch[0]!.id);
  expect(steps(inn).flat()).toEqual([]);
});

test("a word in a reply counts too", async () => {
  const inn = await withEvent(["The flood is here!\n[Next: Sam]"], words("flood"));
  await say(inn, "Hello.");
  expect(steps(inn).at(-1)).toEqual(["started"]);
});

test("the scene director notices what is watched for, and how it ended is remembered", async () => {
  const start = { reached: { point: "The river rises", watched: true } } as Plan<string>["starts"][number];
  const inn = await withEvent(["Water!\n[Next: Sam]", "Done.\n[Next: Sam]"], [start]);
  await inn.direct({ marks: false });
  const HAPPENED = "Has this happened by the end of the last message: ";
  inn.directions.push({ [`${HAPPENED}The river rises`]: true });
  await say(inn, "The river comes over the step.");
  expect(inn.directing[0]!.asks.at(-1)).toBe(`${HAPPENED}The river rises?`);
  expect(steps(inn).flat()).toEqual(["started"]);

  inn.directions.length = 0;
  inn.directions.push({ [`${HAPPENED}${OVER}`]: true });
  await say(inn, "The last plank is in place.");
  await vi.waitFor(() => expect(steps(inn).flat()).toHaveLength(2));
  expect(steps(inn).flat()[1]).toEqual({ ended: { outcome: THAW.outcome } });
  const remembered = () => JSON.stringify([...inn.store.items.values()].filter((one) => one.collection === "memory"));
  await vi.waitFor(() => expect(remembered()).toContain(OVER));
});

test("the page begins and ends an event by hand, and keeps a surprise", async () => {
  const inn = await withEvent([], [], { spoiler: true });
  const target = document.createElement("div");
  document.body.append(target);
  const before = plannedIn(inn.story);
  const page = mount(Events, { target, props: { playing: inn.playing } });
  const press = async (label: string) => {
    flushSync();
    const buttons = [...target.querySelectorAll("button")];
    buttons.find((one) => one.textContent?.includes(label))!.click();
    await later(50);
    flushSync();
  };
  try {
    flushSync();
    expect(target.textContent).toContain("Has not begun");
    await press("A surprise (3)");
    expect(target.textContent).not.toContain("The flood");
    await press("Show it anyway");
    expect(target.textContent).toContain("The flood");
    await press("Begin now");
    expect(target.textContent).toContain("Happening now");
    await press("It ends");
    expect(target.textContent).toContain(`Over: ${OVER}`);
    expect(steps(inn).at(-1)).toEqual(["started", { ended: { outcome: THAW.outcome } }]);
    // Only what can still come counts as planned.
    expect(plannedIn(inn.story)).toBe(before - 1);
  } finally {
    await unmount(page);
    target.remove();
  }
});

const onDay = (day: number): Plan<string>["starts"] => [{ at_time: { day, time: { part: "evening" } } }];
const at = (time: string) => `[Now: ${time} | The common room]\nThe fire cracks.\n[Next: Sam]`;

test("an event begins at its time in the story, and the page says when that is", async () => {
  const inn = await withEvent([at("Day 1, noon"), at("The next day, dusk")], onDay(2));
  const target = document.createElement("div");
  const page = mount(Events, { target, props: { playing: inn.playing } });
  try {
    await say(inn, "Hello.");
    flushSync();
    expect(steps(inn).flat()).toEqual([]);
    expect(target.textContent).toContain("Planned for day 2, evening");
    expect(target.textContent).toContain("In the story it is day 1, noon.");
    await say(inn, "I wait.");
    flushSync();
    expect(steps(inn).at(-1)).toEqual(["started"]);
    expect(target.textContent).toContain("Happening now");
  } finally {
    await unmount(page);
  }
});

test("a day that is over begins nothing, and the page says so", async () => {
  const inn = await playInn([at("Day 5, noon"), at("Day 5, noon")]);
  await say(inn, "Hello.");
  await addEvent(inn, onDay(3));
  await say(inn, "Anybody here?");
  expect(todayIn(inn.story.momentNow)).toEqual({ day: 5, part: "noon" });
  const target = document.createElement("div");
  const page = mount(Events, { target, props: { playing: inn.playing } });
  flushSync();
  expect(steps(inn).flat()).toEqual([]);
  expect(target.textContent).toContain("Has not begun, and day 3 is over");
  await unmount(page);
});

test("a second tap changes nothing", async () => {
  const inn = await withEvent([], []);
  const message = inn.story.branch.at(-1)!;
  const change = [{ event: THAW.id, change: "started" as const }];
  const both = [addEvents(inn.playing, message, change), addEvents(inn.playing, message, change)];
  expect(await Promise.all(both)).toEqual([true, false]);
  expect(steps(inn).flat()).toEqual(["started"]);
  expect(whatHappened(inn.story, inn.story.branch.at(-1)!)).toBe("“The flood” begins.");
});

test("whoever is away and is named can be brought in", async () => {
  const inn = await playInn(["Aye.\n[Next: Sam]"]);
  const id = inn.who.Osric.character;
  await inn.story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === id ? { ...one, place: "away" } : one)),
  }));
  expect(calledFor(inn.story)).toEqual([]);
  inn.answers[0] = "Ask Osric.\n[Next: Sam]";
  await say(inn, "Who knows the way?");
  expect(calledFor(inn.story)).toEqual([{ id, isNamed: true, isSpokenTo: false }]);
  await inn.story.bring(id);
  expect(calledFor(inn.story)).toEqual([]);
});

test("a word of somebody's lore is not their name", async () => {
  const inn = await playInn();
  const { character: id } = inn.who.Osric;
  const osric = inn.pieces.get(id)!;
  await inn.store.save({ id, collection: "character", content: { ...osric, usage: { ...osric.usage, words: { ...osric.usage.words, any: ["chessboard"] } } } });
  await inn.story.save([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (one.piece === id ? { ...one, place: "away" } : one)),
  }));
  inn.answers[0] = "A chessboard stands in the corner.\n[Next: Sam]";
  await say(inn, "I look around.");
  expect(calledFor(inn.story)).toEqual([{ id, isNamed: false, isSpokenTo: false }]);
  expect(spokenToAway(inn.story)).toEqual([]);
  await say(inn, "Is that a chessboard?");
  expect(spokenToAway(inn.story)).toEqual([]);
});

/** The inn with Osric somewhere else. */
async function withoutOsric(answers: string[]) {
  const inn = await playInn(answers);
  const id = inn.who.Osric.character;
  const place = (place: "stage" | "away") =>
    inn.story.save([], (now) => ({ ...now, cast: now.cast.map((one) => (one.piece === id ? { ...one, place } : one)) }));
  await place("away");
  return { ...inn, id, place };
}

test("whoever the user speaks to while they are away can be brought in, until the user writes on", async () => {
  const inn = await withoutOsric(["Nobody answers.\n[Next: Sam]", "Hm.\n[Next: Sam]"]);
  await say(inn, '"Osric, come here!"');
  expect(spokenToAway(inn.story)).toEqual([inn.id]);
  await inn.story.bring(inn.id);
  expect(spokenToAway(inn.story)).toEqual([]);
  await inn.place("away");
  await say(inn, "I wait.");
  expect(spokenToAway(inn.story)).toEqual([]);
});

test("whoever is only talked about was not called, whoever says their name", async () => {
  const inn = await withoutOsric(["Osric would know.\n[Next: Sam]"]);
  await say(inn, "I saw Osric at the harbour.");
  expect(calledFor(inn.story)).toEqual([{ id: inn.id, isNamed: true, isSpokenTo: false }]);
  expect(spokenToAway(inn.story)).toEqual([]);
});

test("a goodbye does not call back whoever has left with it", async () => {
  const inn = await withoutOsric(["Osric nods and leaves.\n[Next: Sam]"]);
  await inn.place("stage");
  await say(inn, '"Good night, Osric!"');
  await inn.place("away");
  expect(spokenToAway(inn.story)).toEqual([]);
});

test("the two events that Keeper writes with a scene start one after the other, and nobody presses anything", async () => {
  const SECOND = "0197a000-0000-7000-8000-000000000003";
  const inn = await playInn(["Aye.\n[Next: Sam]"]);
  const like = [...inn.pieces.values()][0]!;
  const open: Plan<string> = { starts: [], lasts: null, outcomes: [], again: "never" };
  const event = { ...like, name: "The bell", voice: null, summary: "", spoiler: true, plan: open };
  const parent = inn.story.books[0]!.book.id;
  await inn.store.saveAll([
    { id: THAW.id, collection: "lore", parent, content: planned({ ...event, id: THAW.id }, undefined) },
    { id: SECOND, collection: "lore", parent, content: planned({ ...event, id: SECOND, name: "The boat" }, THAW.id) },
  ]);
  await vi.waitFor(() => expect(JSON.stringify(inn.story.books)).toContain("The boat"));
  /** After how many messages each step came. */
  const seen = () => inn.story.branch.flatMap(({ events }, at) => events.flatMap(({ event, change }) => (event === THAW.id || event === SECOND ? [[event === THAW.id ? "bell" : "boat", change, at + 1] as const] : [])));
  for (let n = 0; n < 5; n++) await say(inn, "Hm.");
  expect(seen()).toEqual([]);
  for (let n = 0; n < 12; n++) await say(inn, "Hm.");
  // Unless the person looked they are spoilers, so the chat names neither.
  expect(inn.story.branch.map((one) => whatHappened(inn.story, one)).filter(Boolean)).toEqual([]);
  const [starts, ends, next] = seen();
  expect(starts).toEqual(["bell", "started", 12]);
  expect(ends).toEqual(["bell", { ended: { outcome: null } }, 26]);
  // Once the first is over, and not before.
  expect(next).toEqual(["boat", "started", 26]);
});
