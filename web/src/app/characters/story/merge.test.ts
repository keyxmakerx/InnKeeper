import { expect, test } from "vitest";
import { merge } from "./merge";

test("changes made in two places to different fields are both kept", () => {
  const base = { name: "Inn", newest: 1, cast: ["wren"] };
  const mine = { ...base, name: "The Inn" };
  const theirs = { ...base, newest: 2, cast: ["wren", "ivo"] };
  expect(merge(base, mine, theirs)).toEqual({ name: "The Inn", newest: 2, cast: ["wren", "ivo"] });
});

test("what both changed keeps ours", () => {
  expect(merge({ name: "a" }, { name: "b" }, { name: "c" })).toEqual({ name: "b" });
});
