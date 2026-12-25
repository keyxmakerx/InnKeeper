// @vitest-environment node
import { expect, test } from "vitest";
import { loadVault } from "../data/testing";
import { moodSuggestions } from "./moods";

loadVault();

test("courting is not suggested for somebody under 18", () => {
  const names = (age?: number) => moodSuggestions(age).map(({ name }) => name);
  expect(names()).toEqual(expect.arrayContaining(["smitten", "flirty", "sad"]));
  expect(names(18)).toEqual(names());
  expect(names(17)).toEqual(names().filter((name) => name !== "smitten" && name !== "flirty"));
});
