import type { IconName } from "./icons";
import { DOOR, passes } from "./map";
import type { Kind, Made, MapPerson, MapPlace, Painted, Pin, Room, Scenery, Spot, Stairs, Way } from "./map";
import { buildings, colourOf, type MapTheme, type OwnTheme, type Paint, paints, type ThemeId, themeOf, themes, trees } from "./map-themes";
import { entryOf, recipes, type Solid, usualFor } from "./map-things";

/** A place as the stored map names it. */
type Name = `piece:${string}` | `loose:${string}`;
type Point = [number, number];
type ThingKind =
  | "way_out" | "door" | "tall_plant" | "low_plant" | "rock" | "light" | "seat" | "vehicle" | "container" | "sign" | "landmark" | "dwelling" | "machine" | "crossing" | "fire" | "other"
  | { own: string };
type Usual = { part: string; word: string };

/** What may be drawn of one map, as the engine gives it. Everything that is not drawn is left out here. */
export type Ground = {
  theme: { from: string; colours: readonly Usual[]; forms: readonly Usual[] };
  floors: readonly { id: string; name: string }[];
  stairs: readonly { id: string; at: Point; floors: readonly string[] }[];
  spots: readonly { place: Name; at: Point; floor: string }[];
  within: readonly { place: Name; inside: Name }[];
  ways: readonly { from: Name; to: Name; points: readonly Point[] }[];
  shapes: readonly {
    id: string; ground: "ground" | "paved" | "water" | "growth" | "open" | "rise" | "building" | "wall" | "room" | null;
    edges: readonly (readonly Point[])[]; line: boolean; width: number; height: number; name: string; colour: string; floor: string; belongs: Name | null;
  }[];
  things: readonly { id: string; thing: ThingKind; form: string; colour: string; at: Point; size: number; turn: number; floor: string }[];
  sown: readonly { id: string; mix: readonly { thing: ThingKind; form: string; colour: string }[]; laid: readonly (readonly [number, number, number, number, number])[]; floor: string }[];
  markers: readonly { id: string; sign: string; own?: string | null; colour: string; note: string; at: Point; floor: string }[];
};
/** A kind of thing that the person made. */
export type OwnThing = {
  id: string; name: string;
  made:
    | { form: { form: string; colours: readonly Usual[]; size: number; tall: number } }
    | { solids: readonly Solid[] }
    | { outline: { points: readonly Point[]; colour: string; upright: boolean; thick: number } }
    | { picture: string };
};
/** Something that can be picked, as the stored map names it. */
export type Item = { place: Name } | { shape: string } | { thing: string } | { stairs: string } | { marker: string } | { laid: Laid };
/** One of the many that a brush laid. It has no name of its own. */
export type Laid = { sown: string; at: Point };

/** One step on the screen, in numbers of the stored map. */
export const STEP = 500;
const HALF = 2048;
export const toSpot = ([x, y]: readonly [number, number]): Spot => ({ x: (x - HALF) / STEP, y: (y - HALF) / STEP });
const whole = (value: number) => Math.max(0, Math.min(4095, Math.round(value * STEP + HALF)));
export const toPoint = ({ x, y }: Spot): Point => [whole(x), whole(y)];
/** No map goes that far. */
export const isPast = ({ x, y }: Spot): boolean => Math.max(Math.abs(x), Math.abs(y)) * STEP > HALF;
/** How far, in numbers of the stored map. */
export const toFar = (steps: number) => Math.max(0, Math.min(4095, Math.round(steps * STEP)));

/** Every word may come from a file or an AI, so one such as "constructor" finds nothing. */
const at = <T>(list: Partial<Record<string, T>>, word: string): T | undefined => (Object.hasOwn(list, word) ? list[word] : undefined);
const kinds: Partial<Record<string, Kind>> = { way_out: "exit", tall_plant: "trees", low_plant: "bush", rock: "rock", light: "lamp", dwelling: "house", fire: "fire" };
/** Things that have a drawing of their own by the word for their form. */
const forms: Partial<Record<string, Kind>> = { well: "well", boat: "boat" };
/** The signs that a marker can have, by the word that is stored. */
const signs: Partial<Record<string, IconName>> = { danger: "skull", quest: "scroll", home: "home", secret: "eye", heart: "heart", question: "info", star: "star", shield: "shield", sword: "sword", key: "key", coin: "coin", water: "water", fire: "flame", door: "door", book: "book", food: "bell", crown: "crown" };

export const signOf = (sign: string): IconName => at(signs, sign) ?? "pin";

