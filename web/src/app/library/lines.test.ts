import { expect, test } from "vitest";
import { differences, partsOf, withoutAdultAge } from "./lines";
import { full, piece } from "./testing";

/** Every value in it, with a function that puts another in its place. */
function* values(at: unknown, path: string[] = []): Iterable<{ path: string[]; value: unknown }> {
  if (typeof at !== "object" || at === null) yield { path, value: at };
  else for (const [key, inside] of Object.entries(at)) yield* values(inside, [...path, key]);
}

test("the last look shows every field of an item", () => {
  const before = JSON.stringify(partsOf(full()));
  let looked = 0;
  for (const { path, value } of values(full())) {
    // A line across the page holds nothing.
    if (value === null || value === "divider") continue;
    const story = full();
    const key = path.at(-1)!;
    const holder = path.slice(0, -1).reduce<any>((inside, step) => inside[step], story);
    holder[key] =
      typeof value === "number" ? value + 1000 : typeof value === "boolean" ? !value : `${value} other`;
    looked += 1;
    expect(JSON.stringify(partsOf(story)), path.join(".")).not.toBe(before);
  }
  expect(looked).toBeGreaterThan(80);
});

test("what only the narrator knows is marked as a secret", () => {
  const parts = partsOf(full());
  const secrets = parts.flatMap(({ lines }) => lines.filter(({ secret }) => secret).map(({ text }) => text));
  expect(secrets).toContain("Wren hid the lamp");
  expect(secrets).toContain("Keep it calm");
  expect(secrets).not.toContain("Wren wears a green coat");
  expect(parts.find(({ title }) => title === "The flood")?.secret).toBe(true);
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
    ["Rumour", undefined, "Wren hid the lamp"],
    ['Where "Rumour" stands', undefined, "End"],
    ["Age", "40", undefined],
    ["Secret", "Wren hid the lamp", undefined],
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

test("everyone without an adult age is named", () => {
  const story = full();
  if (typeof story.body === "string" || !("scene" in story.body)) throw new Error("a scene");
  const [wren] = story.body.scene.cast;
  expect(withoutAdultAge(story)).toEqual([]);
  wren!.piece.age = null;
  story.books[0]!.pieces[0]!.age = 17;
  expect(withoutAdultAge(story)).toEqual(["Wren", "The flood"]);
  // A thing that nobody speaks for needs none.
  story.books[0]!.pieces[0]!.age = null;
  expect(withoutAdultAge(story)).toEqual(["Wren"]);
});
