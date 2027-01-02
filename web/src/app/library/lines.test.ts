import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { differences, partsOf, peopleOf, secretsIn } from "./lines";
import { full, fullMap, piece } from "./testing";

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

/** Every value in it, with a function that puts another in its place. */
function* values(at: unknown, path: string[] = []): Iterable<{ path: string[]; value: unknown }> {
  if (typeof at !== "object" || at === null) yield { path, value: at };
  else for (const [key, inside] of Object.entries(at)) yield* values(inside, [...path, key]);
}

/** Another of the ready-made words, for each that a map has. Nothing else can be read. */
const others: Record<string, string> = {
  far: "near", drawn: "raised", ladder: "lift", water: "paved", rock: "door", person: "thing", teal: "red",
  everyone: "narrator", narrator: "everyone", end: "scenario", auto: "scenario", hint: "strong", standard: "minor", any: "all",
};

test.each([
  ["a scene", full],
  ["a map", fullMap],
])("the last look shows every field of %s", (_, full) => {
  const before = JSON.stringify(partsOf(full()));
  let looked = 0;
  for (const { path, value } of values(full())) {
    // A line across the page holds nothing, and whoever takes a copy never gets the last one.
    if (value === null || value === "divider" || path.at(-1) === "when_it_fits") continue;
    const story = full();
    const key = path.at(-1)!;
    const holder = path.slice(0, -1).reduce<any>((inside, step) => inside[step], story);
    const text = String(value);
    holder[key] =
      typeof value === "number" ? value + 1 : typeof value === "boolean" ? !value : (others[text] ?? `${text} other`);
    looked += 1;
    expect(() => partsOf(story), path.join(".")).not.toThrow();
    expect(JSON.stringify(partsOf(story)), path.join(".")).not.toBe(before);
  }
  expect(looked).toBeGreaterThan(80);
});

/** With the trait below it. */
const SECRET = "Wren hid the lamp\n- Guilty. Looks away from lamps";

test("the words on a map can be read, and a hidden place is marked", () => {
  const lines = partsOf(fullMap()).flatMap(({ lines }) => lines);
  const words = lines.filter(({ setting }) => !setting).map(({ text }) => text);
  for (const word of ["Old mill", "Salt river", "murky", "flinty", "sooty", "Bone white", "Leaning lamp", "Street"]) {
    expect(words, word).toContain(word);
  }
  // The app's own words say nothing about whoever made it.
  expect(words).not.toContain("dome");
  const places = lines.filter(({ label }) => label === "Place");
  expect(places.map(({ text, secret }) => [text, secret])).toEqual([["Old mill", false], ["Hidden cellar", true]]);
});

test("what lies in a hidden place is marked like it, on its own map too", () => {
  const story = fullMap();
  if (story.body === "lorebook" || !("map" in story.body)) throw new Error("no map");
  const { map } = story.body;
  const [outer, inner] = [map.maps[0]!, map.maps[1]!];
  // Below the mill lies the hidden cellar, and in that a crypt, which nobody marked.
  map.places.push({ piece: 5 }, { named: "Bone niche" });
  story.books[0]!.pieces.push({ ...piece(5, "Crypt"), age: null, spoiler: false });
  outer.spots = [{ place: 0, at: [5, 6], floor: 0 }, { place: 1, at: [7, 8], floor: 1 }];
  outer.floors.push({ name: "Under the mill" });
  outer.within = [{ place: 2, inside: 1 }];
  outer.shapes.push({ ...outer.shapes[0]!, name: "Black hall", form: "bony", floor: 1, belongs: 2 });
  inner.spots = [{ place: 3, at: [5, 6], floor: 0 }];
  inner.within = [];

  const parts = partsOf(story);
  const readable = parts.filter(({ secret }) => !secret);
  const open = JSON.stringify(readable.map((part) => [part.title, part.lines.filter((one) => !one.secret && !one.setting)]));
  for (const word of ["Hidden cellar", "Crypt", "Bone niche", "Black hall", "bony", "Under the mill", "The cellar"]) {
    expect(open, word).not.toContain(word);
    expect(JSON.stringify(parts), word).toContain(word);
  }
  for (const word of ["Old mill", "Street", "Salt river", "Leaning lamp"]) expect(open, word).toContain(word);
});

test("what only the narrator knows is marked as a secret", () => {
  const parts = partsOf(full());
  const secrets = parts.flatMap(({ lines }) => lines.filter(({ secret }) => secret).map(({ text }) => text));
  expect(secrets).toContain(SECRET);
  expect(secrets).toContain("Keep it calm");
  expect(secrets).not.toContain("Wren wears a green coat");
  expect(parts.find(({ title }) => title === "The flood")?.secret).toBe(true);
});

