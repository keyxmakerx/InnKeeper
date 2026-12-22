import { expect, test } from "vitest";
import type { Data } from "../data";
import { partsOf } from "./lines";
import { findPrivate, Passages, readMine, withPlayer } from "./private";
import { piece } from "./testing";

const story = (text: string) => {
  const character = piece(1, "Wren");
  character.sections = [{ title: "Past", text, reader: "everyone", place: null }];
  return partsOf({ body: { character }, kinds: [], books: [] });
};

const open = (content: object) => ({ state: "open", content });
const store = (personas: string[], messages: object[]) =>
  ({
    list: async (collection: string) =>
      collection === "persona"
        ? personas.map((name) => open({ name }))
        : collection === "chat"
          ? [{ id: "chat", ...open({}) }]
          : messages.map((one) => open({ from: "narrator", name: "", opening: null, ...one })),
  }) as unknown as Pick<Data, "list">;

const look = async (text: string, personas: string[] = [], messages: object[] = []) =>
  (await findPrivate(await readMine(store(personas, messages)), "sam.fenwick@inn.example", story(text))).map(
    ({ what, words, at }) => [what, words, at],
  );

test("the email and the names of personas are found where they stand", async () => {
  const at = "Wren: Past";
  expect(await look("Write to SAM.FENWICK@inn.example.")).toEqual([
    ["email", "SAM.FENWICK@inn.example", at],
    ["email", "SAM.FENWICK", at],
  ]);
  expect(await look("She waits for robin vale. Vale is late.", ["Robin Vale"])).toEqual([
    ["persona", "robin vale", at],
    ["persona", "Vale", at],
  ]);
  // Whatever signs a name or an address holds.
  for (const odd of ["Jean-Luc", "O'Neil (old)", "a.b+c", "[x]{2}|^$\\/"]) {
    expect(await look(`Ask ${odd} first.`, [odd])).toContainEqual(["persona", odd, at]);
  }
  // A part of another word, or an everyday word, is no name.
  expect(await look("The valet took a rose.", ["Robin Vale", "Rose"])).toEqual([["persona", "rose", at]]);
  expect(await look("Nothing here.", ["Robin Vale", " ", "."])).toEqual([]);
});

test("an older name on a persona's messages is found too", async () => {
  const messages = [{ from: { persona: "p" }, name: "Marlow", text: "Hello." }];
  expect(await look("Marlow owes her a coat.", ["Robin"], messages)).toEqual([
    ["persona", "Marlow", "Wren: Past"],
  ]);
});

test("a passage from a chat is found in full, whatever its marks and case", async () => {
  const said = "I left the key under the third blue stone, by the gate, and ran.";
  const messages = [{ text: `"Listen," she said. "${said}" Then silence.` }];
  const text = "Before: i left the key — under the third blue stone by the gate and ran! After.";
  expect(await look(text, [], messages)).toEqual([
    ["chat", "i left the key — under the third blue stone by the gate and ran", "Wren: Past"],
  ]);
  expect(await look("I left the key under the third stone.", [], messages)).toEqual([]);
});

test("the opening of a chat is what gets published, and is not pointed out", async () => {
  const text = "Come in from the cold and sit by the fire with us.";
  expect(await look(text, [], [{ text, opening: "o" }])).toEqual([]);
  expect(await look(text, [], [{ text }])).toHaveLength(1);
});

test("a name gives way to whoever plays, and other words stay", () => {
  expect(withPlayer("Robin saw robin's robins.", "Robin")).toBe("{{user}} saw {{user}}'s robins.");
});

test("a text and a chat that repeat themselves take no time", () => {
  const long = "la ".repeat(50_000);
  const found = new Passages([{ at: "x", text: long }]).in(long);
  expect(found.length).toBeGreaterThan(0);
});
