import { sceneFor } from "../../engine";
import type { Roleplay } from "../../engine/types/Roleplay";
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
  /** The cast and the personas, by id. */
  pieces: ReadonlyMap<string, Piece>;
  books: readonly StoryBook[];
}

/** A new one for every turn, also when a reply is written again. */
export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

/**
 * What the AI that writes as `voice` may be told, and nothing else. Make a new
 * one for every voice. Never put a prompt together from pieces in any other way,
 * because only the engine knows who may read which section and message.
 */
export function sceneOf(moment: Moment, voice: Audience, seed: number): Roleplay {
  const { roleplay, branch, pieces, books } = moment;
  const scene = sceneFor(
    {
      roleplay,
      branch,
      characters: [...pieces.values()],
      books: [...books],
      fits: [],
      turn_seed: seed,
    },
    voice,
  );
  if (!scene) throw new NoPersona();
  return scene;
}

export type Length = "shorter" | "longer";

/** The scene for a reply that is to be shorter or longer than the last try. */
export function withLength(scene: Roleplay, wish: Length | undefined): Roleplay {
  if (!wish) return scene;
  const length = wish === "shorter" ? "short" : "long";
  const cast = scene.cast.map((member) => ({ ...member, length }) as const);
  return { ...scene, cast, length, narrator_length: length };
}

/** Whom the user plays here has been deleted. */
export class NoPersona extends Error {}
