import { expect, test } from "vitest";
import type { Ground } from "../../engine/types/Ground";
import type { ShownPerson } from "../../engine/types/ShownPerson";
import { peopleOn } from "./people";

const [cellar, attic] = ["floor-0", "floor-1"];
const ground = (map: string, inside: string | null, ...places: string[]) =>
  ({
    map,
    inside: inside && `loose:${inside}`,
    spots: places.map((place, x) => ({ place: `loose:${place}`, at: [x * 500, 0], floor: cellar })),
    within: [],
  }) as unknown as Ground;
const town = { ...ground("town", null, "inn", "harbour"), within: [{ place: "loose:pier", inside: "loose:harbour" }] } as Ground;
const inn = ground("inn", "inn", "kitchen", "loft");
const maps = [town, inn];

const nobody = { at: null, room: null, walk: null, here: false, said: null, seen: null, shown: false, somewhere: false };
const person = (id: string, more: Partial<ShownPerson>): ShownPerson => ({ ...nobody, id, ...more });
const on = (map: Ground, ...people: ShownPerson[]) =>
  peopleOn(map, maps, people, "robin", (id) => ({ name: id }));

test("whoever is in a place with a map of its own stands at that place, and is counted", () => {
  const mara = person("mara", { at: "loose:loft", here: true });
  const tam = person("tam", { at: "loose:pier", here: true });
  const seen = on(town, mara, tam);
  expect(seen.people.map(({ place }) => place)).toEqual(["loose:inn", "loose:pier"]);
  expect([...seen.inside]).toEqual([["loose:inn", 1]]);
  // From inside, nobody sees who is out in the town.
  expect(on(inn, mara, tam).people.map(({ id }) => id)).toEqual(["mara"]);
});

test("whoever is in a house stands in the room that the story named", () => {
  const mara = person("mara", { at: "loose:inn", room: "loose:kitchen", here: true });
  expect(on(inn, mara).people.map(({ place }) => place)).toEqual(["loose:kitchen"]);
  expect([...on(town, mara).inside]).toEqual([["loose:inn", 1]]);
});

test("it says how the persona knows where somebody is", () => {
  const moment = { message: "m", time: "Day 2" };
  const seen = { place: null, stamp: "", moment };
  const [robin, mara, ivo, osric, wren] = on(
    town,
    person("robin", { at: "loose:inn", here: true, seen }),
    person("mara", { at: "loose:inn", seen }),
    person("ivo", { at: "loose:inn", seen, said: { memory: "one" } }),
    person("osric", { at: "loose:inn", shown: true }),
    person("wren", { shown: true, somewhere: true }),
  ).people;
  expect(robin).toEqual({ id: "robin", name: "robin", self: true, place: "loose:inn" });
  expect(mara).toMatchObject({ seen: "Day 2" });
  expect(ivo).toMatchObject({ said: true });
  expect(ivo).not.toHaveProperty("seen");
  expect(osric).toMatchObject({ revealed: true });
  expect(wren).toMatchObject({ revealed: true, somewhere: true, place: "" });
});

test("a walk shows on each map only while it goes over it", () => {
  const legs = [
    { map: "inn", floor: attic, points: [[0, 0], [0, 500]], messages: 1 },
    { map: "inn", floor: cellar, points: [[0, 500], [1500, 500]], messages: 1 },
    { map: "town", floor: cellar, points: [[0, 0], [500, 0]], messages: 2 },
  ] as NonNullable<NonNullable<ShownPerson["walk"]>["route"]>["legs"];
  const walking = (begun: number) =>
    person("mara", {
      walk: { from: "loose:loft", to: "loose:harbour", begun, takes: 4, route: { legs, messages: 4 } },
    });
  const [inside] = on(inn, walking(1)).people;
  expect(inside).toMatchObject({ place: "loose:loft", heading: { to: "" } });
  expect(inside?.heading?.path?.map(({ floor }) => floor)).toEqual([attic, attic, cellar, cellar]);
  // The upper floor and the stairs, which count as one step, of five in all.
  expect(inside?.heading?.done).toBeCloseTo(2 / 5);
  expect(on(town, walking(1)).people).toEqual([{ id: "mara", name: "mara", place: "loose:inn" }]);

  const [outside] = on(town, walking(3)).people;
  expect(outside).toMatchObject({ place: "loose:inn", heading: { to: "loose:harbour", done: 0.5 } });
  expect(on(inn, walking(3)).people).toEqual([]);
});

test("without a way on the maps they are between two places, or at the first", () => {
  const walk = { from: "loose:inn", to: "loose:harbour", begun: 1, takes: 2, route: null } as const;
  expect(on(town, person("mara", { walk })).people).toMatchObject([
    { place: "loose:inn", heading: { to: "loose:harbour", done: 0.5 } },
  ]);
  expect(on(town, person("mara", { walk: { ...walk, from: null } })).people).toEqual([]);
});
