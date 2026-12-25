import { expect, test } from "vitest";
import { isNamed, matching, type Suggestion } from "./suggest";

const one = (name: string, ...also: string[]): Suggestion => ({ name, text: "", also });
const all = [one("Dry humour", "joking"), one("Teasing", "joking"), one("Honest"), one("Humble")];
const names = (typed: string) => matching(all, typed).map(({ name }) => name);

test("what is typed finds names first, then words in them, then related words", () => {
  expect(names("hu")).toEqual(["Humble", "Dry humour"]);
  expect(names("Jok")).toEqual(["Dry humour", "Teasing"]);
  expect(names(" ")).toHaveLength(4);
  expect(names("est")).toEqual([]);
});

test("a name is the same with other capitals and accents", () => {
  expect(isNamed(one("Naïve"), " naive")).toBe(true);
  expect(isNamed(one("Shy"), "sh")).toBe(false);
});
