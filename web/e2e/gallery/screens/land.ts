import { type Floor, inside, type MapPlace, middleOf, type Painted, type Room, type Scenery, type Spot, type Stairs, type Step, type Way } from "../../../src/ui/map";
import type { OwnTheme, ThemeId } from "../../../src/ui/map-themes";
import forest from "./art/forest.webp";
import reef from "./art/reef.webp";
import { lantern } from "./data";

/** Made up for these screens. The real map's steps are worked out in Rust. */
export type Kept = {
  id: string; name: string; inside?: string; indoors?: boolean; theme: ThemeId; own?: OwnTheme;
  places: MapPlace[]; ways: Way[]; moved: Record<string, Spot>; scenery: Scenery[]; painted?: Painted[]; floors: Floor[]; rooms: Room[]; stairs: Stairs[];
};
const plain = { indoors: false, floors: [], rooms: [], stairs: [] };

type Drawn = [name: string, x: number, y: number, wide: number, deep: number, text?: string];
/** A building from its floors. A room with no name is a hall. */
function building(id: string, name: string, inside: string, theme: ThemeId, floors: Record<string, Drawn[]>, stairs: Stairs[], parts: Room[] = []): Kept {
  const rooms: Room[] = [];
  const places: MapPlace[] = [];
  for (const [floor, drawn] of Object.entries(floors)) {
    drawn.forEach(([called, x, y, wide, deep, text], index) => {
      const place = called ? called.toLowerCase().replaceAll(" ", "-") : undefined;
      rooms.push({ id: `${id}-${floor}-${index}`, x, y, wide, deep, floor, ...(place ? { place } : {}) });
      if (place) places.push({ id: place, name: called, floor, been: "Day 3, morning", ...(text ? { text } : {}) });
    });
  }
  return withDoors({ id, name, inside, indoors: true, theme, places, ways: [], moved: {}, scenery: [], floors: Object.keys(floors).map((one) => ({ id: one, name: one })), rooms: [...rooms, ...parts], stairs });
}

/** In the order in which Mara came to know them. The engine leaves out what she does not know. */
const saltmarsh: Kept = {
  ...plain, id: "saltmarsh", name: "Saltmarsh", inside: "world", theme: "country",
  places: [
    { id: "lantern", name: "The Lantern", text: "A crooked inn with one room left. The fire is never quite out.", src: lantern.src, been: "Day 3, evening", building: "house", map: { inside: 2 } },
    { id: "market", name: "Fishmarket Square", text: "Loud until noon. After that only the gulls argue.", icon: "coin", been: "Day 2, morning" },
    { id: "harbour", name: "The harbour", text: "Four boats, and a fifth that nobody claims.", icon: "water", been: "Day 2, dusk" },
    { id: "wood", name: "Lantern Wood", text: "Somebody lights them. Nobody says who.", src: forest, been: "Day 1, afternoon" },
    { id: "light", name: "Carrow Light", text: "It has been lit every night for sixty years.", icon: "flame", building: "tower" },
    { id: "chapel", name: "The drowned chapel", text: "Its bell is heard before a thaw.", src: reef, building: "tower" },
    { id: "mill", name: "Aldous Mill", text: "Wren grew up here and does not talk about it.", icon: "house", building: "house" },
    { id: "stones", name: "The nine stones", text: "Eight, if you count from the north.", icon: "moon", been: "Day 1, noon" },
    { id: "ferry", name: "The old ferry", loose: true, icon: "banner" },
  ],
  ways: [["lantern", "market"], ["lantern", "harbour"], ["lantern", "chapel"], ["market", "wood"], ["harbour", "light"], ["market", "mill"], ["lantern", "stones"], ["wood", "ferry"]],
  moved: { lantern: { x: 0, y: 0 }, market: { x: -0.35, y: 1.05 }, harbour: { x: 0.35, y: -1.2 }, wood: { x: 0.8, y: 1.35 }, chapel: { x: 1.3, y: -0.3 }, light: { x: -0.35, y: -2.35 }, mill: { x: -0.75, y: 2.45 }, stones: { x: -1.25, y: 0.2 }, ferry: { x: 0.95, y: 2.55 } },
  scenery: ([
    ["trees", 0.98, 0.8], ["trees", 0.42, 1.8], ["trees", 1.05, 1.95], ["trees", 1.35, 1.1], ["trees", 1.45, 1.68], ["trees", 0.5, 0.72],
    ["hill", -1.35, -0.5], ["hill", -1.4, 0.85], ["hill", -1.15, 1.45], ["trees", -0.75, -0.35], ["trees", -1.05, 2.95], ["trees", -0.45, -1.75],
    ["house", -0.62, 0.6], ["house", -0.78, 1.42], ["house", -0.1, 1.6], ["house", -0.2, -0.75], ["house", 0.75, -1.5],
    ["water", 1.12, -1.05], ["water", 0.42, -1.95], ["water", 1.75, 0.42], ["water", 0.05, -2.85],
    ["boat", 1.2, -1.72], ["stall", -0.42, 1.42], ["flowers", 0.28, 0.42], ["sign", 0.42, -0.62], ["bench", -0.3, 0.5], ["barrel", 0.62, -0.92],
  ] as const).map(([what, x, y], index) => ({ id: `s${index}`, ...(what === "trees" || what === "hill" || what === "house" || what === "water" ? { kind: what } : { kind: "other" as const, form: what }), x, y })),
};

