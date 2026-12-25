import { expect, test } from "vitest";
import { asksFor, costOf, offered, offersShows, showsChoices } from "./traits";
import { traitList } from "./trait-list";
import { traitLines, wholeText } from "./whole";

const section = (title: string, more = {}) => ({
  id: "one", title, text: "", reader: "character" as const, locked: false, ...more,
});

test("a trait shows its strength, others keep it folded, and a note for no AI has none", () => {
  expect(offersShows(section(" personality"), null)).toBe("shown");
  expect(offersShows(section("Accent"), "strong")).toBe("shown");
  expect(offersShows(section("Accent"), null)).toBe("folded");
  expect(offersShows(section("Accent"), null, 1)).toBe("shown");
  expect(offersShows(section("Personality", { reader: "nobody" }), "hint")).toBeUndefined();
});

test("only an empty personality asks its questions, and every strength can be chosen", () => {
  expect(asksFor(section("Personality"))).toMatch(/most of the time/);
  expect(asksFor(section("Secrets"))).toBeUndefined();
  expect(showsChoices.map(({ value }) => value)).toEqual(["written", "hint", "noticeable", "strong"]);
});

const blunt = { name: "Blunt", text: "Says it." };

test("traits stand below the text of their section, as an AI reads them", () => {
  expect(wholeText({ text: "Tall.\n", traits: [blunt, { name: " Odd. ", text: " " }] })).toBe("Tall.\n- Blunt. Says it.\n- Odd.");
  expect(wholeText({ text: " ", traits: [blunt] })).toBe("- Blunt. Says it.");
  expect(wholeText({ text: "Tall.\n" })).toBe("Tall.\n");
  expect(traitLines([{ name: "", text: "" }])).toBe("");
});

test("the box offers the person's own first, and nothing twice or that is there already", () => {
  const known = traitList.find(({ name }) => name === "Proud")!;
  const mine = [
    { name: "Hums", text: "While working." },
    { name: "hums", text: "An older one." },
    { name: "Proud", text: known.text },
    { name: "Shy", text: "In my own words." },
    blunt,
  ];
  const all = offered(mine, [blunt]);
  expect(all.slice(0, 2)).toMatchObject([
    { name: "Hums", text: "While working.", from: "Yours" },
    { name: "Shy", text: "In my own words.", from: "Yours" },
  ]);
  expect(all).toHaveLength(traitList.length);
  expect(new Set(all.map(({ name }) => name.toLowerCase())).size).toBe(all.length);
});

test("the cost is told from the third trait on", () => {
  const count = (text: string) => Math.ceil(text.length / 4);
  expect(costOf([blunt, blunt], count)).toBe("");
  expect(costOf([blunt, blunt, blunt], count)).toMatch(/^3 traits\. .* about 10 tokens to every reply\.$/);
});

test("every ready-made trait is one short sentence that fits anybody", () => {
  expect(traitList.length).toBeGreaterThanOrEqual(60);
  for (const { name, text } of traitList) {
    expect(text, name).toMatch(/^[A-Z][^.]*\.$/);
    expect(text.length, name).toBeLessThan(90);
    expect(text, name).not.toMatch(/\b(she|he|her|his|him|door|window|mirror)\b/i);
  }
});

test("flirting is not suggested for somebody under 18", () => {
  const names = (age: number | null) => offered([{ name: "Flirtatious", text: "Winks." }], [], age).map(({ name }) => name);
  expect(names(17)).not.toContain("Flirtatious");
  expect(names(18)).toContain("Flirtatious");
  expect(names(null)).toContain("Flirtatious");
});
