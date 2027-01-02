import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { compare, GUARDS, settle, WHOLE } from "./compare";
import { isWish } from "./words";

const section = (id: string, text: string, reader = "everyone") => ({ id, title: id, text, reader });
const wren = {
  name: "Wren",
  summary: "Runs the inn",
  tags: ["inn"],
  importance: "standard",
  sections: [section("looks", "Copper hair"), section("past", "Unknown")],
};

test("what only one side changed goes in by itself", () => {
  const here = { ...wren, name: "Wren Holt", tags: ["inn", "keeper"] };
  const there = {
    ...wren,
    importance: "critical",
    tags: ["inn", "friend"],
    sections: [wren.sections[0], section("past", "A sailor")],
  };
  const { joined, clashes, fitted } = compare(wren, here, there);
  expect(clashes).toEqual([]);
  expect(fitted).toBe(5);
  expect(joined).toEqual({
    ...there,
    name: "Wren Holt",
    tags: ["inn", "keeper", "friend"],
  });
});

test("what both changed is asked, each thing on its own", () => {
  const here = { ...wren, summary: "Dry humour", sections: [section("looks", "Red hair"), wren.sections[1]] };
  const there = { ...wren, summary: "Long memory", sections: [section("looks", "Grey hair"), wren.sections[1]] };
  const compared = compare(wren, here, there);
  const [summary, looks] = compared.clashes;
  expect(compared.clashes).toHaveLength(2);
  expect(looks?.path).toEqual(["sections", { entry: "looks" }, "text"]);
  const result = settle(compared, { [summary!.id]: "both", [looks!.id]: "there" });
  expect(result).toEqual({
    ...wren,
    summary: "Dry humour\n\nLong memory",
    sections: [section("looks", "Grey hair"), wren.sections[1]],
  });
  // The first version is left alone, so that they can look at it again.
  expect(settle(compared, {})).toEqual(here);
});

test("without the version that both had, every difference is asked", () => {
  const compared = compare(undefined, wren, { ...wren, name: "Ren", importance: "minor" });
  expect(compared.clashes.map(({ path }) => path)).toEqual([["name"], ["importance"]]);
});

test("the address and the key of an AI service are never mixed", () => {
  const was = { id: "1", kind: "gemini", base_url: "https://a.example", key: "a", name: "A" };
  const here = { ...was, key: "new" };
  const there = { ...was, id: "2", base_url: "https://b.example", key: "b", name: "B" };
  const compared = compare(was, here, there);
  expect(compared.clashes).toHaveLength(1);
  const { id } = compared.clashes[0]!;
  expect(settle(compared, { [id]: "here" })).toEqual({ ...here, name: "B" });
  expect(settle(compared, { [id]: "there" })).toEqual(there);
  // Only one side changed it.
  expect(compare(was, was, there).joined).toEqual(there);
  expect(compare(was, { ...was, name: "Mine" }, { ...there, name: "A" }).joined).toEqual({
    ...there,
    name: "Mine",
  });
});

test("of a deleted section the narrower reader counts, and nobody is asked", () => {
  const gone = (reader?: string) => ({ id: "own", gone: reader ? [{ id: "a", reader }] : [] });
  for (const was of [undefined, gone(), gone("character"), gone("narrator")]) {
    for (const [here, there] of [["narrator", "nobody"], ["nobody", "narrator"]]) {
      const { joined, clashes } = compare(was, gone(here), gone(there));
      expect([joined, clashes]).toEqual([gone("nobody"), []]);
    }
  }
});

test("a reader closes by itself, and opens only when asked", () => {
  const was = section("a", "x", "character");
  const narrow = compare(was, { ...was, reader: "narrator" }, { ...was, text: "y" });
  expect(narrow.clashes).toEqual([]);
  expect(narrow.joined).toEqual(section("a", "y", "narrator"));
  for (const sides of [
    [{ ...was, reader: "everyone" }, { ...was, text: "a secret" }],
    [{ ...was, reader: "everyone" }, { ...was, reader: "narrator" }],
  ] as const) {
    expect(compare(was, sides[0], sides[1]).clashes.map(({ path }) => path)).toEqual([["reader"]]);
    expect(compare(was, sides[1], sides[0]).clashes.map(({ path }) => path)).toEqual([["reader"]]);
  }
});

