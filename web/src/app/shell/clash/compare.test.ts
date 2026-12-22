import { expect, test } from "vitest";
import { compare, settle } from "./compare";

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

test("a section that both changed keeps the narrower reader", () => {
  const narrow = compare(
    section("a", "x"),
    section("a", "x", "narrator"),
    section("a", "x", "character"),
  );
  expect(narrow.clashes).toEqual([]);
  expect(narrow.joined).toEqual(section("a", "x", "narrator"));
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
