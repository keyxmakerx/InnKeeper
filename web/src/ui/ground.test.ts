import { expect, test } from "vitest";
import { drawnFrom, type Ground, idOf, itemOf, lookOf, ownOf, type OwnThing, themeCalled, toPoint, toSpot, usualsOf } from "./ground";
import { inside, walls } from "./map";
import { themeFor, themeOf } from "./map-themes";
import { recipeFor, recipes } from "./map-things";
import { onTheWay } from "./walk";

const zero = "00000000-0000-0000-0000-000000000000";
const empty: Ground = { theme: { from: "", colours: [], forms: [] }, floors: [{ id: zero, name: "" }], stairs: [], spots: [], within: [], ways: [], shapes: [], things: [], sown: [], markers: [] };
const shape = { line: false, width: 0, height: 0, name: "", colour: "", floor: zero, belongs: null };
const known = [{ id: "piece:inn", name: "The inn" }, { id: "piece:mill", name: "The mill" }];

test("a point of the stored map comes back as it was", () => {
  for (const at of [[0, 0], [4095, 4095], [1234, 987]] as [number, number][]) expect(toPoint(toSpot(at))).toEqual(at);
  expect(toPoint({ x: 99, y: -99 })).toEqual([4095, 0]);
});

test("a place without a spot is never drawn, and neither is who is there", () => {
  const map = drawnFrom({ ...empty, spots: [{ place: "piece:inn", at: [2048, 2048], floor: zero }] }, known, [{ id: "ivo", name: "Ivo", place: "piece:mill" }, { id: "tam", name: "Tam", place: "piece:inn" }]);
  expect(map.places.map((one) => one.id)).toEqual(["piece:inn"]);
  expect(map.people.map((one) => one.id)).toEqual(["tam"]);
  expect(map.floors).toEqual([]);
});

test("whoever is in a place inside another stands at the outer one", () => {
  const map = drawnFrom({ ...empty, spots: [{ place: "piece:inn", at: [1, 1], floor: zero }], within: [{ place: "loose:Cellar", inside: "piece:inn" }] }, known, [{ id: "ivo", name: "Ivo", place: "loose:Cellar" }]);
  expect(map.people[0]!.place).toBe("piece:inn");
});

test("a lake with an island is not touched on the island", () => {
  const ring = (from: number, to: number): [number, number][] => [[from, from], [to, from], [to, to], [from, to]];
  const [lake] = drawnFrom({ ...empty, shapes: [{ ...shape, id: "lake", ground: "water", edges: [ring(1000, 3000), ring(1800, 2200)] }] }, [], []).rooms;
  expect(inside(lake!, toSpot([1200, 1200]))).toBe(true);
  expect(inside(lake!, toSpot([2000, 2000]))).toBe(false);
  expect(inside(lake!, toSpot([500, 2000]))).toBe(false);
});

test("water and woods have no corners, walls and roads of stone keep theirs", () => {
  const line: [number, number][] = [[1000, 0], [2000, 1000], [1000, 2000], [1500, 4000]];
  const wood = Array.from({ length: 12 }, (_, n): [number, number] => [Math.round(2000 + 500 * Math.cos((n * Math.PI) / 6)), Math.round(2000 + 500 * Math.sin((n * Math.PI) / 6))]);
  const [river, wall, trees] = drawnFrom({ ...empty, shapes: [{ ...shape, id: "a", ground: "water", line: true, edges: [line] }, { ...shape, id: "b", ground: "wall", line: true, edges: [line] }, { ...shape, id: "c", ground: "growth", edges: [wood] }] }, [], []).rooms;
  /** The sharpest turn, in degrees. */
  const turn = (edge: readonly { x: number; y: number }[]) => Math.max(...edge.slice(1, -1).map((b, index) => {
    const [a, c] = [edge[index]!, edge[index + 2]!];
    const by = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
    return Math.abs(Math.atan2(Math.sin(by), Math.cos(by))) * (180 / Math.PI);
  }));
  expect(turn(wall!.edges![0]!)).toBeGreaterThan(85);
  expect(turn(river!.edges![0]!)).toBeLessThan(35);
  expect(turn(trees!.edges![0]!)).toBeLessThan(20);
  expect(river!.edges![0]!.at(0)).toEqual(toSpot(line[0]!));
  expect(river!.edges![0]!.at(-1)).toEqual(toSpot(line[3]!));
});

test("a story in the snow begins with snow", () => {
  expect(themeFor(["Snowed In at the Lantern", "The Lantern Inn", "Greywether Pass"])).toBe("snow");
  expect(themeFor(["The Lantern Inn", "Greywether Pass"])).toBe("country");
});