const world: Kept = {
  ...plain, id: "world", name: "The world", theme: "plain",
  places: [
    { id: "saltmarsh", name: "Saltmarsh", text: "A harbour town that smells of tar and bread.", src: lantern.src, been: "Day 3, evening", map: { inside: 5 } },
    { id: "school", name: "Tidewater School", text: "An example of a building with floors. You draw your own.", icon: "book", been: "Day 3, morning", building: "tower", map: { inside: 0 } },
    { id: "kestrel", name: "Kestrel", text: "Three days along the coast road.", icon: "crown", building: "tower" },
    { id: "pass", name: "The high pass", text: "Closed from the first snow.", icon: "hill" },
  ],
  ways: [["saltmarsh", "school"], ["saltmarsh", "kestrel"], ["kestrel", "pass"]],
  moved: { saltmarsh: { x: -0.6, y: 0.5 }, school: { x: -1.7, y: -0.5 }, kestrel: { x: 0.9, y: -0.2 }, pass: { x: 0.5, y: -1.4 } },
  scenery: ([["hill", -0.2, -1.5], ["hill", 1.15, -1.45], ["hill", -0.75, -1.15], ["water", -1.5, 1.3], ["water", -0.75, 1.5], ["water", 0.1, 1.35], ["boat", -0.35, 1.25], ["trees", 0.35, 0.4], ["trees", 0.8, 0.75], ["trees", -2.2, 0.3], ["trees", 1.6, 0.2]] as const).map(([kind, x, y], index) => ({ id: `w${index}`, kind, x, y })),
};

const school = building("school", "Tidewater School", "world", "plain", {
  "Ground floor": [["", -2, -0.3, 4, 0.6], ["Assembly hall", -2, -2.1, 2.1, 1.8, "Folding chairs, and a curtain that sticks."], ["Music room", 0.1, -2.1, 1.9, 1.8, "One piano. It is never in tune."], ["Canteen", -2, 0.3, 2.3, 1.6, "Thursday is soup."], ["Office", 0.3, 0.3, 1.7, 1.6]],
  "1st floor": [["", -2, -0.3, 4, 0.6], ["Library", -2, -2.1, 1.7, 1.8, "Somebody returns books here that were never lent."], ["Classroom", -0.3, -2.1, 1.2, 1.8], ["Science room", 0.9, -2.1, 1.1, 1.8], ["Art room", -2, 0.3, 1.8, 1.6]],
  "2nd floor": [["", 0, -0.3, 2, 0.6], ["Observatory", 0.3, -2.1, 1.7, 1.8, "The dome opens by hand."]],
}, [{ id: "stairs", x: 1.7, y: 0, floors: ["Ground floor", "1st floor", "2nd floor"] }], [{ id: "stage", x: -1.95, y: -2.05, wide: 2, deep: 0.55, floor: "Ground floor", high: 3 }]);

