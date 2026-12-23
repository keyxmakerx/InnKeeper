import { expect, test } from "vitest";
import type { MapMade } from "../../../protocol/MapMade";
import { copied, newHere } from "./others";

const form = (word: string): MapMade => ({
  form: { form: "house", colours: [{ part: "roof", word }], size: 100, tall: 100 },
});
const own = (name: string, made: MapMade) => ({ id: crypto.randomUUID(), name, made });
const from = (story: string, one: ReturnType<typeof own>) => ({ key: `${story} ${one.id}`, story, own: one });

test("what looks the same is offered once, and not at all if it is here", () => {
  const theirs = [
    from("A", own("Blue house", form("#4a6fa5"))),
    from("B", own("Blue house", form("#4a6fa5"))),
    from("B", own("Blue house", form("#aa3344"))),
    from("B", own("Arrow", { picture: crypto.randomUUID() })),
    from("C", own("Arrow", { picture: crypto.randomUUID() })),
  ];
  expect(newHere(theirs, [])).toEqual([theirs[0], theirs[2], theirs[3], theirs[4]]);
  expect(newHere(theirs, [own("Blue house", form("#aa3344"))])).toEqual([theirs[0], theirs[3], theirs[4]]);
});

test("a copy has an id, a name and a picture of its own", async () => {
  const picture = crypto.randomUUID();
  const things = [own("Arrow", { picture }), own("Arrow", form("#4a6fa5")), own("House", form(""))];
  const kept: Uint8Array[] = [];
  const copies = await copied(things, {
    there: [own("arrow", form(""))],
    load: async (id) => new TextEncoder().encode(id),
    keep: async (bytes) => `new ${kept.push(bytes)}`,
  });
  expect([...copies.keys()]).toEqual(things.map(({ id }) => id));
  const made = [...copies.values()];
  expect(made.map(({ name }) => name)).toEqual(["Arrow 2", "Arrow 3", "House"]);
  expect(made.map(({ made }) => made)).toEqual([{ picture: "new 1" }, form("#4a6fa5"), form("")]);
  expect(new Set([...made, ...things].map(({ id }) => id)).size).toBe(6);
  expect(kept.map((bytes) => new TextDecoder().decode(bytes))).toEqual([picture]);
});
