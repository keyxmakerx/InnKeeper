import { expect, test } from "vitest";
import type { CataloguePage } from "../../protocol/CataloguePage";
import { isSeen, type Seen } from "../../ui/library";
import { common, EMPTY, follow, search, START } from "./catalogue";
import { entry } from "./testing";

/** Answers as the server would, and keeps what it was asked. */
function server(pages: Record<number, CataloguePage>) {
  const asked: number[] = [];
  const catalogue = async (since: number) => {
    asked.push(since);
    return pages[since]!;
  };
  return { asked, catalogue };
}

test("the catalogue comes in pages, and then only what changed", async () => {
  const api = server({
    0: { entries: [entry("a"), entry("b")], gone: [], next: 2, latest: 3 },
    2: { entries: [entry("c")], gone: [], next: null, latest: 3 },
    3: { entries: [entry("a", { revision: 2 })], gone: ["b"], next: null, latest: 5 },
  });
  const first = await follow(api, EMPTY);
  expect([...first.entries.keys()]).toEqual(["a", "b", "c"]);
  const second = await follow(api, first);
  expect([...second.entries.keys()]).toEqual(["c", "a"]);
  expect(second.entries.get("a")?.revision).toBe(2);
  expect(second.latest).toBe(5);
  expect(api.asked).toEqual([0, 2, 3]);
  // What was known before stays as it was.
  expect(first.entries.size).toBe(3);
});

test("a server that went back to a backup is asked for everything again", async () => {
  const api = server({
    0: { entries: [entry("a")], gone: [], next: null, latest: 1 },
    9: { entries: [], gone: [], next: null, latest: 1 },
  });
  const known = { entries: new Map([["lost", entry("lost")]]), latest: 9 };
  expect([...(await follow(api, known)).entries.keys()]).toEqual(["a"]);
});

test("a server that sends the same page for ever is not followed for ever", async () => {
  const api = server({ 0: { entries: [], gone: [], next: 0, latest: 1 } });
  await expect(follow(api, EMPTY)).rejects.toThrow();
});

test("everyone starts with neither NSFW nor Edge, and turns them on one by one", () => {
  const all = [entry("s"), entry("n", { level: "nsfw" }), entry("e", { level: "edge", themes: ["dread"] })];
  const seen = (choices: Partial<Seen>) =>
    all.filter((one) => isSeen(one, { ...START, ...choices })).map(({ id }) => id);
  expect(seen({})).toEqual(["s"]);
  expect(seen({ nsfw: true })).toEqual(["s", "n"]);
  expect(seen({ edge: true })).toEqual(["s", "e"]);
  expect(seen({ nsfw: true, edge: true, hidden: ["dread"] })).toEqual(["s", "n"]);
  expect(isSeen(entry("x", { level: "worse" as "edge" }), { ...START, nsfw: true, edge: true })).toBe(false);
});

test("a hidden theme also hides items that have the word as a tag", () => {
  expect(isSeen(entry("a", { tags: ["spiders"] }), { ...START, hidden: ["spiders"] })).toBe(false);
});

test("every word is searched for, in names, makers, tags and themes", () => {
  const all = [
    entry("a", { name: "Wren", tags: ["cosy"] }),
    entry("b", { name: "Osric", summary: "Keeps a cosy inn" }),
    entry("c", { name: "Cosy corner", kind: "scene" }),
  ];
  const find = { kind: "character", words: "", order: "newest" } as const;
  const ids = (more: object) => search(all, { ...find, ...more }).map(({ id }) => id);
  expect(ids({})).toEqual(["b", "a"]);
  expect(ids({ order: "name" })).toEqual(["b", "a"]);
  expect(ids({ words: "COSY" })).toEqual(["b", "a"]);
  expect(ids({ words: "cosy inn" })).toEqual(["b"]);
  // A tag is only what a creator gave it.
  expect(ids({ tag: "cosy" })).toEqual(["a"]);
  expect(ids({ words: "ada wren" })).toEqual(["a"]);
  expect(ids({ kind: "all", words: "cosy" })).toEqual(["c", "b", "a"]);
  expect(common([["b", "a"], ["b"], ["c"]])).toEqual(["b", "a", "c"]);
});
