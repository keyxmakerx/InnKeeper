import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import { initSync } from "../../wasm/inn_wasm";
import { draft, find, storiesIn } from "../library/publish";
import { type Chosen, gather, put } from "../share/gather";
import { wishFor } from "./encounters";
import { addEvents, eventsIn } from "./happens";
import { playInn } from "./testing";
import { thingsWaiting } from "./waiting";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

type Inn = Awaited<ReturnType<typeof playInn>>;
const WISH = "A pedlar with a brass telescope asks for a bed.";
const SECRET = "Osric is a duke in hiding.";

/** Everything that a friend gets, and everything that readers of the library get. */
async function given({ data, story }: Inn) {
  const all = await gather(data, "story", story.id);
  const books = all.books.map(({ book }) => book.id);
  const chosen: Chosen = {
    books,
    ties: [],
    messages: true,
    without_my_name: true,
    note: true,
    instructions: true,
    explicit: false,
    adults_in_messages: false,
  };
  const holdings = { characters: [], scenes: [], kinds: [], books: [], stories: await storiesIn(data) };
  const own = find({ kind: "story", id: story.id }, holdings);
  if (own?.kind !== "story") throw new Error("not found");
  const ticked = own.here?.books.map(({ book }) => book.id) ?? [];
  return {
    sent: JSON.stringify(put(all, chosen)),
    published: JSON.stringify(draft(own, holdings, ticked, {}).story),
    waiting: [all.waiting, own.waiting ?? 0],
    books: [books.length, ticked.length],
  };
}
const begin = ({ playing, story }: Inn, event: Piece) =>
  addEvents(playing, story.branch.at(-1)!, [{ event: event.id, change: "started" }]);
const eventWith = ({ story }: Inn, text: string) => eventsIn(story).find(({ sections }) => sections.some((one) => one.text === text))!;

test("a wish that waits stays behind, and an event in a lorebook goes along", async () => {
  const inn = await playInn();
  const before = await given(inn);
  expect(before.waiting).toEqual([0, 0]);
  await wishFor(inn.story, WISH, "soon");
  const { sent, published, waiting } = await given(inn);
  for (const one of [sent, published]) {
    expect(one).not.toContain("pedlar");
    // Covered as well, but whoever wrote the scene wants it there.
    expect(one).toContain("the great lamp in the gable has gone out");
  }
  expect(waiting).toEqual([1, 1]);
  // It is still in the story itself.
  expect(eventWith(inn, WISH)).toBeDefined();
});

test("a lorebook that held nothing but wishes stays behind too", async () => {
  const inn = await playInn();
  const { books } = await given(inn);
  await wishFor(inn.story, WISH, "soon");
  await wishFor(inn.story, "It snows.", "later");
  const now = await given(inn);
  expect(now.waiting).toEqual([2, 2]);
  expect(now.books[0]).toBe(books[0]);
});

test("a secret stays behind as an event and with the one whose it is", async () => {
  const inn = await playInn();
  await wishFor(inn.story, SECRET, "soon", inn.who.Osric.character);
  const { sent, published, waiting } = await given(inn);
  expect(sent + published).not.toContain("duke");
  expect(sent).toContain("Osric");
  expect(waiting).toEqual([1, 1]);
  expect(JSON.stringify(inn.story.pieces.get(inn.who.Osric.character))).toContain(SECRET);
});

test("what has begun goes along, because it was told", async () => {
  const inn = await playInn();
  await wishFor(inn.story, WISH, "soon");
  await wishFor(inn.story, SECRET, "soon", inn.who.Osric.character);
  await begin(inn, eventWith(inn, WISH));
  const one = await given(inn);
  expect(one.waiting).toEqual([1, 1]);
  expect(one.sent).toContain("pedlar");
  expect(one.published).toContain("pedlar");
  expect(one.sent + one.published).not.toContain("duke");
  await begin(inn, eventWith(inn, SECRET));
  const both = await given(inn);
  expect(both.waiting).toEqual([0, 0]);
  expect(both.sent).toContain(SECRET);
  // Once no AI may read it, nothing is left of that event to give.
  const { piece } = eventWith(inn, SECRET).plan!.reveals!;
  await inn.story.changeHere(piece, (now) => ({ ...now, sections: now.sections.map((one) => (one.text === SECRET ? { ...one, reader: "nobody" as const } : one)) }));
  const closed = await given(inn);
  expect(closed.waiting).toEqual([0, 0]);
  expect(closed.sent + closed.published).not.toContain("A secret\",\"sections\":[]");
  expect(closed.published).not.toContain("duke");
});

test("only the number is said", () => {
  expect([1, 2].map(thingsWaiting)).toEqual(["1 thing that has not happened yet", "2 things that have not happened yet"]);
});