test("an AI service that one side took off does not come back without a question", () => {
  const [here, there] = [{ readers: ["own:1"] }, { readers: ["own:1", "own:2"] }];
  expect(compare(undefined, here, there).clashes).toHaveLength(1);
  expect(compare(there, here, { ...there, name: "x" }).joined).toEqual({ ...here, name: "x" });
});

test("a message's text stays with what was made from it", () => {
  const was = {
    after: null,
    from: "person",
    text: "Good evening",
    revision: 1,
    hidden: false,
    present: { known: ["wren"] },
    mark: "promise",
  };
  const edited = (text: string) => ({ ...was, text, revision: 2, mark: null });
  const both = compare(was, edited("Good night"), edited("Good day"));
  expect(both.clashes).toHaveLength(1);
  // Above both, so that nothing made from the other text looks current.
  expect(settle(both, { [both.clashes[0]!.id]: "there" })).toEqual({ ...edited("Good day"), revision: 3 });
  // Shown to the AI again there, while something was written here.
  const hidden = { ...was, hidden: true };
  const opened = compare(hidden, { ...hidden, text: "A secret", revision: 2 }, was);
  expect(opened.clashes.map(({ path }) => path)).toEqual([["hidden"]]);
  const heard = { ...was, present: { known: ["wren", "ada"] } };
  expect(compare(was, edited("A secret"), heard).clashes.map(({ path }) => path)).toEqual([["present"]]);
});

test("a wish waits, hints stay covered, and limits of both sides hold", () => {
  const wish = (on: boolean, covered: boolean, hint: string) => ({
    id: "w", text: "Dance", on, covered, hints: [{ id: "h", text: hint }],
  });
  const limit = (id: string, firmness: string) => ({ id, text: id, firmness });
  const here = { limits: [limit("a", "never"), limit("b", "never")], wishes: [wish(true, true, "Music")] };
  const there = { limits: [limit("a", "rather_not"), limit("c", "never")], wishes: [wish(false, false, "Music")] };
  for (const [one, two] of [[here, there], [there, here]] as const) {
    const { joined, clashes } = compare(undefined, one, two);
    expect(clashes).toEqual([]);
    const { limits, wishes } = joined as typeof here;
    expect(wishes).toEqual([wish(false, true, "Music")]);
    expect(limits.map(({ id, firmness }) => id + firmness).sort()).toEqual(["anever", "bnever", "cnever"]);
  }
  // One had looked, and the other had new ones drafted.
  const was = { wishes: [wish(true, true, "Music")] };
  const looked = { wishes: [wish(true, false, "Music")] };
  const drafted = { wishes: [wish(true, true, "A song")] };
  expect(compare(was, looked, drafted).joined).toEqual(drafted);
  const both = compare(undefined, drafted, was);
  expect(both.clashes.map(isWish)).toEqual([true]);
});

test("what became of hints is put together with the message", () => {
  const message = (...hints: { hint: string; what: string }[]) => ({ after: null, from: "person", text: "Yes", revision: 1, hints });
  const [given, taken] = [{ hint: "h", what: "given" }, { hint: "h", what: "taken_up" }];
  expect(compare(message(), message(given), message(taken)).joined).toEqual(message(given, taken));
});

test("a choice of one kind is not mixed with one of another", () => {
  const compared = compare({ kind: { built_in: "person" } }, { kind: { own: "1" } }, { kind: { built_in: "place" } });
  expect(compared.clashes.map(({ path }) => path)).toEqual([["kind"]]);
});

test("an entry that one side took out stays if the other changed it", () => {
  const [looks, past] = wren.sections;
  const changed = section("past", "A sailor");
  expect(compare([looks, past], [looks], [looks, changed]).joined).toEqual([looks, changed]);
  expect(compare([looks, past], [looks], [past, looks]).joined).toEqual([looks]);
});

test("optional fields and whole values can come and go", () => {
  const compared = compare({ about: "name", name: "Phone" }, { about: "name", name: "Mine", old: 1 }, { about: "name", name: "Yours" });
  expect(compared.joined).toEqual({ about: "name", name: "Mine", old: 1 });
  expect(settle(compared, { [compared.clashes[0]!.id]: "there" })).toEqual({ about: "name", name: "Yours", old: 1 });
  expect(compare("a", "b", "c").clashes).toMatchObject([{ path: [], here: "b", there: "c" }]);
});

