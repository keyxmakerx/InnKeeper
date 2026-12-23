import { expect, test } from "vitest";
import { fullMap } from "../../app/library/testing";
import { readingOf } from "./copy";
import { linesOf, nextStep, seen, textsOf } from "./everything";
import { NoPicture, pictureFromBase64, readPicture } from "./picture";

test("every value is in a line, whatever it is called", () => {
  const story = {
    body: { character: { name: "Mirelle", age: 31, picture: 1, tags: ["cosy", "baker"] } },
    look_back: false,
    surprise: { inside: [{ deep: "Flour on both sleeves." }] },
    empty: { list: [], text: "", nothing: null, "A name of theirs": "" },
  };
  const lines = linesOf(story, "Story");
  const texts = lines.flatMap(({ text }) => text ?? []);
  expect(texts).toEqual(["Mirelle", "31", "1", "cosy", "baker", "false", "Flour on both sleeves.", "List, Nothing, A name of theirs"]);
  expect(lines.map(({ label }) => label)).toContain("Look back");
});

test("texts come under their own titles, without the settings", () => {
  const story = {
    kinds: [],
    body: {
      character: {
        name: "Pim", age: 23, accent: "red", tags: [], usage: { enabled: true, chance: 100, order: null },
        sections: [
          { title: "The parcel", text: "Something inside ticks.", reader: "character", place: null },
          { title: "a".repeat(200), text: "Long title", reader: "everyone", place: null },
        ],
      },
    },
  };
  expect(textsOf(linesOf(story, "Story"))).toEqual([
    { depth: 0, label: "Story", text: undefined },
    { depth: 1, label: "Name", text: "Pim" },
    { depth: 1, label: "Age", text: "23" },
    { depth: 1, label: "The parcel", text: "Something inside ticks." },
    { depth: 1, label: "Title", text: "a".repeat(200) },
    { depth: 1, label: "Text", text: "Long title" },
  ]);
});

test("a ready-made word is somebody's own where nothing offers it", () => {
  const story = {
    tags: ["minor", "young woman", 15], themes: ["minor"], name: "minor", importance: "minor",
    sections: [{ title: "minor", text: "red", reader: "everyone" }], stamp: { time: "never", place: "minor" },
    usage: { words: { any: ["minor"], also_rule: "any" } },
    adults_in_messages: false,
  };
  const texts = textsOf(linesOf(story, "Story")).slice(1);
  expect(texts.map(({ label, text }) => [label, text])).toEqual([
    ["Tags 1", "minor"], ["Tags 2", "young woman"], ["Tags 3", "15"], ["Themes 1", "minor"], ["Name", "minor"],
    ["minor", "red"], ["Time", "never"], ["Place", "minor"], ["Any 1", "minor"],
    ["Adults in messages", "false"],
  ]);
});

test("nothing that somebody made up counts as a setting", () => {
  const texts = textsOf(
    linesOf(
      {
        reader: "words of their own", accent: "x red", order: "7 lanterns", phone_of_wren: 5550100,
        "an insult as a name": "", "and a list": [true, "red"], usage: { "one more": false }, explicit: true,
      },
      "Story",
    ),
  );
  expect(texts.map(({ label, text }) => text ?? label)).toEqual([
    "Story", "An insult as a name", "words of their own", "x red", "7 lanterns", "5550100",
    "And a list", "true", "red", "false", "true",
  ]);
});

test("of a map only its words are left, however much is drawn on it", () => {
  const story = fullMap();
  if (story.body === "lorebook" || !("map" in story.body)) throw new Error("no map");
  const { map } = story.body;
  const outer = map.maps[0]!;
  const [shape, thing, sown] = [outer.shapes[0]!, outer.things[0]!, outer.sown[0]!];
  Object.assign(sown, { mix: [{ thing: { app: "tall_plant" }, form: "conifer", colour: "#22aa44", many: true }] });
  const drawn = { ...shape, name: "", form: "", colour: "leaf", theme: "snow" };
  outer.shapes.push(...Array.from({ length: 700 }, () => drawn));
  outer.things.push(...Array.from({ length: 1500 }, () => ({ ...thing, form: "", colour: "#aabbcc" })));
  sown.laid.push(...Array.from({ length: 4000 }, (_, at): (typeof sown.laid)[number] => [at, 5, 0, 100, 0]));

  const lines = linesOf(story, "Story");
  expect(lines.length).toBeGreaterThan(20_000);
  const texts = textsOf(lines).map(({ text }) => text);
  // All that somebody wrote, and nearly nothing else.
  for (const word of [
    "Saltmarsh", "Where the river ends", "coast", "Old mill", "Hidden cellar", "The marsh", "The cellar",
    "Bone white", "Street", "Salt river", "wavy", "murky", "bent", "rust", "flinty", "pale", "Leaning lamp",
    "Old boat", "sooty",
  ]) {
    expect(texts).toContain(word);
  }
  expect(texts.length).toBeLessThan(80);
});

