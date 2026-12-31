import { firstMap } from "../../../engine/map";
import { openMap, SavedError } from "../../../engine/saved";
import type { MapOwnThing } from "../../../protocol/MapOwnThing";
import type { SavedRoleplay } from "../../../protocol/SavedRoleplay";
import type { Scene } from "../../../protocol/Scene";
import type { StoryMap } from "../../../protocol/StoryMap";
import type { Data } from "../../data";
import { freshName } from "./making";

/** Something that the user made for the maps of another story. */
export interface Theirs {
  /** A copied story has things with the same ids. */
  key: string;
  /** What that story is called. */
  story: string;
  own: MapOwnThing;
}

/** How it looks. A picture is only ever the same as itself. */
const alike = ({ name, made }: MapOwnThing) =>
  "picture" in made ? made.picture : JSON.stringify([name, made]);

/** All of them, by story. One that does not open is left out. */
export async function madeElsewhere(data: Data, here: string): Promise<Theirs[]> {
  const all = await Promise.all([data.list<SavedRoleplay>("chat"), data.list<Scene>("scene")]);
  const stories = all
    .flat()
    .flatMap((item) => (item.state === "open" && item.id !== here ? [{ id: item.id, name: item.content.name }] : []));
  const found = await Promise.all(
    stories.map(async ({ id, name }) => {
      const item = await data.get<StoryMap>(firstMap(id));
      if (item?.state !== "open") return [];
      try {
        return openMap(JSON.stringify(item.content)).own.map((own) => ({ key: `${id} ${own.id}`, story: name, own }));
      } catch (error) {
        if (error instanceof SavedError) return [];
        throw error;
      }
    }),
  );
  return found.flat().sort((a, b) => a.story.localeCompare(b.story));
}

/** Those that are not here yet, each once, however many stories have it. */
export function newHere(theirs: readonly Theirs[], here: readonly MapOwnThing[]): Theirs[] {
  const seen = new Set(here.map(alike));
  return theirs.filter(({ own }) => {
    const what = alike(own);
    return !seen.has(what) && seen.add(what);
  });
}

interface Target {
  /** Those that are there already, so that no two have one name. */
  there: readonly MapOwnThing[];
  load: (picture: string) => Promise<Uint8Array>;
  /** Saves a picture there, and gives back its id. */
  keep: (bytes: Uint8Array) => Promise<string>;
}
/**
 * Copies of these for another story, each with a new id and a picture that belongs
 * to that story. Nothing joins the two afterwards. They go by the ids that they had,
 * for whoever copies a map on which they stand.
 */
export async function copied(
  things: readonly MapOwnThing[],
  { there, load, keep }: Target,
): Promise<Map<string, MapOwnThing>> {
  const copies = new Map<string, MapOwnThing>();
  for (const { id, name, made } of things) {
    copies.set(id, {
      id: crypto.randomUUID(),
      name: freshName(name, [...there, ...copies.values()]),
      made: "picture" in made ? { picture: await keep(await load(made.picture)) } : made,
    });
  }
  return copies;
}