const inn = building("inn", "The Lantern", "saltmarsh", "country", {
  "Cellar": [["Wine cellar", -1.2, -0.9, 1.6, 1.1, "Older than the inn above it."]],
  "Ground floor": [["", -1.2, 0.2, 2.6, 0.5], ["Common room", -1.2, -1.2, 1.7, 1.4, "The fire is never quite out."], ["Kitchen", 0.5, -1.2, 0.9, 1.4]],
  "Upstairs": [["", -1.2, 0.2, 2.6, 0.5], ["The last room", -1.2, -1.2, 1.3, 1.4, "Its door has no number."], ["Wren’s room", 0.1, -1.2, 1.3, 1.4]],
}, [{ id: "inn-stairs", x: 1.15, y: 0.45, floors: ["Ground floor", "Upstairs"] }, { id: "cellar-stairs", x: -0.95, y: 0, floors: ["Cellar", "Ground floor"] }]);

export const maps: Record<string, Kept> = { world, saltmarsh, inn, school };
/** Where the places of Saltmarsh lie on its painted picture, which is wider than a phone. */
export const onPicture: Kept["moved"] = { lantern: { x: 0, y: 0 }, market: { x: 1.05, y: -0.35 }, harbour: { x: -1.2, y: 0.35 }, wood: { x: 1.35, y: 0.8 }, chapel: { x: -0.3, y: 1.3 }, light: { x: -2.35, y: -0.35 }, mill: { x: 2.45, y: -0.75 }, stones: { x: 0.2, y: -1.25 }, ferry: { x: 2.55, y: 0.95 } };
/** Which place holds which map. */
export const holds: Record<string, string> = { lantern: "inn", saltmarsh: "saltmarsh", school: "school" };
export const start = saltmarsh;