test("a door leaves a gap in both rooms that touch", () => {
  const box = (x: number): [number, number][][] => [[[x, 1000], [x + 500, 1000], [x + 500, 1500], [x, 1500]]];
  const { rooms, scenery, indoors } = drawnFrom({ ...empty, shapes: [{ ...shape, id: "a", ground: "room", edges: box(1000) }, { ...shape, id: "b", ground: "room", edges: box(1500) }], things: [{ id: "d", thing: "door", form: "", colour: "", at: [1500, 1250], size: 100, turn: 0, floor: zero }] }, [], []);
  expect(indoors).toBe(true);
  expect(scenery).toEqual([]);
  for (const room of rooms) expect(walls(room)).toHaveLength(5);
});

test("a room has only the doors in its own walls, and never hundreds", () => {
  const box = (x: number): [number, number][][] => [[[x, 1000], [x + 500, 1000], [x + 500, 1500], [x, 1500]]];
  const door = { thing: "door", form: "", colour: "", size: 100, turn: 0, floor: zero } as const;
  const doors = Array.from({ length: 500 }, (_, n) => ({ ...door, id: `d${n}`, at: [1000, 1000 + n] as [number, number] }));
  const { rooms } = drawnFrom({ ...empty, shapes: [1000, 1500, 3000].map((x) => ({ ...shape, id: `${x}`, ground: "room", edges: box(x) })), things: [{ ...door, id: "d", at: [1500, 1250] }, ...doors] }, [], []);
  expect(rooms.map((room) => room.doors!.length)).toEqual([60, 1, 0]);
});

test("somebody walks along the way that is drawn", () => {
  const { ways, moved } = drawnFrom({ ...empty, spots: [{ place: "piece:inn", at: [1000, 1000], floor: zero }, { place: "piece:mill", at: [2000, 2000], floor: zero }], ways: [{ from: "piece:inn", to: "piece:mill", points: [[1000, 1000], [2000, 1000], [2000, 2000]] }] }, known, []);
  const spots = new Map(Object.entries(moved));
  const corner = toSpot([2000, 1000]);
  for (const [from, to] of [["piece:inn", "piece:mill"], ["piece:mill", "piece:inn"]] as const) {
    const at = onTheWay(from, to, 0.5, spots, ways)!;
    expect(at.x).toBeCloseTo(corner.x);
    expect(at.y).toBeCloseTo(corner.y);
  }
});

test("words that nobody knows mean the usual", () => {
  expect(themeCalled("Countryside")).toBe("country");
  expect(themeCalled("modern_city")).toBe("city");
  expect(themeCalled("constructor")).toBe("plain");
  expect(ownOf({ colours: [{ part: "constructor", word: "#112233" }, { part: "roof", word: "url(x)" }], forms: [{ part: "tall_plant", word: "none" }] })).toEqual({});
  const things = [{ id: "t", thing: { own: "gone" }, form: "", colour: "javascript:1", at: [1, 1] as [number, number], size: 100, turn: 0, floor: zero }];
  const [one] = drawnFrom({ ...empty, things }, [], []).scenery;
  expect(one).toMatchObject({ kind: "other" });
  expect(one!.colour).toBeUndefined();
});

test("what somebody changed about a theme survives being stored", () => {
  const own = { colours: { roof: "#4a6fa5", land: "#ddeecc" }, tree: "palm", house: "dome" } as const;
  expect(ownOf(usualsOf(own))).toEqual(own);
  expect(themeOf("city", ownOf(usualsOf(own))).day.roof).toBe("#4a6fa5");
});

test("what is picked keeps its kind", () => {
  const ground: Ground = { ...empty, spots: [{ place: "loose:Mill", at: [1, 1], floor: zero }], markers: [{ id: "m", sign: "", colour: "", note: "", at: [1, 1], floor: zero }] };
  expect(itemOf(ground, "loose:Mill")).toEqual({ place: "loose:Mill" });
  expect(itemOf(ground, "m")).toEqual({ marker: "m" });
  expect(itemOf(ground, "gone")).toBeUndefined();
  expect(idOf({ marker: "m" })).toBe("m");
});

test("one tree of a wood is picked by where it stands, because its number changes", () => {
  const laid = [[10, 10, 0, 100, 0], [20, 30, 0, 100, 0]] satisfies Ground["sown"][number]["laid"];
  const wood = { id: "a:b", mix: [], laid, floor: zero, belongs: null };
  const ground: Ground = { ...empty, sown: [wood] };
  const second = itemOf(ground, "a:b:1");
  expect(second).toEqual({ laid: { sown: "a:b", at: [20, 30] } });
  expect(idOf(second, ground.sown)).toBe("a:b:1");
  expect(idOf(second, [{ ...wood, laid: laid.slice(1) }])).toBe("a:b:0");
  expect(idOf(second, [])).toBeUndefined();
  expect(itemOf(ground, "a:b:2")).toBeUndefined();
});