test("a field that one side added goes in by itself", () => {
  const { joined, clashes } = compare(wren, { ...wren, age: 40 }, { ...wren, name: "Wren Holt" });
  expect(clashes).toEqual([]);
  expect(joined).toEqual({ ...wren, age: 40, name: "Wren Holt" });
  // Without a version from before, it can as well have been taken out.
  expect(compare(undefined, { ...wren, age: 40 }, wren).clashes).toHaveLength(1);
});

test("lines that both devices locked in the Ledger all stay", () => {
  const line = (whose: string) => ({ whose, line: { what: "clothing", text: "a coat" }, how: "locked" });
  const was = { ledger: { runs: "by_itself", kept: [], seen: null } };
  const here = { ledger: { ...was.ledger, kept: [line("wren")] } };
  const there = { ledger: { ...was.ledger, kept: [line("ada")] } };
  const { joined, clashes } = compare(was, here, there);
  const text = JSON.stringify([joined, clashes]);
  expect(text).toContain("wren");
  expect(text).toContain("ada");
});

test("a secret added on one side is not opened up by the other", () => {
  const was = { id: "a", text: "She runs the inn.", reader: "narrator" };
  const here = { ...was, text: "She runs the inn and hides the key." };
  const there = { ...was, reader: "everyone" };
  for (const { joined, clashes } of [compare(was, here, there), compare(was, there, here)]) {
    if (clashes.length === 0) expect(joined).toMatchObject({ reader: "narrator" });
  }
});

test("something came with the app only if both devices say so", () => {
  const was = { name: "A", summary: "x" };
  for (const before of [was, { ...was, shipped: true }]) {
    const one = compare(before, { ...was, shipped: true }, { ...was, summary: "y" });
    expect(one).toMatchObject({ clashes: [] });
    expect(one.joined).toEqual({ ...was, summary: "y" });
  }
  const both = { ...was, shipped: true };
  expect(compare(both, { ...both, name: "B" }, { ...both, summary: "y" }).joined).toEqual({ name: "B", summary: "y", shipped: true });
});

test("the mark for a draft from private things wins", () => {
  const was = { name: "A", summary: "x", drafted_from_private: true, drafted_from_outside: true };
  const here = { ...was, drafted_from_private: false, drafted_from_outside: false };
  const there = { ...was, summary: "a new draft from private things" };
  expect(compare(was, here, there).joined).toMatchObject({ drafted_from_private: true, drafted_from_outside: true });
});

test("a new field that is null stays", () => {
  expect(compare({ a: 1 }, { a: 1, b: null }, { a: 2 }).joined).toEqual({ a: 2, b: null });
});

/** What is asked, whichever side is which. */
function asked(was: unknown, one: unknown, two: unknown): unknown[] {
  const [a, b] = [compare(was, one, two), compare(was, two, one)].map(({ clashes }) =>
    clashes.map(({ path }) => path.at(-1)),
  );
  expect(a).toEqual(b);
  return a!;
}

test("nothing opens up beside a text that the other side wrote", () => {
  const heir = { id: "p", name: "Heir", summary: "A guest", spoiler: true };
  expect(asked(heir, { ...heir, spoiler: false }, { ...heir, summary: "The heir" })).toEqual(["spoiler"]);
  const open = { ...heir, spoiler: false };
  expect(asked(open, heir, { ...open, summary: "The heir" })).toEqual([]);

  const line = { whose: "w", line: { other: "Pocket" }, now: "a knife", secret: true, by_hand: true };
  const ledger = (part: object) => ({ changes: [{ ...line, ...part }] });
  expect(asked(ledger({}), ledger({ secret: false }), ledger({ now: "a letter" }))).toEqual(["now+secret"]);

  const end = { id: "e", point: "He leaves", fact: "He left", unnoticed: true };
  expect(asked(end, { ...end, unnoticed: false }, { ...end, fact: "He stole it" })).toEqual(["unnoticed"]);
  const usage = { enabled: false, order: 1 };
  expect(asked(usage, { ...usage, enabled: true }, { ...usage, order: 2 })).toEqual(["enabled"]);
});