function near(a: number, b: number) {
  return Math.abs(a - b) < 0.03;
}
/** Where two rooms share a wall, the middle of what they share. */
function touch(a: Room, b: Room): Spot | undefined {
  const share = (from: number, long: number, other: number, otherLong: number): [number, number] => [Math.max(from, other), Math.min(from + long, other + otherLong)];
  const [left, right] = share(a.x, a.wide, b.x, b.wide);
  const [top, bottom] = share(a.y, a.deep, b.y, b.deep);
  if (right - left > 0.3) for (const [one, two] of [[a.y + a.deep, b.y], [a.y, b.y + b.deep]] as const) if (near(one, two)) return { x: (left + right) / 2, y: one };
  if (bottom - top > 0.3) for (const [one, two] of [[a.x + a.wide, b.x], [a.x, b.x + b.wide]] as const) if (near(one, two)) return { x: one, y: (top + bottom) / 2 };
  return undefined;
}
/** A door comes by itself where a room touches a hall, or another room if it touches none. */
export function withDoors(kept: Kept): Kept {
  const whole = kept.rooms.filter((one) => one.high === undefined);
  const doors = new Map<string, Spot[]>(whole.map((one) => [one.id, []]));
  for (const [index, a] of whole.entries()) {
    for (const b of whole.slice(index + 1)) {
      if (a.floor !== b.floor) continue;
      const at = touch(a, b);
      const hall = (room: Room) => whole.some((one) => !one.place && one.floor === room.floor && touch(one, room));
      if (at && (!a.place || !b.place || (!hall(a) && !hall(b)))) for (const one of [a, b]) doors.get(one.id)!.push(at);
    }
  }
  const rooms = kept.rooms.map((one) => (doors.has(one.id) ? { ...one, doors: doors.get(one.id)! } : one));
  const named = whole.filter((one) => one.place);
  const ways = named.flatMap((a, index) => named.slice(index + 1).filter((b) => a.floor === b.floor).map((b): Way => [a.place!, b.place!]));
  return { ...kept, rooms, ways };
}
/** Through doors and over stairs. */
export function walkIn({ rooms, stairs, floors }: Kept, from: string, to: string): Step[] | undefined {
  const whole = rooms.filter((one) => one.high === undefined);
  const [first, last] = [from, to].map((place) => whole.find((one) => one.place === place));
  if (!first || !last) return undefined;
  const came = new Map<string, { room: Room; over: Step[] } | undefined>([[first.id, undefined]]);
  const queue = [first];
  for (const room of queue) {
    const go = (next: Room, over: Step[]) => {
      if (came.has(next.id)) return;
      came.set(next.id, { room, over });
      queue.push(next);
    };
    for (const door of room.doors ?? []) for (const next of whole) if (next !== room && next.floor === room.floor && next.doors?.some((one) => near(one.x, door.x) && near(one.y, door.y))) go(next, [{ ...door, floor: room.floor }]);
    for (const { x, y, floors: joined } of stairs) {
      if (!joined.includes(room.floor!) || !inside(room, { x, y })) continue;
      const at = floors.findIndex((one) => one.id === room.floor);
      for (const next of whole) if (joined.includes(next.floor!) && Math.abs(floors.findIndex((one) => one.id === next.floor) - at) === 1 && inside(next, { x, y })) go(next, [{ x, y, floor: room.floor }, { x, y, floor: next.floor }]);
    }
  }
  if (!came.has(last.id)) return undefined;
  const path: Step[] = [{ ...middleOf(last), floor: last.floor }];
  for (let at = came.get(last.id); at; at = came.get(at.room.id)) path.unshift(...at.over);
  return [{ ...middleOf(first), floor: first.floor }, ...path];
}

const over = (a: Room | Drawn4, b: Room) => a.x < b.x + b.wide - 0.02 && a.x + a.wide > b.x + 0.02 && a.y < b.y + b.deep - 0.02 && a.y + a.deep > b.y + 0.02;
type Drawn4 = Spot & { wide: number; deep: number };
/** Rooms where they fit: along a hall, and never on top of each other. */
export function addRooms(kept: Kept, floor: string, count: number, name = (index: number) => `Room ${index + 1}`): { kept: Kept; ids: string[]; first: string } {
  const here = kept.rooms.filter((one) => one.floor === floor && one.high === undefined);
  const made: Room[] = [];
  const places: MapPlace[] = [];
  const add = (at: Drawn4, hall = false) => {
    const id = crypto.randomUUID();
    if (!hall) places.push({ id: `place-${id}`, name: name(places.length + kept.places.filter((one) => one.floor === floor).length), floor, been: "Day 3, evening" });
    made.push({ id, ...at, floor, ...(hall ? {} : { place: `place-${id}` }) });
  };
  if (!here.length && count > 1) {
    const half = Math.ceil(count / 2);
    const below = kept.rooms.find((one) => !one.place && one.high === undefined);
    const hall = below ? { x: below.x, y: below.y, wide: below.wide, deep: below.deep } : { x: -half * 0.65, y: -0.25, wide: half * 1.3, deep: 0.5 };
    add(hall, true);
    for (let index = 0; index < count; index++) {
      const row = index < half ? half : count - half;
      const wide = hall.wide / row;
      add({ x: hall.x + wide * (index < half ? index : index - half), y: index < half ? hall.y - 1.4 : hall.y + hall.deep, wide, deep: 1.4 });
    }
  } else {
    for (let index = 0; index < count; index++) {
      const all = [...here, ...made];
      const [wide, deep] = [1.2, 1];
      if (!all.length) {
        add({ x: -0.8, y: -0.6, wide: 1.6, deep: 1.2 });
        continue;
      }
      const spots = all.flatMap((one) => [
        { x: one.x + one.wide, y: one.y }, { x: one.x - wide, y: one.y }, { x: one.x, y: one.y + one.deep }, { x: one.x, y: one.y - deep }, { x: one.x + one.wide - wide, y: one.y + one.deep }, { x: one.x + one.wide - wide, y: one.y - deep },
      ].map((spot) => ({ ...spot, wide, deep, cost: Math.hypot(spot.x + wide / 2, spot.y + deep / 2) + (one.place ? 1.5 : 0) })));
      add(spots.filter((spot) => !all.some((one) => over(spot, one))).sort((a, b) => a.cost - b.cost).map(({ x, y }) => ({ x, y, wide, deep }))[0]!);
    }
  }
  return { kept: withDoors({ ...kept, places: [...kept.places, ...places], rooms: [...kept.rooms, ...made] }), ids: made.map((one) => one.id), first: places[0]!.id };
}

