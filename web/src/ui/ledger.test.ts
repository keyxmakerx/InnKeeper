import { expect, test } from "vitest";
import { count, gist, headingOf, isFresh, type LedgerPage, wears } from "./ledger";

const page: LedgerPage = {
  who: { id: "wren", name: "Wren" },
  place: "The common room",
  lines: [{ id: "worn", name: "Clothing", pieces: [{ id: "a", name: "Apron", state: "worn" }] }],
};

test("where somebody only wants to go is never shown as the place where they are", () => {
  const going = { ...page, lines: [{ id: "a", name: "Doing", text: "" }, { id: "b", name: "Heading to", text: "Greywether Pass" }, { id: "c", name: "Carries", text: "A lantern" }] };
  expect(gist(going)).toBe("The common room");
  expect(headingOf(going)).toBe("Heading to Greywether Pass");
  expect(headingOf(page)).toBe("");
});

test("a page is told by what they are doing, or by the place", () => {
  expect(gist(page)).toBe("The common room");
  expect(gist({ ...page, lines: [...page.lines, { id: "b", name: "Doing", text: "Counting" }] })).toBe("Counting");
});

test("a change to one piece of clothing counts as a change to the page", () => {
  expect(isFresh(page)).toBe(false);
  expect(isFresh({ ...page, lines: [{ id: "worn", name: "Clothing", pieces: [{ id: "a", name: "Apron", state: "off", fresh: "changed" }] }] })).toBe(true);
});

test("clothing is counted, with what is off", () => {
  expect(count([])).toBe("Not known yet");
  expect(count([{ id: "a", name: "Apron", state: "worn" }])).toBe("1 piece");
  expect(count([{ id: "a", name: "Apron", state: "worn" }, { id: "b", name: "Coat", state: "off" }])).toBe("2 pieces, 1 off");
});

test("an outfit is told by its pieces", () => {
  const piece = (name: string, state = "worn") => ({ id: name, name, state });
  expect(wears([piece("Green dress"), piece("Linen apron"), piece("Boots", "off"), piece("")])).toBe("Green dress, linen apron, boots (off)");
  expect(wears([piece("Coat"), piece("JK jacket"), piece("Élan scarf")])).toBe("Coat, JK jacket, élan scarf");
  expect(wears([])).toBe("");
});
