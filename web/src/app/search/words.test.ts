import { expect, test } from "vitest";
import { excerpt, fold, hasAll, wordsIn } from "./words";

const has = (text: string, typed: string) => hasAll(fold(text), wordsIn(typed));
const marked = (text: string, typed: string) =>
  excerpt(text, wordsIn(typed)).map((part) => (part.found ? `[${part.text}]` : part.text)).join("");

test("capitals, accents, marks and kinds of quotes make no difference", () => {
  expect(has("*José* won’t open the DOOR.", "jose")).toBe(true);
  expect(has("Jose won’t open", "JOSÉ won't")).toBe(true);
  expect(has("Die Straße nach Łódź", "strasse lodz")).toBe(true);
  expect(has("“The **old** key,” she says", '"old key"')).toBe(true);
  expect(has("the old\nkey", "“old key”")).toBe(true);
  expect(has("ΟΔΟΣ", "οδος")).toBe(true);
});

test("all words have to be there, and those in quotes together", () => {
  expect(has("The key is old.", "old key")).toBe(true);
  expect(has("The key is old.", '"old key"')).toBe(false);
  expect(has("The key is new.", "old key")).toBe(false);
  expect(has("The old key is lost.", 'lost "old key"')).toBe(true);
  // Quotes that are still open hold the rest.
  expect(has("The key is old.", '"old key')).toBe(false);
});

test("a word is found from its beginning, and anywhere in scripts without spaces", () => {
  expect(has("She keeps the keys.", "key")).toBe(true);
  expect(has("The monkey laughs.", "key")).toBe(false);
  expect(has("她把钥匙藏了起来", "钥匙")).toBe(true);
  expect(has("鍵がない", "鍵")).toBe(true);
  // Without its points this would be another letter.
  expect(has("かぎ", "かき")).toBe(false);
});

test("too little to look for finds nothing to look for", () => {
  for (const typed of ["", "  ", "a", '"', "?!", "*", "“”"]) expect(wordsIn(typed)).toEqual([]);
  expect(wordsIn("a key, a KEY!")).toEqual(["a", "key"]);
  expect(wordsIn("鍵")).toEqual(["鍵"]);
});

test("the words are marked in the text as it was written", () => {
  expect(marked("José took the *key*.", "jose key")).toBe("[José] took the [key].");
  expect(marked("Die Straße endet hier.", "strass")).toBe("Die [Straß]e endet hier.");
  expect(marked("Two  spaces\n\nand a line", '"spaces and"')).toBe("Two [spaces and] a line");
  expect(marked("key, monkey, keyhole", "key")).toBe("[key], monkey, [key]hole");
});

test("a long text is cut around where most of the words are", () => {
  const far = "Snow falls on the roof. ".repeat(40);
  const found = marked(`A key. ${far}Marta hides the brass key under the stairs. ${far}`, "key brass");
  expect(found).toContain("Marta hides the [brass] [key] under the stairs.");
  expect(found).toMatch(/^….*…$/);
  expect(found.length).toBeLessThan(260);
  // Cuts never fall into a sign that takes two places.
  const signs = excerpt(`${"🗝️".repeat(200)}key${"🗝️".repeat(200)}`, ["key"]);
  for (const { text } of signs) expect(() => encodeURIComponent(text)).not.toThrow();
});

test("one very long word is shown as a whole", () => {
  const word = "a".repeat(400);
  expect(marked(`so ${word} it`, word)).toContain(`[${word}]`);
});
