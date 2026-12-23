import type { Ground } from "../../engine/types/Ground";
import type { MapGround } from "../../protocol/MapGround";
import type { MapPlace } from "../../protocol/MapPlace";
import type { MapThingKind } from "../../protocol/MapThingKind";
import { themeCalled } from "../../ui/ground";
import type { ThemeId } from "../../ui/map-themes";

/** More only make a picture muddled. */
const MOST_PLACES = 12;

const COUNTRY: Record<ThemeId, string> = {
  plain: "",
  country: "Green countryside.",
  desert: "A desert.",
  city: "A modern city.",
  snow: "Snow and ice.",
  sea: "The bottom of the sea.",
  space: "Somewhere in space.",
};

const GROUNDS: Partial<Record<MapGround, string>> = {
  water: "water",
  growth: "woods and green",
  paved: "paved streets",
  open: "bare ground",
  rise: "hills",
  building: "buildings",
  wall: "walls",
};

const THINGS: Partial<Record<MapThingKind & string, string>> = {
  tall_plant: "trees",
  low_plant: "bushes",
  rock: "rocks",
  light: "lamps",
  dwelling: "houses",
  fire: "a fire",
  crossing: "a bridge",
};

/**
 * What a picture service is told of one floor of a map, for the user to read and
 * change first. Give it only what the persona knows, as `MapPage.toTell` does.
 */
export function describeMap(
  ground: Ground,
  floor: string,
  nameOf: (place: MapPlace) => string,
): string {
  const here = <T extends { floor: string }>(all: readonly T[]) =>
    all.filter((one) => one.floor === floor);
  const shapes = here(ground.shapes);
  const isInside = shapes.some((one) => one.ground === "room") || ground.floors.length > 1;
  const spots = here(ground.spots).slice(0, MOST_PLACES);
  const places = spots.map(({ place }) => nameOf(place));

  const kinds = [
    ...here(ground.things).map(({ thing }) => thing),
    ...here(ground.sown).flatMap(({ mix }) => mix.map(({ thing }) => thing)),
  ];
  const seen = new Set([
    ...shapes.flatMap((one) => (one.ground && GROUNDS[one.ground]) || []),
    ...kinds.flatMap((kind) => (typeof kind === "string" && THINGS[kind]) || []),
  ]);
  const lines = [
    isInside
      ? "A painted floor plan of the inside of a building, seen straight from above."
      : "A painted map of a landscape, seen straight from above.",
    COUNTRY[themeCalled(ground.theme.from)],
    places.length ? `${isInside ? "Rooms" : "Places"}: ${places.join(", ")}.` : "",
    seen.size ? `There are ${[...seen].join(", ")}.` : "",
    "Soft edges, calm colours, no people, no writing.",
  ];
  return lines.filter(Boolean).join("\n");
}
