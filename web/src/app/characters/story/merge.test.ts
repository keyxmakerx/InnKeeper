import { expect, test } from "vitest";
import type { Reader } from "../../../protocol/Reader";
import { merge } from "./merge";

const section = (id: string, text: string, reader: Reader = "everyone") => ({ id, text, reader });

test("changes made in two places to different fields are both kept", () => {
  const [a, b, c] = [{ own: "1" }, { global: "1" }, { own: "2" }];
  const base = { name: "Inn", newest: 1, readers: [a, b] };
  const mine = { ...base, name: "The Inn" };
  const theirs = { ...base, newest: 2, readers: [b, c] };
  expect(merge(base, mine, theirs)).toEqual({ name: "The Inn", newest: 2, readers: [b, c] });
});

test("what both changed keeps ours", () => {
  expect(merge({ name: "a" }, { name: "b" }, { name: "c" })).toEqual({ name: "b" });
  expect(merge([{ count: 1 }], [{ count: 2 }], [{ count: 3 }])).toEqual([{ count: 2 }]);
});

test("a section hidden elsewhere stays hidden while another is written", () => {
  const base = [section("a", "Tall"), section("b", "Kind")];
  const mine = [section("a", "Tall"), section("b", "Kind, mostly")];
  const theirs = [section("a", "Tall, and a spy", "nobody"), section("b", "Kind")];
  expect(merge(base, mine, theirs)).toEqual([theirs[0], mine[1]]);
});

test("the marks of a draft stay if either side has it", () => {
  const base = { summary: "Tall", age: 30, drafted_from_private: true, drafted_from_outside: true };
  // Read here, while the assistant wrote more there.
  const mine = { ...base, drafted_from_private: false, drafted_from_outside: false };
  expect(merge(base, mine, { ...base, summary: "Tall, and tired" })).toEqual({
    ...base,
    summary: "Tall, and tired",
  });
  expect(merge(base, mine, base)).toEqual(mine);
});

test("something came with the app only if both sides say so", () => {
  const base = { summary: "Tall", age: 30, shipped: true };
  expect(merge(base, { ...base, age: 31 }, { ...base, shipped: false })).toEqual({ ...base, age: 31, shipped: false });
  expect(merge(base, { ...base, age: 31 }, { ...base, summary: "Small" })).toEqual({ summary: "Small", age: 31, shipped: true });
});

test("what both sides added keeps ours, with the narrower reader", () => {
  const [mine, theirs] = [section("a", "x", "narrator"), section("a", "y", "nobody")];
  expect(merge({ gone: [] as object[] }, { gone: [mine] }, { gone: [theirs] })).toEqual({ gone: [section("a", "x", "nobody")] });
  expect(merge([] as object[], [theirs], [mine])).toEqual([theirs]);
});

test("a section that both changed keeps the narrower reader", () => {
  const readers: [Reader, Reader, Reader, Reader][] = [
    // Before, here, there, and what comes out.
    ["everyone", "narrator", "nobody", "nobody"],
    ["everyone", "nobody", "character", "nobody"],
    ["everyone", "narrator", "everyone", "narrator"],
    // Written here while nobody could read it, and opened up there.
    ["nobody", "nobody", "everyone", "nobody"],
  ];
  for (const [before, here, there, result] of readers) {
    const merged = merge(section("a", "x", before), section("a", "y", here), section("a", "x!", there));
    expect(merged).toEqual(section("a", "y", result));
  }
  // Only one side touched it.
  const open = section("a", "x", "everyone");
  const shut = section("a", "x", "nobody");
  expect(merge(shut, open, shut)).toEqual(open);
});

test("a trait and a narrower reader are both kept, whichever side has which", () => {
  const { reader: everyone, ...rest } = section("a", "Shy.");
  const none = { ...rest, reader: everyone };
  const blunt = { ...rest, traits: [{ name: "Blunt", text: "Says it." }], reader: everyone };
  const calm = { ...blunt, traits: [{ name: "Calm", text: "Waits." }] };
  const hide = <T extends object>(one: T) => ({ ...one, reader: "nobody" as Reader });
  const merged = (base: object, mine: object, theirs: object) => JSON.stringify(merge([base], [mine], [theirs]));

  // Added.
  expect(merged(none, blunt, hide(none))).toBe(JSON.stringify([hide(blunt)]));
  expect(merged(none, hide(none), blunt)).toBe(JSON.stringify([hide(blunt)]));
  // The last one taken out: left out again, as the shared core does.
  expect(merged(blunt, none, hide(blunt))).toBe(JSON.stringify([hide(none)]));
  expect(merged(blunt, hide(blunt), none)).toBe(JSON.stringify([hide(none)]));
  // The field may also be there without a value.
  expect(merged(blunt, { ...none, traits: undefined }, hide(blunt))).toBe(JSON.stringify([hide(none)]));
  // Both changed them, so ours stay.
  expect(merged(none, blunt, hide(calm))).toBe(JSON.stringify([hide(blunt)]));
  expect(merged(none, hide(calm), blunt)).toBe(JSON.stringify([hide(calm)]));
});

test("somebody's first tie or nickname here takes nothing back that was changed there", () => {
  const plain = { id: "vera", name: "Vera", age: 29, sections: [section("a", "x")], links: [] as string[], spoiler: false };
  const { id, name, age, ...rest } = plain;
  const { sections, links, spoiler } = rest;
  const tied = { id, name, age, sections, links, ties: [{ id: "t", what: "brother", reader: "everyone" }], spoiler };
  const called = { id, name: "Vera Holm", age, nicknames: ["Vee"], sections, links, spoiler };
  const both = { id, name: "Vera Holm", age, nicknames: ["Vee"], sections, links, ties: tied.ties, spoiler };
  const merged = (base: object, mine: object, theirs: object) => JSON.stringify(merge(base, mine, theirs));
  expect(merged(plain, tied, called)).toBe(JSON.stringify(both));
  expect(merged(plain, called, tied)).toBe(JSON.stringify(both));
  // The last one taken off there.
  expect(merged(tied, both, plain)).toBe(JSON.stringify(called));
  // What is to stay empty is such a list too.
  const empty = { ...plain, left_empty: ["age"] };
  expect(merged(plain, empty, called)).toBe(JSON.stringify({ ...called, left_empty: ["age"] }));
  expect(merged(plain, called, empty)).toBe(JSON.stringify({ ...called, left_empty: ["age"] }));
});

test("lists keep what either side added, took out or moved", () => {
  expect(merge(["a", "b", "c"], ["b", "c", "d"], ["a", "x", "b"])).toEqual(["x", "b", "d"]);
  expect(merge(["a", "b", "c"], ["c", "a", "b"], ["a", "b", "x", "c"])).toEqual(["c", "a", "b", "x"]);
  // Taken out here and changed there: nothing written is lost.
  const changed = section("a", "y");
  expect(merge([section("a", "x")], [], [changed])).toEqual([changed]);
});

test("a model is never put together from two services", () => {
  const model = (service: string, model: string) => ({ voice: { model: { service: { own: service }, model } } });
  const merged = merge(model("a", "small"), model("a", "large"), model("b", "other"));
  expect(merged).toEqual(model("a", "large"));
});

test("values of another shape are not mixed", () => {
  type Kind = { built_in: string } | { own: string };
  expect(merge<Kind>({ built_in: "a" }, { own: "b" }, { built_in: "c" })).toEqual({ own: "b" });
});
