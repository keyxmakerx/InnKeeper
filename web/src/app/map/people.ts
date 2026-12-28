import type { Ground } from "../../engine/types/Ground";
import type { Route } from "../../engine/types/Route";
import type { ShownPerson } from "../../engine/types/ShownPerson";
import type { MapPlace } from "../../protocol/MapPlace";
import { toSpot } from "../../ui/ground";
import type { MapPerson, Step } from "../../ui/map";
import { lengthOf } from "../../ui/walk";

type Lies = Pick<Ground, "spots" | "within">;
export const isOn = ({ spots, within }: Lies, place: MapPlace): boolean =>
  spots.some((one) => one.place === place) || within.some((one) => one.place === place);

/** The place on this map that somebody there stands at. Undefined if it lies outside. */
function seenFrom(ground: Ground, maps: readonly Ground[], place: MapPlace | null) {
  let at = place;
  // A map can lie in a place of another one. Nine are more than there can be.
  for (let deep = 0; at !== null && deep < 9; deep++) {
    const here = at;
    if (isOn(ground, here)) return here;
    at = maps.find((map) => isOn(map, here))?.inside ?? null;
  }
  return undefined;
}

/** What of a walk shows on this map now: the line across it, and how much of that is done. */
function across({ legs }: Route, begun: number, map: string) {
  let before = 0;
  let now = legs.findIndex(({ messages }) => {
    if (begun < before + messages) return true;
    before += messages;
    return false;
  });
  if (now < 0) now = legs.length - 1;
  const leg = legs[now];
  if (!leg) return undefined;
  if (leg.map !== map) return { outside: leg.map };
  let [first, last] = [now, now];
  while (legs[first - 1]?.map === map) first -= 1;
  while (legs[last + 1]?.map === map) last += 1;
  const steps = (from: number, to: number): Step[] =>
    legs
      .slice(from, to)
      .flatMap(({ points, floor }) => points.map((point) => ({ ...toSpot(point), floor })));
  const path = steps(first, last + 1);
  const part = leg.messages ? Math.min(1, Math.max(0, begun - before) / leg.messages) : 1;
  const own = lengthOf(steps(now, now + 1));
  const behind = lengthOf(steps(first, now + 1)) - own;
  const all = lengthOf(path);
  return { path, done: all ? (behind + own * part) / all : 1 };
}

/** Somebody by name, as the page shows them. */
export type Face = Pick<MapPerson, "name" | "src" | "accent">;

/**
 * Who is on this map and where, for every look of it. Whoever is in a place with a
 * map of its own stands at that place, and `inside` counts them.
 */
export function peopleOn(
  ground: Ground,
  maps: readonly Ground[],
  people: readonly ShownPerson[],
  self: string,
  faceOf: (id: string) => Face,
): { people: MapPerson[]; inside: ReadonlyMap<string, number> } {
  const inside = new Map<string, number>();
  const standing = (place: MapPlace | null) => {
    const at = seenFrom(ground, maps, place);
    if (at && place && !isOn(ground, place)) inside.set(at, (inside.get(at) ?? 0) + 1);
    return at && { place: at };
  };
  const shown = people.flatMap((one): MapPerson[] => {
    const { id, walk, here, said, seen } = one;
    const at = one.room ?? one.at;
    const isPast = !here && !said && !one.shown && !walk && id !== self;
    const person = {
      id,
      ...faceOf(id),
      ...(id === self ? { self: true } : {}),
      ...(said ? { said: true } : {}),
      ...(isPast ? { seen: seen?.moment.time ?? "" } : {}),
      ...(one.shown ? { revealed: true } : {}),
    };
    if (one.somewhere) return [{ ...person, place: "", somewhere: true }];
    if (!walk) {
      const stands = standing(at);
      return stands ? [{ ...person, ...stands }] : [];
    }
    const from = seenFrom(ground, maps, walk.from) ?? "";
    const to = seenFrom(ground, maps, walk.to) ?? "";
    const way = walk.route && across(walk.route, walk.begun, ground.map);
    if (way?.path) return [{ ...person, place: from, heading: { to, path: way.path, done: way.done } }];
    if (way) {
      // They walk on a map that lies in a place of this one, or on one around it.
      const stands = standing(maps.find(({ map }) => map === way.outside)?.inside ?? null);
      return stands ? [{ ...person, ...stands }] : [];
    }
    return from ? [{ ...person, place: from, heading: { to, done: walk.begun / walk.takes } }] : [];
  });
  return { people: shown, inside };
}