test("the words of a map say what they belong to", () => {
  const texts = textsOf(linesOf(fullMap(), "Story")).map(({ label, text }) => `${label} = ${text}`);
  for (const line of [
    "The map: name = Saltmarsh", "The map: picture = 0", "Place 1: name = Old mill", "Map 1: name = The marsh",
    "Ground 1: name = Salt river", "Own kind of thing 2: name = Old boat", "Entry 1: name = Hidden cellar",
  ]) {
    expect(texts).toContain(line);
  }
});

test("a field of a map hides nothing that somebody wrote in it", () => {
  const story = { cells: "two words", at: ["here"], colour: "a colour of their own", ground: "mud", belongs: "Wren", floor: "third" };
  const texts = textsOf(linesOf(story, "Story")).slice(1).map(({ text }) => text).filter(Boolean);
  expect(texts).toEqual(["two words", "here", "a colour of their own", "mud", "Wren", "third"]);
});

test("an empty field of our own is not worth a line", () => {
  const section = { title: "The parcel", text: "It ticks.", reader: "character", locked: false, place: null, shows: null };
  const lines = linesOf({ sections: [section], tags: [], wishes: [], stamp: { time: "", place: "" } }, "Story");
  expect(lines.map(({ label }) => label)).not.toContain("Left empty");
  expect(lines.map(({ text }) => text)).toContain("It ticks.");
});

test("text that is not a story at all is shown too", () => {
  expect(linesOf("not a story", "Content")).toEqual([
    { depth: 0, label: "Content", text: "not a story" },
  ]);
});

test("a name says something too, also with nothing after it", () => {
  expect(linesOf({ "words in a name": "" }, "Story")).toEqual([
    { depth: 0, label: "Story" },
    { depth: 1, label: "Left empty", text: "Words in a name" },
  ]);
  const long = "a_b ".repeat(100);
  expect(linesOf({ [long]: 1 }, "Story").slice(1)).toEqual([
    { depth: 1, label: "A long name", text: long },
    { depth: 1, label: "What has the long name", text: "1" },
  ]);
});

test("whatever was sent can be read, however deep, long or broken it is", () => {
  const reading = (text: string) => readingOf(new TextEncoder().encode(text));
  const deep = reading(`${"[".repeat(200_000)}"at the bottom"${"]".repeat(200_000)}`);
  expect(deep.lines.at(-1)?.text).toBe("at the bottom");
  const objects = reading(`${'{"a":'.repeat(5000)}"at the bottom"${"}".repeat(5000)}`);
  expect(objects.lines.at(-1)?.text).toBe("at the bottom");
  expect(reading('{"not": "finished').lines[0]?.text).toBe('{"not": "finished');

  const words = "Flour 👩‍🍳 on both sleeves. ".repeat(5000);
  const { lines } = reading(JSON.stringify(words));
  expect(lines.map(({ text }) => text).join("")).toBe(words);
  expect(nextStep(lines, 0)).toBeLessThan(40);
  expect(nextStep(deep.lines, 0)).toBe(400);
  expect(nextStep(lines, lines.length)).toBe(lines.length);
});

test("words among the pictures are text", () => {
  const reading = (pictures: unknown) =>
    readingOf(new TextEncoder().encode(JSON.stringify({ pictures })));
  expect(reading([PNG]).pictures).toHaveLength(1);
  // As the receiver's page does, whatever spaces and line breaks are in it.
  const spread = reading([`${PNG}\n`, ` ${PNG.slice(0, 9)}\t\r\n\f${PNG.slice(9)}`]);
  expect(spread.pictures).toHaveLength(2);
  expect(spread.lines.flatMap(({ text }) => text ?? [])).toEqual([]);
  // The others keep their numbers and can still be opened.
  const odd = reading([PNG, "words, not a picture", PNG, { deeper: "more words" }]);
  expect(odd.pictures).toHaveLength(4);
  expect(odd.lines.flatMap(({ text }) => text ?? [])).toEqual(["words, not a picture", "more words"]);
  expect(odd.lines.map(({ label }) => label)).toContain("Number 1");
  expect(reading("only words").lines.at(-1)?.text).toBe("only words");
});

