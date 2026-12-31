import { expect, test } from "vitest";
import type { Knowers } from "../../engine/types/Knowers";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import type { ShownVersion } from "../../engine/types/ShownVersion";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { MemoryPage, undoNews } from "./view";

type Loose = Partial<Omit<ShownVersion, "wording">> & { text: string; knows?: Knowers };

const version = ({ text, knows = { only: ["mara", "ilse", "you"] }, ...rest }: Loose): ShownVersion => ({
  run: "r1",
  written: null,
  kind: "item",
  wording: { title: "Key", text, about: ["Key"], pieces: [], keywords: ["key"], known_by: knows },
  messages: ["m1"],
  stamps: [],
  claimed: [],
  edited: false,
  undone: false,
  adds: false,
  doubtful: false,
  withheld: false,
  ...rest,
});
const memory = (versions: ShownVersion[], rest: Partial<ShownMemory> = {}): ShownMemory => ({
  id: "key",
  pinned: false,
  locked: false,
  unreadable: false,
  condensed: false,
  side: false,
  lasting: false,
  untold: [],
  versions,
  held: [],
  ...rest,
});
const branch = Array.from({ length: 40 }, (_, at) => ({
  id: `m${at}`,
  text: `Words of ${at}.`,
  hidden: false,
  stamp: at === 20 ? { stamp: { time: "Day 2", place: "The mill" }, by_hand: false } : null,
})) as unknown as SavedMessage[];
const page = (memories: ShownMemory[], messages = branch) =>
  new MemoryPage({ memories, branch: messages, cast: ["mara", "ilse"], personas: ["you"] });
const texts = (lines: { text: string }[]) => lines.map(({ text }) => text);

test("everyone sees the wording they know", () => {
  const known = page([
    memory([
      version({ text: "It is lost." }),
      version({ text: "Mara found it.", run: "r2", knows: { only: ["mara"] } }),
    ]),
  ]);
  expect(texts(known.facts())).toEqual(["Mara found it."]);
  expect(texts(known.facts("mara"))).toEqual(["Mara found it."]);
  // Ilse still believes the older one, and nothing hints at the other.
  const [hers, ...more] = known.facts("ilse");
  expect(more).toEqual([]);
  expect(hers).toMatchObject({ text: "It is lost.", run: "r1", knows: ["mara", "ilse"] });
  expect(JSON.stringify(hers)).not.toContain("found");
});

test("a wording that adds to another has a line of its own, with who knows it", () => {
  const secret = version({ text: "It opens the cellar.", run: "r2", adds: true, knows: { only: ["mara"] } });
  const known = page([memory([version({ text: "It is blue." }), secret])]);
  const lines = known.facts();
  expect(lines.map(({ text, knows }) => [text, knows])).toEqual([
    ["It is blue.", ["mara", "ilse"]],
    ["It opens the cellar.", ["mara"]],
  ]);
  expect(new Set(lines.map(({ id }) => id)).size).toBe(2);
  expect(texts(known.facts("ilse"))).toEqual(["It is blue."]);
  // Taking one away leaves the other.
  expect(known.actionFor(lines[0]!, { type: "remove", hide: false })).toEqual({
    type: "undo",
    memory: "key",
    run: "r1",
    undone: true,
  });
});

test("what is withheld stands beside what is told in its place", () => {
  const known = page([
    memory([
      version({ text: "One" }),
      version({ text: "Two", run: "r2", withheld: true }),
      version({ text: "Three", run: "r3", withheld: true }),
    ]),
  ]);
  expect(known.facts().map(({ text, withheld }) => [text, withheld])).toEqual([
    ["One", false],
    ["Three", true],
  ]);
});

test("what was taken back is told to nobody and can come back", () => {
  const known = page([memory([version({ text: "It is lost.", undone: true })])]);
  expect(known.facts()).toEqual([]);
  const [line] = known.undone();
  expect(line).toMatchObject({ text: "It is lost.", knows: [] });
  expect(known.actionFor(line!, { type: "undo", version: "r1", undone: false })).toEqual({
    type: "undo",
    memory: "key",
    run: "r1",
    undone: false,
  });
});

test("each reads the story in the summaries they are told", () => {
  const all: Knowers = { only: ["mara", "ilse"] };
  const scene = (id: string, at: number, rest: Partial<ShownMemory> = {}, only?: Knowers) =>
    memory([version({ text: id, run: id, kind: "summary", messages: [`m${at}`, `m${at + 1}`], knows: only ?? all })], { id, ...rest });
  const known = page([
    scene("late", 10),
    scene("early", 0, { condensed: true, untold: ["mara"] }),
    scene("both", 0, {}, { only: ["mara"] }),
    scene("hers", 2, { side: true }, { only: ["ilse"] }),
  ]);
  expect(texts(known.story())).toEqual(["both", "late"]);
  expect(texts(known.story("mara"))).toEqual(["both", "late"]);
  expect(texts(known.story("ilse"))).toEqual(["early", "hers", "late"]);
  expect(known.story()[0]!.when).toBe("Messages 1 to 2");
  expect(known.facts()).toEqual([]);
});

test("the story time comes from the stamps", () => {
  const stamps = [{ time: "Day 1", place: "The mill" }, { time: "Day 2", place: "" }];
  expect(page([memory([version({ text: "Lost", stamps })])]).facts()[0]!.when).toBe("Day 1 to Day 2");
});

test("quotes a few messages and counts many", () => {
  const from = (messages: string[]) => page([memory([version({ text: "Lost", messages })])]).facts()[0]!;
  expect(from(["m1", "m2"]).sources).toEqual([
    { message: "m1", words: "Words of 1." },
    { message: "m2", words: "Words of 2." },
  ]);
  const many = from(branch.slice(0, 30).map(({ id }) => id));
  expect([many.sources, many.from]).toEqual([[], 30]);
});

