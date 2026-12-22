import { expect, test } from "vitest";
import { linesOf, seen } from "./everything";
import { NoPicture, pictureAddress, pictureFromBase64 } from "./picture";

test("every value is in a line, whatever it is called", () => {
  const story = {
    body: { character: { name: "Mirelle", age: 31, picture: 1, tags: ["cosy", "baker"] } },
    look_back: false,
    surprise: { inside: [{ deep: "Flour on both sleeves." }] },
    empty: { list: [], text: "", nothing: null },
  };
  const lines = linesOf(story, "Story");
  const texts = lines.flatMap(({ text }) => text ?? []);
  expect(texts).toEqual(["Mirelle", "31", "1", "cosy", "baker", "false", "Flour on both sleeves."]);
  expect(lines.map(({ label }) => label)).toContain("Look back");
  expect(lines.map(({ label }) => label)).not.toContain("Empty");
});

test("text that is not a story at all is shown too", () => {
  expect(linesOf("not a story", "Content")).toEqual([
    { depth: 0, label: "Content", text: "not a story" },
  ]);
});

test("characters that nobody can see are named", () => {
  expect(seen("a\u{202E}b\u{E0041}c\u{200B}")).toBe("a[U+202E]b[U+E0041]c[U+200B]");
  expect(seen("one\ntwo 👩‍🍳 Zoë 日本")).toBe("one\ntwo 👩‍🍳 Zoë 日本");
  expect(linesOf({ "na\u{202E}me": "x" }, "Story")[1]?.label).toBe("Na[U+202E]me");
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";
const bytesOf = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

test("only pictures of a known type and a sane size are shown", () => {
  expect(pictureFromBase64(PNG)).toBe(`data:image/png;base64,${PNG}`);
  const huge = bytesOf(PNG);
  huge.set([0, 0, 0x20, 0], 16);
  const many = bytesOf(PNG);
  many.set([0, 0, 0x10, 0, 0, 0, 0x10, 1], 16);
  const refused = [huge, many, new Uint8Array(), bytesOf(PNG).slice(0, 20), new Uint8Array(ascii("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))];
  for (const bytes of refused) expect(() => pictureAddress(bytes)).toThrow(NoPicture);
  expect(() => pictureFromBase64("not base64!")).toThrow(NoPicture);
});

test("the size of a JPEG and of each kind of WebP is found", () => {
  const jpeg = (side: number[]) =>
    new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 17, 8, ...side, ...side, 3, 0, 0, 0,
    ]);
  expect(pictureAddress(jpeg([1, 0]))).toMatch(/^data:image\/jpeg;/);
  expect(() => pictureAddress(jpeg([0xff, 0xff]))).toThrow(NoPicture);

  const webp = (kind: string, body: number[]) =>
    new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii(`WEBP${kind}`), 9, 0, 0, 0, ...body, ...Array(12).fill(0)]);
  const plain = [0, 0, 0, 0x9d, 1, 0x2a, 0, 1, 0, 1];
  expect(pictureAddress(webp("VP8 ", plain))).toMatch(/^data:image\/webp;/);
  expect(() => pictureAddress(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 0xff, 0x3f, 0xff, 0x3f]))).toThrow(NoPicture);
  expect(pictureAddress(webp("VP8L", [0x2f, 0xff, 0, 0, 0]))).toMatch(/^data:image\/webp;/);
  expect(() => pictureAddress(webp("VP8L", [0x2f, 0xff, 0xff, 0xff, 0xff]))).toThrow(NoPicture);
  const canvas = (marks: number, high: number) => [marks, 0, 0, 0, 0xff, 0, high, 0xff, 0, 0];
  expect(pictureAddress(webp("VP8X", canvas(0x10, 0)))).toMatch(/^data:image\/webp;/);
  expect(() => pictureAddress(webp("VP8X", canvas(0x02, 0)))).toThrow(NoPicture);
  expect(() => pictureAddress(webp("VP8X", canvas(0, 1)))).toThrow(NoPicture);
  expect(() => pictureAddress(webp("NEW ", plain))).toThrow(NoPicture);
});
