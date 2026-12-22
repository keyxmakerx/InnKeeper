/**
 * Stories that come with the app, so that a new person has something to play.
 * They are ordinary published items, and opening one makes a private copy.
 */
import { checkStory, copyStory } from "../../../engine";
import type { Copied } from "../../../engine/types/Copied";
import type { Kind } from "../../../protocol/Kind";
import type { PublicStory } from "../../../protocol/PublicStory";

export interface Example {
  /** Stays the same when the story is renamed. */
  id: string;
  /** What a list shows. The story itself is only fetched when it is opened. */
  name: string;
  summary: string;
  tags: string[];
  /** Everyone in the cast, for a line such as "with Marta, Osric and Pim". */
  cast: string[];
  load: () => Promise<{ default: unknown }>;
}

export const examples: Example[] = [
  {
    id: "lantern-inn",
    name: "Snowed In at the Lantern",
    summary:
      "A mountain inn, a storm that will not stop, and three people who are each hiding something small.",
    tags: ["cosy", "fantasy", "secrets"],
    cast: ["Marta Quill", "Osric Vane", "Pim Hallow"],
    load: () => import("./lantern-inn.json"),
  },
  {
    id: "station-nine",
    name: "Dead Air at Station Nine",
    summary:
      "Four people and a tired computer at the edge of the map. This morning the radio answered in your own voice.",
    tags: ["science fiction", "mystery", "crew"],
    cast: ["Ines Duarte", "Tolly Reeve", "Dr. Yun Sorel", "HOB"],
    load: () => import("./station-nine.json"),
  },
  {
    id: "marrow-street",
    name: "The Key to Marrow Street",
    summary:
      "You inherit a second-hand bookshop from someone you never met. It comes with a cat, a tenant and a locked room.",
    tags: ["modern", "mystery", "comfort"],
    cast: ["Dev Anand", "Ruth Castellan", "Noor Halabi"],
    load: () => import("./marrow-street.json"),
  },
];

/** Whom the copies name as the one who made them. */
export const MADE_BY = "InnKeeper";

export async function readExample(example: Example): Promise<PublicStory> {
  const story = (await example.load()).default as PublicStory;
  checkStory(story, false, 0);
  return story;
}

/** Records for the caller to save. `kinds` are the user's own. */
export async function copyExample(example: Example, kinds: Kind[]): Promise<Copied> {
  return copyStory(await readExample(example), MADE_BY, kinds);
}