test("who is told a memory grows only when asked", () => {
  const note = { memory: "m", pinned: false, edits: [], forgotten: ["a", "b"], told: [{ run: "1", who: "c" }] };
  const words = { ...note, edits: [{ run: "1", text: "The heir hid it" }] };
  expect(asked(note, { ...note, forgotten: ["a"] }, words)).toEqual(["forgotten"]);
  expect(asked(note, { ...note, told: [...note.told, { run: "2", who: "d" }] }, words)).toEqual(["told"]);
  expect(asked(note, { ...note, forgotten: ["a", "b", "c"], told: [] }, words)).toEqual([]);
  // Also where the list was not there before.
  const { told: _, forgotten: __, ...older } = note;
  expect(asked(older, { ...older, told: note.told }, { ...older, pinned: true })).toEqual(["told"]);
  expect(asked(older, { ...older, forgotten: ["a"] }, { ...older, pinned: true })).toEqual([]);
  // A memory that both wrote is not one of those times that nobody sees.
  const own = (text: string) => ({ ...note, written: ["fact", { title: "", text, known_by: "all" }] });
  expect(asked(own("a"), own("b"), own("c"))).toEqual(["written"]);
});

test("what is on a map is told apart by what it is about", () => {
  const home = (place: string) => ({ homes: [{ who: "mara", place }] });
  const moved = compare(home("loose:inn"), home("loose:mill"), home("loose:inn"));
  expect(moved).toMatchObject({ joined: home("loose:mill"), clashes: [] });
  // Both moved the same person: asked, and never in the list twice.
  const both = compare(home("loose:inn"), home("loose:mill"), home("loose:cave"));
  expect(both.clashes).toHaveLength(1);
  expect(settle(both, { [both.clashes[0]!.id]: "there" })).toEqual(home("loose:cave"));

  const way = (from: string, to: string, gone: boolean) => ({ ways: [{ from, to, bends: [], gone }] });
  const ways = compare(way("a", "b", false), way("a", "b", true), way("a", "b", false));
  expect(ways.joined).toEqual(way("a", "b", true));
  const spot = (place: string, x: number) => ({ place, at: [x, 1], floor: "0" });
  const spots = compare(
    { spots: [spot("a", 1), spot("b", 1)] },
    { spots: [spot("a", 2), spot("b", 1)] },
    { spots: [spot("a", 1), spot("b", 1), spot("c", 1)] },
  );
  expect(spots).toMatchObject({ joined: { spots: [spot("a", 2), spot("b", 1), spot("c", 1)] }, clashes: [] });
  // Cells of the one side in the box of the other would be somebody else's lake.
  const mask = (left: number, cells: string) => ({
    shapes: [{ id: "1", mask: { grid: 128, left, top: 0, wide: 6, high: 1, cells } }],
  });
  const painted = compare(mask(0, "B"), mask(5, "B"), mask(0, "C"));
  expect(painted.clashes).toHaveLength(1);
  expect(painted.joined).toEqual(mask(5, "B"));
  // The same for things that a brush laid, and the mix that they name by number.
  const sown = (kinds: string[], laid: string) => ({
    sown: [{ id: "1", mix: kinds.map((thing) => ({ thing })), laid }],
  });
  const fir = sown(["leafy_tree"], "A");
  const sowed = compare(fir, sown(["rock", "leafy_tree"], "B"), sown(["leafy_tree"], "C"));
  expect(sowed.clashes).toHaveLength(1);
  expect(sowed.joined).toEqual(sown(["rock", "leafy_tree"], "B"));
});

test("the user's taste goes to no more AIs than both devices let it", () => {
  // Both changed something, or nobody would have to put them together.
  const story = (taste: boolean | null, name = "Inn") => ({ taste, name });
  expect(compare(story(null), story(false), story(null, "Mill"))).toMatchObject({ joined: story(false, "Mill"), clashes: [] });
  expect(compare(story(false), story(true), story(false, "Mill")).clashes).toHaveLength(1);
  const line = (home: boolean, text = "Songs") => ({ lines: [{ id: "a", home, text }] });
  expect(compare(line(false), line(true), line(false, "Tea"))).toMatchObject({ joined: line(true, "Tea"), clashes: [] });
  expect(compare(line(true), line(false), line(true, "Tea")).clashes).toHaveLength(1);
  // Together they could let a service have it again that one side took off.
  const services = (...own: string[]) => ({ services: own.map((id) => ({ own: id })) });
  expect(compare(undefined, services("a"), services("b")).clashes).toHaveLength(1);
});