test("characters that nobody can see are named", () => {
  expect(seen("a\u{202E}b\u{E0041}c\u{200B}")).toBe("a[U+202E]b[U+E0041]c[U+200B]");
  expect(seen("a\u{3164}b\u{115F}c\u{34F}d\u{FE00}")).toBe("a[U+3164]b[U+115F]c[U+034F]d[U+FE00]");
  expect(seen("❤️")).toBe("❤️");
  expect(seen("one\ntwo 👩‍🍳 Zoë 日本")).toBe("one\ntwo 👩‍🍳 Zoë 日本");
  expect(linesOf({ "na\u{202E}me": "x" }, "Story")[1]?.label).toBe("Na[U+202E]me");
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAE0lEQVR4nGM8EaDRwAAFTAxIAAAp7gHEg3AQWwAAAABJRU5ErkJggg==";
const bytesOf = (text: string) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));

test("only pictures of a known type and a sane size are shown", () => {
  expect(pictureFromBase64(PNG)).toEqual({
    type: "png", width: 3, height: 2, address: `data:image/png;base64,${PNG}`,
  });
  const huge = bytesOf(PNG);
  huge.set([0, 0, 0x20, 0], 16);
  const many = bytesOf(PNG);
  many.set([0, 0, 0x10, 0, 0, 0, 0x10, 1], 16);
  const refused = [huge, many, new Uint8Array(), bytesOf(PNG).slice(0, 20), new Uint8Array(ascii("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))];
  for (const bytes of refused) expect(() => readPicture(bytes)).toThrow(NoPicture);
  expect(() => pictureFromBase64("not base64!")).toThrow(NoPicture);
});

test("the size of a JPEG and of each kind of WebP is found", () => {
  const jpeg = (side: number[]) =>
    new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 17, 8, ...side, ...side, 3, 0, 0, 0,
    ]);
  expect(readPicture(jpeg([1, 0])).address).toMatch(/^data:image\/jpeg;/);
  expect(() => readPicture(jpeg([0xff, 0xff]))).toThrow(NoPicture);

  // A browser skips `FF` as filling and then reads the real size, further on.
  const odd = (before: number[]) => new Uint8Array([0xff, 0xd8, ...before, ...jpeg([1, 0]).slice(8)]);
  expect(readPicture(odd([])).width).toBe(256);
  for (const before of [[0xff], [0xff, 0xd0], [0xff, 0x01], [0xff, 0xc3, 0, 4, 1, 1], [0xff, 0xda, 0, 4, 1, 1], [0xff, 0xe0, 0, 0]]) {
    expect(() => readPicture(odd(before))).toThrow(NoPicture);
  }

  const webp = (kind: string, body: number[]) =>
    new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii(`WEBP${kind}`), 9, 0, 0, 0, ...body, ...Array(12).fill(0)]);
  const plain = [0, 0, 0, 0x9d, 1, 0x2a, 0, 1, 0, 1];
  expect(readPicture(webp("VP8 ", plain)).address).toMatch(/^data:image\/webp;/);
  expect(() => readPicture(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 0xff, 0x3f, 0xff, 0x3f]))).toThrow(NoPicture);
  expect(readPicture(webp("VP8L", [0x2f, 0xff, 0, 0, 0])).address).toMatch(/^data:image\/webp;/);
  expect(() => readPicture(webp("VP8L", [0x2f, 0xff, 0xff, 0xff, 0xff]))).toThrow(NoPicture);
  const canvas = (marks: number, high: number) => [marks, 0, 0, 0, 0xff, 0, high, 0xff, 0, 0];
  expect(readPicture(webp("VP8X", canvas(0x10, 0))).address).toMatch(/^data:image\/webp;/);
  expect(() => readPicture(webp("VP8X", canvas(0x02, 0)))).toThrow(NoPicture);
  expect(() => readPicture(webp("VP8X", canvas(0, 1)))).toThrow(NoPicture);
  expect(() => readPicture(webp("NEW ", plain))).toThrow(NoPicture);
});

test("a moving PNG, or one with two sizes, is refused", () => {
  const plain = bytesOf(PNG);
  const withPart = (name: string) => {
    const part = [0, 0, 0, 2, ...ascii(name), 1, 1, 0, 0, 0, 0];
    return new Uint8Array([...plain.slice(0, 33), ...part, ...plain.slice(33)]);
  };
  expect(readPicture(withPart("tEXt")).width).toBe(3);
  for (const name of ["acTL", "fdAT", "IHDR"]) {
    expect(() => readPicture(withPart(name))).toThrow(NoPicture);
  }
  expect(() => readPicture(plain.slice(0, 40))).toThrow(NoPicture);
});
