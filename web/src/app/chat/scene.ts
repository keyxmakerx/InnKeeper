import { keptBack, sceneFor } from "../../engine";
import type { ChosenLore } from "../../engine/types/ChosenLore";
import type { KeptBack } from "../../engine/types/KeptBack";
import type { Roleplay } from "../../engine/types/Roleplay";
import type { Same } from "../../engine/types/Same";
import type { ShortHere } from "../../engine/types/ShortHere";
import type { Story } from "../../engine/types/Story";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Audience } from "../../protocol/Audience";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";

/** A roleplay as it stands, for one turn. */
export interface Moment {
  roleplay: SavedRoleplay;
  /** The whole branch, oldest first, hidden messages included. The engine
   * decides what each AI may read. */
  branch: SavedMessage[];
  /** The same branch as it is stored, with what this group has not heard. For what
   * was made from it, such as memories. Never for a request as it is. */
  whole: SavedMessage[];
  /** Whose view it is: a group in another place, or null for the one on stage. */
  group: string | null;
  /** Only where nobody plays here but other people. The engine says who that is. */
  user?: string | null;
  /** The cast and the personas as they are in the story, by id. Whoever turned out
   * to be another is under both ids, so take them from `peopleIn`. */
  pieces: ReadonlyMap<string, Piece>;
  books: readonly StoryBook[];
  /** Those who turned out to be another. */
  same: readonly Same[];
  /** Whom other people in the story have met, without those who are kept out of sight. */
  met?: readonly string[] | undefined;
  /** What an AI is sent in place of a long text. The person never sees these there. */
  short: readonly ShortHere[];
}

/** Everyone once. */
export const peopleIn = ({ pieces }: Pick<Moment, "pieces">): Piece[] => [
  ...new Set(pieces.values()),
];

/** Who is there, whoever the user plays last. */
export const hereIn = ({ cast, playing }: SavedRoleplay): string[] => [
  ...cast.flatMap(({ place, piece }) => (place === "stage" && piece !== playing ? [piece] : [])),
  playing,
];

/** What somebody is called, if they are here. */
export function calledIn(pieces: Moment["pieces"], id: string): string | undefined {
  const piece = pieces.get(id);
  return piece?.voice?.called || piece?.name || undefined;
}

/** A new one for every turn, also when a reply is written again. */
export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

/**
 * What the AI that writes as `voice` may be told, and nothing else. Make a new
 * one for every voice. Never put a prompt together from pieces in any other way,
 * because only the engine knows who may read which section and message.
 * `chosen` is the lore that the scene director chose for this reply.
 */
export function sceneOf(
  moment: Moment,
  voice: Audience,
  seed: number,
  chosen?: ChosenLore,
): Roleplay {
  const scene = sceneFor({ ...storyOf(moment, seed), chosen }, voice);
  if (!scene) throw new NoPersona();
  return scene;
}

/** What `voice` is not given at all. Only for the user's own eyes. */
export const keptFrom = (moment: Moment, voice: Audience): KeptBack[] =>
  keptBack(storyOf(moment, 0), voice);

/** For the engine. */
export const storyOf = (
  { roleplay, branch, user, pieces, books, short = [], met }: Omit<Moment, "same" | "short" | "whole" | "group"> & Partial<Pick<Moment, "short">>,
  seed: number,
): Story => ({
  roleplay,
  branch,
  characters: peopleIn({ pieces }),
  books: [...books],
  ...(met && { met: [...met] }),
  short: [...short],
  user,
  turn_seed: seed,
});

/** Whom the user plays here has been deleted. */
export class NoPersona extends Error {}