test("somebody has decided about every field that could say who reads", () => {
  const folder = join(import.meta.dirname, "../../../protocol");
  const known = new Set([...Object.keys(GUARDS), ...WHOLE.flat(), ...HARMLESS]);
  const seen = new Set<string>();
  const open: string[] = [];
  const look = (type: string) => {
    if (seen.has(type)) return;
    seen.add(type);
    const text = readFileSync(join(folder, `${type}.ts`), "utf8").replaceAll(/\/\*[^]*?\*\//g, "");
    for (const [, other] of text.matchAll(/from "\.\/(\w+)"/g)) look(other!);
    for (const [, field] of text.matchAll(/"?(\w+)"?\??: (?:boolean|Array<string>)/g)) {
      if (!known.has(field!)) open.push(`${type}.${field}`);
    }
  };
  ["Piece", "Book", "Kind", "Scene", "SavedRoleplay", "SavedMessage", "StoryMap", "OwnPiece", "CloseMenus"].forEach(look);
  // Failed? Put it into GUARDS if it decides who may read something, or below.
  expect(open).toEqual([]);
  expect(seen.size).toBeGreaterThan(50);
});

/** Switches and lists that let nobody read more. `both` keeps the mark of a private draft. */
const HARMLESS = [
  "also", "always", "any", "begins_stretch", "books", "by_hand", "covered", "drafted_from_private", "drafted_from_outside", "dropped", "exact_case", "for_story", "shipped", "group", "known",
  "links", "locked", "lore_fits", "marks", "may_split", "muted", "nicknames", "nudges", "on", "patterns", "people", "plan", "playable", "repeat",
  "skips_imported", "short_lines", "skip_dull", "traits", "moods", "clothes_left",
  "stage", "standing", "stop", "tags", "think_first", "voice", "watched", "when_it_fits", "when_linked",
  "whole_words",
  // Of a story's own version: whose picture it shows, and that the whole text is sent.
  "own_picture", "off",
  // Of a map: how things look, and what the persona still has to know first.
  "floors", "gone", "line", "main", "many", "upright",
  // Of close moments: what the user set for themselves.
  "fields", "themes", "every_time", "checks_in", "calm_after",
  // Of memory: whether the user's own browser looks by meaning too.
  "by_meaning", "asks_after",
];

test("nobody is asked what stays empty, and a story never holds too many of them", () => {
  const story = (left: string[], name = "Inn") => ({ name, ...(left.length && { clothes_left: left }) });
  // One took back the only one, and the other added somebody.
  expect(compare(story(["a"]), story([], "Mill"), story(["a", "b"]))).toMatchObject({ joined: story(["b"], "Mill"), clashes: [] });
  expect(compare(story(["a"]), story([], "Mill"), story([]) ).joined).toEqual(story([], "Mill"));
  expect(compare(undefined, story(["a"]), story([]))).toMatchObject({ joined: story(["a"]), clashes: [] });
  const many = (of: string) => Array.from({ length: 60 }, (_, at) => `${of}${at}`);
  const { joined, clashes } = compare(story([]), story(many("a")), story(many("b")));
  expect(clashes).toEqual([]);
  expect((joined as { clothes_left: string[] }).clothes_left).toHaveLength(100);
  const piece = (...left_empty: string[]) => ({ name: "Tim", ...(left_empty.length && { left_empty }) });
  expect(compare(piece("age"), piece(), piece("age", "profile"))).toMatchObject({ joined: piece("profile"), clashes: [] });
  const map = (...plain_left: string[]) => ({ id: "1", ...(plain_left.length && { plain_left }) });
  expect(compare(map(), map("loose:mill"), map("loose:barn"))).toMatchObject({ joined: map("loose:mill", "loose:barn"), clashes: [] });
});

test("nobody is asked which of two devices made somebody first", () => {
  // Both took over the same persona, each with its own clock.
  const wren = { id: "1", name: "Wren", made: 5 };
  expect(compare(undefined, wren, { ...wren, made: 9 })).toMatchObject({ joined: wren, clashes: [] });
  // A thing on a map says with the same word how it was made, and that is asked.
  const [here, there] = ["a", "b"].map((picture) => ({ id: "1", name: "Barrel", made: { picture } }));
  expect(compare(undefined, here, there).clashes).toHaveLength(1);
});
