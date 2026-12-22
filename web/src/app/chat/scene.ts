import { keptBack, sceneFor } from "../../engine";
import type { ChosenLore } from "../../engine/types/ChosenLore";
import type { KeptBack } from "../../engine/types/KeptBack";
import type { Roleplay } from "../../engine/types/Roleplay";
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
  /** The branch as it is stored, for memory and the Ledger. It differs from `branch`
   * while the group is at several places: that has only what one of them heard. */
  whole: SavedMessage[];
  /** The cast and the personas, by id. */
  pieces: ReadonlyMap<string, Piece>;
  books: readonly StoryBook[];
  /** Whom other people in the story have met, without those who are kept out of sight. */
  met?: readonly string[] | undefined;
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

export const storyOf = ({ roleplay, branch, pieces, books, met }: Moment, seed: number): Story => ({
  roleplay,
  branch,
  characters: [...pieces.values()],
  books: [...books],
  ...(met && { met: [...met] }),
  turn_seed: seed,
});

/** Everybody who is there. */
export const thereIn = ({ cast, playing }: SavedRoleplay): string[] => [
  ...cast.filter(({ place, piece }) => place === "stage" && piece !== playing).map(({ piece }) => piece),
  playing,
];

/** Whom the user plays here has been deleted. */
export class NoPersona extends Error {}