test("a secret section that nobody filled in is not counted as one", () => {
  const story = fullMap();
  const lore = story.books[0]!.pieces[0]!;
  lore.spoiler = false;
  lore.sections = [{ title: "Secrets", text: "", reader: "narrator", place: null, shows: null }];
  const count = () => secretsIn(partsOf(story).filter(({ group }) => group === "lore"));
  expect(count()).toBe(0);
  lore.sections[0]!.text = "The lamp is hollow";
  expect(count()).toBe(1);
});

test("what only a character knows is a secret in a scene, not on its own page", () => {
  const secretOf = (story: ReturnType<typeof full>) =>
    partsOf(story)
      .flatMap(({ lines }) => lines)
      .find(({ text }) => text === "Fears the sea")?.secret;
  const wren = () => {
    const one = piece(1, "Wren");
    Object.assign(one.sections[1]!, { text: "Fears the sea", reader: "character", traits: [] });
    return one;
  };
  const scene = full();
  if (scene.body === "lorebook" || !("scene" in scene.body)) throw new Error("no scene");
  scene.body.scene.cast[0]!.piece = wren();
  expect(secretOf(scene)).toBe(true);
  expect(secretOf({ body: { character: wren() }, kinds: [], books: [] })).toBe(false);
});

test("an update shows what is new, different and gone", () => {
  const parts = (name: string, change: (one: ReturnType<typeof piece>) => void = () => {}) => {
    const character = piece(1, name);
    change(character);
    return partsOf({ body: { character }, kinds: [], books: [] });
  };
  const old = { parts: parts("Wren"), pictures: [] };
  expect(differences(old, { parts: parts("Wren"), pictures: [] })).toEqual([]);

  const next = parts("Wren", (one) => {
    one.sections[0]!.text = "A blue coat";
    one.sections[1]!.title = "Rumour";
    one.age = null;
  });
  const found = differences(old, { parts: next, pictures: [] });
  expect(found.map(({ label, before, now }) => [label, before, now])).toEqual([
    ["Looks", "Wren wears a green coat", "A blue coat"],
    ["Rumour", undefined, SECRET],
    ['Where "Rumour" stands', undefined, "End"],
    ["Age", "40", undefined],
    ["Secret", SECRET, undefined],
    ['Where "Secret" stands', "End", undefined],
  ]);
});

test("another picture in the same place is a change", () => {
  const parts = partsOf(full());
  const found = differences(
    { parts, pictures: ["a", "b", "c", "d"] },
    { parts, pictures: ["a", "x", "c", "d"] },
  );
  expect(found).toMatchObject([{ part: "Wren", label: "Portrait", picture: true }]);
});

test("everyone who needs an adult age is asked about", () => {
  const story = full();
  const names = () => peopleOf(story).map(({ name }) => name);
  // Whatever its kind says, one that has an age has to be an adult.
  expect(names()).toEqual(["Wren", "The flood"]);
  story.books[0]!.pieces[0]!.age = null;
  expect(names()).toEqual(["Wren"]);
});

test("a tie that only its character knows, or to somebody hidden, is a secret in a scene", () => {
  const tie = { to: null, name: "Tobias", what: "sister", line: "He does not know.", reader: "character" as const };
  const lines = (story: ReturnType<typeof full>) => partsOf(story).flatMap((part) => part.lines);
  const scene = full();
  if (typeof scene.body === "string" || !("scene" in scene.body)) throw new Error("a scene");
  const own = scene.body.scene.cast[0]!.piece;
  own.ties!.push(tie);
  const secretOf = (story: ReturnType<typeof full>, label: string) => lines(story).find((one) => one.label === label)?.secret;
  expect(secretOf(scene, "Tobias, brother")).toBe(false);
  expect(secretOf(scene, "Tobias, sister")).toBe(true);
  expect(secretOf(scene, "The flood, saw it come")).toBe(true);
  expect(secretOf({ body: { character: { ...own, links: [], ties: [tie] } }, kinds: [], books: [] }, "Tobias, sister")).toBe(false);
});

test("a tie without any words has a line of its own", () => {
  const empty = { to: null, name: "", what: "", line: "", reader: "everyone" as const };
  const scene = full();
  if (typeof scene.body === "string" || !("scene" in scene.body)) throw new Error("a scene");
  const own = { ...scene.body.scene.cast[0]!.piece, links: [], ties: [empty] };
  const lines = partsOf({ body: { character: own }, kinds: [], books: [] }).flatMap((part) => part.lines);
  expect(lines.filter(({ tie }) => tie).map(({ label, text }) => [label, text])).toEqual([["Somebody", "Empty"]]);
});