/** How `MapThing` draws a kind of thing that the app has. */
export const kindOf = (thing: string, form = ""): Kind => at(forms, form) ?? at(kinds, thing) ?? "other";

/** Which map colour a part's word changes. */
const parts: Partial<Record<string, keyof Paint>> = {
  background: "back", ground: "land", growth: "leaf", paved: "stone", rise: "hill", building: "roof", room: "wall",
  tall_plant: "leaf", low_plant: "dark", rock: "stone", dwelling: "roof", light: "lamp",
};
const same = (word: string) => word.toLowerCase().replace(/[^a-z]/g, "");
const ids = Object.keys(themes) as ThemeId[];
/** The app's theme with this word, by its id or its name. An unknown one is the plain one. */
export const themeCalled = (word: string): ThemeId => ids.find((one) => one === word || same(themes[one].name) === same(word)) ?? "plain";
/** What the person changed, as `MapLook` wants it. */
export function ownOf({ colours, forms }: Pick<Ground["theme"], "colours" | "forms">): OwnTheme {
  const own: OwnTheme = {};
  for (const { part, word } of colours) {
    const name = at(parts, part) ?? paints.find((one) => one === part);
    if (name && /^#[0-9a-f]{6}$/i.test(word)) own.colours = { ...own.colours, [name]: word };
  }
  for (const { part, word } of forms) {
    const [tree, house] = [trees.find((one) => one === word), buildings.find((one) => one === word)];
    if (part === "tall_plant" && tree) own.tree = tree;
    if (part === "dwelling" && house) own.house = house;
  }
  return own;
}
/** The other way round, for storing it. */
export const usualsOf = ({ colours = {}, tree, house }: OwnTheme): { colours: Usual[]; forms: Usual[] } => ({
  colours: Object.entries(colours).map(([part, word]) => ({ part, word })),
  forms: [...(tree ? [{ part: "tall_plant", word: tree }] : []), ...(house ? [{ part: "dwelling", word: house }] : [])],
});

/** Ground that nobody built has no corners. */
const soft: ReadonlySet<string | null> = new Set(["ground", "water", "growth", "open", "rise"]);
/** More corners than this are round enough. */
const FINE = 40;
/** The same line with each corner cut off, `times` over. A closed one has no ends to keep. */
function rounded(edge: readonly Spot[], closed: boolean, times: number): readonly Spot[] {
  let line = edge;
  for (let time = 0; time < times && line.length > (closed ? 4 : 2) && line.length <= FINE; time++) {
    const cut = line.flatMap((a, index) => {
      const b = line[index + 1] ?? (closed ? line[0] : undefined);
      return b ? [0.25, 0.75].map((part) => ({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part })) : [];
    });
    line = closed ? cut : [line[0]!, ...cut.slice(1, -1), line.at(-1)!];
  }
  return line;
}

export type Drawn = {
  theme: MapTheme; indoors: boolean;
  places: MapPlace[]; ways: Way[]; moved: Record<string, Spot>; people: MapPerson[];
  floors: Ground["floors"]; rooms: Room[]; stairs: Stairs[]; scenery: Scenery[]; pins: Pin[];
};
/**
 * The stored map as `StoryMap` draws it. `places` say what is known about each
 * place, by its name on the map. `pictures` are those of the person's own things.
 */
export function drawnFrom(ground: Ground, places: readonly MapPlace[], people: readonly MapPerson[], own: readonly OwnThing[] = [], pictures: Readonly<Record<string, string>> = {}): Drawn {
  // A map with one floor needs no list of them.
  const floors = ground.floors.length > 1 ? ground.floors : [];
  const on = (floor: string) => (floors.length ? { floor } : {});
  const spots = new Map<string, { at: Point; floor: string }>(ground.spots.map((one) => [one.place, one]));
  const outer = new Map<string, string>(ground.within.map(({ place, inside }) => [place, inside]));
  /** The place that has a mark here. */
  const marked = (place: string) => {
    let at = place;
    for (let deep = 0; !spots.has(at) && outer.has(at) && deep < 9; deep++) at = outer.get(at)!;
    return at;
  };
  const doors = ground.things.filter((one) => one.thing === "door").map(({ at, floor }) => ({ at: toSpot(at), floor }));
  const indoors = ground.shapes.some((one) => one.ground === "room");
  const rooms = ground.shapes.map((one): Room => {
    const edges = one.edges.map((edge) => edge.map(toSpot));
    const [xs, ys] = [edges.flat().map(({ x }) => x), edges.flat().map(({ y }) => y)];
    const [left, top] = [least(xs), least(ys)];
    const room = one.ground === "room";
    const isSoft = soft.has(one.ground) || (one.line && one.ground === "paved");
    return {
      id: one.id, x: left, y: top, wide: -least(xs.map((x) => -x)) - left, deep: -least(ys.map((y) => -y)) - top, edges: isSoft ? edges.map((edge) => rounded(edge, !one.line, one.line ? 3 : 2)) : edges, ...on(one.floor),
      ...(room ? { doors: doorsOf(edges, doors.filter(({ floor }) => floor === one.floor)) } : indoors && one.ground === "ground" && one.height && !one.line ? {} : { ground: one.ground === null ? "colour" : one.ground as Exclude<typeof one.ground, "room" | null> }),
      ...((room || one.ground === "building") && one.belongs && spots.has(one.belongs) ? { place: one.belongs } : {}),
      ...(one.line ? { line: one.width ? one.width / STEP : one.ground === "wall" ? 0.06 : 0.16 } : {}),
      ...(one.height && !room ? { high: one.height } : {}),
      ...(one.colour ? { colour: one.colour } : {}), ...(one.name ? { name: one.name } : {}),
    };
  });
  const things = new Map(own.map((one) => [one.id, one]));
  const made = new Map<string, Partial<Scenery>>();
  const ownLook = (id: string): Partial<Scenery> => {
    const known = made.get(id);
    if (known) return known;
    const one = things.get(id);
    const look: Partial<Scenery> = !one ? {} : { name: one.name, ...lookOf(one.made, pictures) };
    made.set(id, look);
    return look;
  };
  /** The picture that stands for a sign, if that is what the person made. */
  const signed = (id: string | null | undefined) => {
    const { made } = id ? ownLook(id) : {};
    return made && "src" in made ? { src: made.src } : {};
  };
  const theme = themeOf(themeCalled(ground.theme.from), ownOf(ground.theme));
  const scene = (thing: ThingKind, word: string, colour: string): Pick<Scenery, "kind"> & Partial<Scenery> => {
    const own = typeof thing === "string" ? undefined : ownLook(thing.own);
    const kind = typeof thing === "string" ? kindOf(thing, word) : "other";
    const isKnown = own || kind !== "other" || entryOf(word);
    const form = isKnown ? word : (usualFor(thing as string, theme.house === "block") ?? word);
    return { kind, ...(form ? { form } : {}), ...(colourOf(colour) ? { colour } : {}), ...own };
  };
  const turned = (degrees: number) => (degrees ? { turn: (degrees * Math.PI) / 180 } : {});
  return {
    theme,
    indoors,
    places: places.filter((one) => spots.has(one.id)).map((one) => ({ ...one, ...on(spots.get(one.id)!.floor) })),
    moved: Object.fromEntries(ground.spots.map((one) => [one.place, toSpot(one.at)])),
    ways: ground.ways.map(({ from, to, points }): Way => [from, to, points.map(toSpot)]),
    people: people.map((one) => ({ ...one, place: marked(one.place), ...(one.heading ? { heading: { ...one.heading, to: marked(one.heading.to) } } : {}) })).filter((one) => one.somewhere || one.heading?.path || spots.has(one.place)),
    floors, rooms,
    stairs: ground.stairs.map(({ id, at, floors }) => ({ id, ...toSpot(at), floors })),
    scenery: [
      ...ground.sown.flatMap(({ id, mix, laid, floor }) => laid.flatMap(([x, y, which, size, turn], index): Scenery[] => {
        const one = mix[which];
        if (!one) return [];
        const look = scene(one.thing, one.form, one.colour);
        return [{ ...look, ...toSpot([x, y]), id: `${id}:${index}`, sown: true, size: ((look.size ?? 1) * size) / 100, ...turned(turn), ...on(floor) }];
      })),
      ...ground.things.filter((one) => one.thing !== "door").map((one): Scenery => {
        const look = scene(one.thing, one.form, one.colour);
        return { ...look, id: one.id, ...toSpot(one.at), size: ((look.size ?? 1) * one.size) / 100, ...turned(one.turn), ...on(one.floor) };
      }),
    ],
    pins: ground.markers.map(({ id, sign, own, colour, note, at, floor }) => ({ id, ...toSpot(at), icon: signOf(sign), ...signed(own), ...(note ? { note } : {}), ...(colour ? { colour } : {}), ...on(floor) })),
  };
}
/** As many doors as one room can have. Somebody else's map can hold hundreds in one wall. */
const mostDoors = 60;
/** The doors in the walls of this room. */
function doorsOf(edges: readonly Spot[][], doors: readonly { at: Spot }[]): Spot[] {
  const found: Spot[] = [];
  const all = edges.flat();
  const [left, top] = [least(all.map(({ x }) => x)) - DOOR, least(all.map(({ y }) => y)) - DOOR];
  const [right, bottom] = [DOOR - least(all.map(({ x }) => -x)), DOOR - least(all.map(({ y }) => -y))];
  for (const { at } of doors) {
    if (found.length === mostDoors) break;
    if (at.x < left || at.x > right || at.y < top || at.y > bottom) continue;
    if (edges.some((edge) => edge.some((a, index) => passes(at, a, edge[(index + 1) % edge.length]!) < DOOR))) found.push(at);
  }
  return found;
}
const least = (all: readonly number[]) => all.reduce((a, b) => Math.min(a, b), Infinity);

/** How something is drawn that a person made. `pictures` are the addresses of its pictures, by their id. */
export function lookOf(made: OwnThing["made"], pictures: Readonly<Record<string, string>> = {}): Partial<Scenery> {
  if ("form" in made) {
    const { form, colours, size, tall } = made.form;
    const entry = entryOf(form);
    const words = new Map(colours.map(({ part, word }) => [part, word]));
    if (!entry) {
      // Without a recipe it is drawn by hand, in one colour.
      const kind = trees.some((one) => one === form) ? "trees" : buildings.some((one) => one === form) ? "house" : "other";
      const colour = colours[0]?.word;
      return { kind, form, size: size / 100, ...(colour ? { colour } : {}) };
    }
    const solids = recipes[entry.id].map((one): Solid => ({ ...one, colour: colourOf(words.get(one.colour)) ? words.get(one.colour)! : one.colour }));
    return { made: { solids, tall: tall / 100 }, size: size / 100 };
  }
  if ("solids" in made) return { made: { solids: made.solids } };
  if ("picture" in made) return pictures[made.picture] ? { made: { src: pictures[made.picture]! } } : {};
  // On a sheet as large as a map: only its form counts here. It stands on its lowest point.
  const { points, colour, upright, thick } = made.outline;
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [left, right, top, bottom] = [least(xs), -least(xs.map((x) => -x)), least(ys), -least(ys.map((y) => -y))];
  const scale = 105 / Math.max(1, right - left, bottom - top);
  const near = (value: number) => Math.round(value * scale * 10) / 10;
  const outline: Made = { colour, upright, thick, outline: points.map(([x, y]) => ({ x: near(x - (left + right) / 2), y: near(y - bottom) })) };
  return { made: outline };
}

/** What the person picked, from the id that `StoryMap` gives. */
export function itemOf(ground: Ground, id: string | undefined): Item | undefined {
  if (id === undefined) return undefined;
  const place = ground.spots.find((one) => one.place === id)?.place;
  if (place) return { place };
  if (ground.shapes.some((one) => one.id === id)) return { shape: id };
  if (ground.things.some((one) => one.id === id)) return { thing: id };
  if (ground.stairs.some((one) => one.id === id)) return { stairs: id };
  if (ground.markers.some((one) => one.id === id)) return { marker: id };
  const end = id.lastIndexOf(":");
  const sown = id.slice(0, end);
  const laid = ground.sown.find((one) => one.id === sown)?.laid[Number(id.slice(end + 1))];
  return laid && { laid: { sown, at: [laid[0], laid[1]] } };
}
/** The id that `StoryMap` has for it. */
export function idOf(item: Item | undefined, laid: Ground["sown"] = []): string | undefined {
  if (!item) return undefined;
  if (!("laid" in item)) return Object.values(item)[0];
  const { sown, at } = item.laid;
  const index = laid.find((one) => one.id === sown)?.laid.findIndex(([x, y]) => x === at[0] && y === at[1]) ?? -1;
  return index < 0 ? undefined : `${sown}:${index}`;
}
/** One stroke of a finger, while it is not stored yet. Things show themselves as they are laid. */
export const strokeOf = (line: readonly Spot[], brush: { hold: string; ground: NonNullable<Painted["ground"]>; colour: string; wide: number; wipe: boolean }): Painted | undefined =>
  line.length && brush.hold !== "things" ? { id: "stroke", wide: brush.wide, line, ...(brush.wipe ? { colour: "back" } : brush.hold === "ground" ? { ground: brush.ground } : { colour: brush.colour }) } : undefined;
