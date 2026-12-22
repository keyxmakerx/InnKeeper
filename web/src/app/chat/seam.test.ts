import { expect, test } from "vitest";
import { seam } from "./seam";

test.each([
  ["She lifts the", "lantern.", "She lifts the lantern."],
  ["She lifts the", " lantern.", "She lifts the lantern."],
  ["She lifts the lantern", ", and waits.", "She lifts the lantern, and waits."],
  ["“Soup", "” she says.", "“Soup” she says."],
  ["Snow falls. She lifts the", "She lifts the lantern.", "Snow falls. She lifts the lantern."],
  ["She lifts the", "She lifts the lantern.", "She lifts the lantern."],
  ["One.\n\n", "Two.", "One.\n\nTwo."],
  ["Again and a", "a cat", "Again and a a cat"],
  ["She waits.", " \n", "She waits."],
  ["", "She waits.", "She waits."],
])("%j and %j", (begun, more, whole) => {
  expect(seam(begun, more)).toBe(whole);
});