test("changes who knows it without losing anyone", () => {
  const known = page([
    memory([version({ text: "Lost", knows: { only: ["mara", "you", "gone"] }, claimed: ["ilse", "the mill"] })]),
    memory([version({ text: "Old", run: null, knows: "everyone" })], { id: "mine" }),
  ]);
  const [lost, mine] = known.facts();
  expect(lost!.claimed).toEqual(["ilse"]);
  expect(known.actionFor(lost!, { type: "tell", who: "ilse", knows: true })).toEqual({
    type: "tell",
    memory: "key",
    run: "r1",
    who: "ilse",
    knows: true,
  });
  expect(known.actionFor(lost!, { type: "tell", who: "mara", knows: false })).toEqual({
    type: "set_knows",
    memory: "key",
    run: "r1",
    who: "mara",
    knows: false,
  });
  expect(known.actionFor(mine!, { type: "tell", who: "mara", knows: false })).toMatchObject({
    run: null,
    wording: { known_by: { only: ["ilse", "you"] } },
  });
});

test("undoing the user's words goes back to those of the AI", () => {
  const known = page([memory([version({ text: "Mine", edited: true })])]);
  const [line] = known.facts();
  expect(known.actionFor(line!, { type: "undo", version: "r1", undone: true })).toEqual({
    type: "drop_edit",
    memory: "key",
    run: "r1",
  });
});

test("only what came after the last look is news", () => {
  const known = page([
    memory([
      version({ text: "It is lost." }),
      version({ text: "It is found.", run: "r2", messages: ["m30"] }),
    ]),
    memory([version({ text: "Seen before.", messages: ["m2"] })], { id: "old" }),
    memory([version({ text: "The mill burnt.", run: "r2", messages: ["m31"] })], { id: "mill" }),
    memory([version({ text: "Part", kind: "summary", messages: ["m32"] })], { id: "part" }),
  ]);
  const news = known.news("m5");
  expect(news.map(({ text, before }) => [text, before])).toEqual([
    ["It is found.", "It is lost."],
    ["The mill burnt.", undefined],
  ]);
  expect(undoNews(news[0]!.id)).toEqual({ type: "undo", memory: "key", run: "r2", undone: true });
  expect(known.news(null)).toEqual([]);
  expect(known.news("on another branch")).toEqual([]);
  expect(known.readTo()).toBe("m32");
});

test("says what outlives its message", () => {
  const messages = branch.map((one) => (one.id === "m1" ? { ...one, hidden: true } : one));
  const memories = [
    memory([version({ text: "Pinned" })], { pinned: true }),
    memory([version({ text: "Not kept" })], { id: "other" }),
    memory([version({ text: "Elsewhere", messages: ["m2"] })], { id: "third", locked: true }),
  ];
  expect(texts(page(memories, messages).outliving())).toEqual(["Pinned"]);
  expect(texts(page(memories).outliving())).toEqual([]);
  expect(texts(page(memories).keptAfterHiding("m2"))).toEqual(["Elsewhere"]);
});

test("says where an unread round is", () => {
  const messages = branch.slice(15, 25).map(({ id }) => id);
  expect(page([]).where({ run: "r", messages })).toBe("Messages 16 to 25, Day 2");
});

test("a change that waits shows only under everything", () => {
  const { wording } = version({ text: "Found." });
  const known = page([
    memory([version({ text: "Lost." })], { locked: true, held: [{ run: "r2", kind: "item", wording }] }),
  ]);
  expect(known.facts()[0]!.held).toHaveLength(1);
  expect(known.facts("mara")[0]!.held).toEqual([]);
});

test("the dated list says what each round wrote, and what was there before", () => {
  const known = page([
    memory([
      version({ text: "Of old." }),
      version({ text: "It is lost.", run: "r2", written: 5 }),
      version({ text: "Nobody has it.", run: "r3", written: 6, undone: true }),
      version({ text: "Mara has it.", run: "r4", written: 7 }),
      version({ text: "It is brass.", run: "r5", written: 8, adds: true }),
      version({ text: "It is gold.", run: "r6", written: 9, edited: true }),
      version({ text: "It is iron.", run: "r7", written: 10, withheld: true }),
    ]),
    memory([version({ text: "By hand.", run: null })], { id: "own" }),
  ]);
  const list = known.written().map(({ at, text, before, undone, settled }) => [at, text, before, undone, !!settled]);
  expect(list).toEqual([
    [5, "It is lost.", "Of old.", false, false],
    [6, "Nobody has it.", "It is lost.", true, false],
    [7, "Mara has it.", "It is lost.", false, false],
    [8, "It is brass.", undefined, false, false],
    [9, "It is gold.", undefined, false, true],
    [10, "It is iron.", "It is gold.", false, true],
  ]);
  const [first] = known.written();
  expect(first).toMatchObject({ about: "memory", title: "Memory: Key" });
  expect(undoNews(first!.id, false)).toEqual({ type: "undo", memory: "key", run: "r2", undone: false });
});

test("whoever is asked about and was there is not said to have been away", () => {
  const present = (known: string[]) => ({ ...branch[1]!, present: { known } }) as SavedMessage;
  const asked = memory([version({ text: "In the well.", knows: { only: [] }, claimed: ["mara", "ilse"] })]);
  expect(page([asked], [present(["mara"])]).facts()[0]).toMatchObject({ claimed: ["mara", "ilse"], there: ["mara"] });
});

test("what cannot be read is no news, and cannot be taken back", () => {
  const known = page([memory([version({ text: "In the well.", written: 1 })], { unreadable: true })]);
  expect(known.news("m0")).toEqual([]);
  expect(known.written()[0]!.settled).toContain("cannot be read");
});
