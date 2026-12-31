import type { MapOwnThing } from "../../protocol/MapOwnThing";
import type { StoryMap } from "../../protocol/StoryMap";

/** All pictures that belong to its record. */
export const picturesOf = ({ floors, own }: StoryMap): string[] => [
  ...floors.flatMap(({ picture }) => picture ?? []),
  ...own.flatMap(({ made }) => ("picture" in made ? made.picture : [])),
];

/** Stands for a thing of somebody's own whose picture is not there. */
const PLAIN: MapOwnThing["made"] = { form: { form: "", colours: [], size: 100, tall: 100 } };

/** The map with these pictures in place of its own, by their ids. Null for one that is gone. */
export function mapWith(map: StoryMap, saved: ReadonlyMap<string, string | null>): StoryMap {
  const now = (id: string) => (saved.has(id) ? saved.get(id)! : id);
  return {
    ...map,
    floors: map.floors.map((floor) => ({ ...floor, picture: floor.picture && now(floor.picture) })),
    own: map.own.map((one) => {
      if (!("picture" in one.made)) return one;
      const picture = now(one.made.picture);
      return { ...one, made: picture ? { picture } : PLAIN };
    }),
  };
}

/** The map as it is now, with the pictures of the other one. */
export function withThese(now: StoryMap, other: StoryMap): StoryMap {
  const floors = new Map(other.floors.map(({ id, picture }) => [id, picture]));
  const own = new Map(other.own.map(({ id, made }) => [id, made]));
  return {
    ...now,
    floors: now.floors.map((floor) => ({ ...floor, picture: floor.picture ?? floors.get(floor.id) ?? null })),
    own: now.own.map((one) => {
      const made = own.get(one.id);
      return made && "picture" in made ? { ...one, made } : one;
    }),
  };
}