/** The largest map that may be stored: 200 places and 400 things. */
export const big: Kept = {
  ...plain, id: "big", name: "Two hundred places", theme: "country",
  places: Array.from({ length: 200 }, (_, index) => ({ id: index ? `p${index}` : "lantern", name: `Place ${index + 1}`, building: (["house", "tower", "open"] as const)[index % 3]! })),
  ways: Array.from({ length: 199 }, (_, index) => [index % 20 ? `p${index}` : index > 19 ? `p${index - 19}` : "lantern", `p${index + 1}`] as const),
  moved: Object.fromEntries(Array.from({ length: 200 }, (_, index) => [index ? `p${index}` : "lantern", { x: (index % 20) - 9.5 + (index % 3) * 0.15, y: (Math.floor(index / 20) - 4.5) * 1.3 + (index % 4) * 0.12 }])),
  scenery: Array.from({ length: 400 }, (_, index) => ({ id: `b${index}`, kind: (["trees", "hill", "trees", "house"] as const)[index % 4]!, x: (index % 25) * 0.8 - 9.6 + (index % 3) * 0.2, y: Math.floor(index / 25) * 0.9 - 6.7 + (index % 5) * 0.12 })),
};

/** The same, with 3,000 things that brushes laid. */
export const laid: Kept = {
  ...big, id: "laid",
  scenery: [...big.scenery, ...Array.from({ length: 3000 }, (_, index) => ({ id: `s${index}`, kind: (["trees", "trees", "trees", "house", "lamp"] as const)[index % 5]!, sown: true, size: 0.85 + (index % 7) / 23, x: (index % 60) * 0.34 - 10 + ((index * 37) % 11) * 0.02, y: Math.floor(index / 60) * 0.28 - 7 + ((index * 53) % 13) * 0.015 }))],
};

/** About what a story has after some weeks: 20 places, 60 things, and 300 that brushes laid. */
export const usual: Kept = {
  ...plain, id: "usual", name: "Twenty places", theme: "country",
  places: big.places.slice(0, 20),
  ways: big.ways.filter((_, index) => index < 19 && index % 5 !== 4),
  moved: Object.fromEntries(big.places.slice(0, 20).map(({ id }, index) => [id, { x: (index % 5) - 2 + (index % 3) * 0.15, y: (Math.floor(index / 5) - 1.5) * 1.3 }])),
  scenery: [
    ...big.scenery.slice(0, 60).map((one, index) => ({ ...one, x: (index % 10) * 0.55 - 2.6, y: Math.floor(index / 10) * 0.9 - 2.4 })),
    ...laid.scenery.slice(400, 700).map((one, index) => ({ ...one, x: (index % 25) * 0.21 - 2.6, y: Math.floor(index / 25) * 0.42 - 2.5 })),
  ],
};
