import { expect, test } from "vitest";
import { asksFor, offersShows, showsChoices } from "./traits";

const section = (title: string, more = {}) => ({
  id: "one", title, text: "", reader: "character" as const, locked: false, ...more,
});

test("a trait shows its strength, others keep it folded, and a note for no AI has none", () => {
  expect(offersShows(section(" personality"), null)).toBe("shown");
  expect(offersShows(section("Accent"), "strong")).toBe("shown");
  expect(offersShows(section("Accent"), null)).toBe("folded");
  expect(offersShows(section("Personality", { reader: "nobody" }), "hint")).toBeUndefined();
});

test("only an empty personality asks its questions, and every strength can be chosen", () => {
  expect(asksFor(section("Personality"))).toMatch(/most of the time/);
  expect(asksFor(section("Secrets"))).toBeUndefined();
  expect(showsChoices.map(({ value }) => value)).toEqual(["written", "hint", "noticeable", "strong"]);
});