test("a thing whose form nobody knows shows as the usual one of its kind", () => {
  const thing = (thing: Ground["things"][number]["thing"], form: string) => ({ id: form, thing, form, colour: "", at: [1, 1], size: 100, turn: 0, floor: zero, belongs: null }) as Ground["things"][number];
  const things = [thing("seat", "ottoman"), thing("vehicle", ""), thing("vehicle", "bus"), thing("landmark", "constructor")];
  const forms = (from: string) => drawnFrom({ ...empty, theme: { ...empty.theme, from }, things }, [], []).scenery.map(({ form }) => form);
  expect(forms("plain")).toEqual(["bench", "cart", "bus", "fountain"]);
  expect(forms("city")).toEqual(["bench", "car", "bus", "fountain"]);
});

test("a map from a newer version shows a plain thing for each that this one does not have", () => {
  const kinds = ["other", "container", "seat", "fire", "machine", "dwelling", "landmark"] as const;
  const things = kinds.map((thing) => ({ id: thing, thing, form: "spinning wheel", colour: "", at: [1, 1], size: 80, turn: 0, floor: zero, belongs: null }) as Ground["things"][number]);
  const drawn = drawnFrom({ ...empty, things }, [], []).scenery;
  expect(drawn.map(({ kind }) => kind)).toEqual(["other", "other", "other", "fire", "other", "house", "other"]);
  const look = { tree: "leafy", house: "house" } as const;
  // A box for what is not known at all, and otherwise the usual one.
  expect(drawn.map((one) => recipeFor(one, look)?.id)).toEqual([undefined, "barrel", "bench", "fire", "crane", "house", "fountain"]);
});

test("a thing that somebody changed keeps all its colours and its height", () => {
  const form = { form: "house", colours: [{ part: "roof", word: "#4a6fa5" }, { part: "lamp", word: "water" }, { part: "wall", word: "url(x)" }], size: 150, tall: 200 };
  const { made, size } = lookOf({ form });
  expect(size).toBe(1.5);
  expect(made).toMatchObject({ tall: 2 });
  const colours = (made as { solids: readonly { colour: string }[] }).solids.map((one) => one.colour);
  expect(colours).toEqual(recipes.house.map(({ colour }) => (colour === "roof" ? "#4a6fa5" : colour === "lamp" ? "water" : colour)));
  // The ones that are drawn by hand have a single colour.
  expect(lookOf({ form: { ...form, form: "cactus" } })).toEqual({ kind: "trees", form: "cactus", size: 1.5, colour: "#4a6fa5" });
  expect(lookOf({ form: { ...form, form: "constructor" } }).kind).toBe("other");
});

test("one's own things that a brush laid differ in size like all others", () => {
  const own: OwnThing[] = [{ id: "gate", name: "Gate", made: { form: { form: "house", colours: [], size: 200, tall: 100 } } }];
  const sown = [{ id: "s", mix: [{ thing: { own: "gate" }, form: "", colour: "" }], laid: [[1, 1, 0, 50, 0], [9, 9, 0, 100, 0]] as [number, number, number, number, number][], floor: zero }];
  expect(drawnFrom({ ...empty, sown }, [], [], own).scenery.map((one) => one.size)).toEqual([1, 2]);
});

test("what was drawn with a finger stands on its lowest point, whatever its size", () => {
  const drawn = (scale: number) => lookOf({ outline: { points: [[0, 0], [10, 0], [5, 20]].map(([x, y]): [number, number] => [x! * scale + 7, y! * scale + 7]), colour: "", upright: true, thick: 5 } }).made;
  expect(drawn(1)).toEqual({ colour: "", upright: true, thick: 5, outline: [{ x: -26.2, y: -105 }, { x: 26.3, y: -105 }, { x: 0, y: 0 }] });
  expect(drawn(100)).toEqual(drawn(1));
});

test("a picture of the person's own stands for a sign, once it is there", () => {
  const ground: Ground = { ...empty, markers: [{ id: "m", sign: "star", own: "a", colour: "", note: "", at: [1, 1], floor: zero }] };
  const own = [{ id: "a", name: "Arrow", made: { picture: "p" } }];
  const src = (pictures: Record<string, string>) => drawnFrom(ground, [], [], own, pictures).pins[0]?.src;
  expect(src({ p: "blob:1" })).toBe("blob:1");
  expect(src({})).toBeUndefined();
  expect(drawnFrom(ground, [], []).pins).toMatchObject([{ icon: "star" }]);
});
