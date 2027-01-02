import { keptBack, sceneFor } from "../../engine";
import type { ChosenLore } from "../../engine/types/ChosenLore";
import type { DrawnWay } from "../../engine/types/DrawnWay";
import type { Holding } from "../../engine/types/Holding";
import type { KeptBack } from "../../engine/types/KeptBack";
import type { LevelNotes } from "../../engine/types/LevelNotes";
import type { Roleplay } from "../../engine/types/Roleplay";
import type { Same } from "../../engine/types/Same";
import type { ShortHere } from "../../engine/types/ShortHere";
import type { Story } from "../../engine/types/Story";
import type { StoryBook } from "../../engine/types/StoryBook";
import type { Audience } from "../../protocol/Audience";
import type { CloseMenus } from "../../protocol/CloseMenus";
import type { OwnPiece } from "../../protocol/OwnPiece";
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
  /** Whom the user has described anew, while old messages still say what they were. */
  changed?: readonly string[];
  /** Where one can go from a place, by the ways on the map. */
  ways?: readonly DrawnWay[];
  /** What ties lead to and is not in the story, if its name may be told. */
  beyond?: readonly string[];
  /** What the user wants in all their stories of each level. The engine sends the one
   * that counts, and none where others play. */
  levels?: Readonly<LevelNotes> | undefined;
  /** What the user set for close moments, empty menus too. Undefined where others play,
   * and while they can't be read: then nothing of it counts. */
  close?: Readonly<CloseMenus> | undefined;
}

/** For so many messages an AI is told that somebody was described anew. After that,
 * enough of them go by it. */
const NEWS_FOR = 30;

/** Those whom the user has described anew in this story since most of it was written. */
export function describedAnew(
  messages: readonly SavedMessage[],
  own: readonly OwnPiece[],
  holding: readonly Holding[],
): string[] {
  const byId = new Map(own.map((one) => [one.id, one]));
  return holding.flatMap(({ piece, version }) => {
    const one = byId.get(version);
    if (!one || one.by !== "person" || one.what === "lore") return [];
    const since = messages.filter(({ written }) => written > one.written).length;
    return since < messages.length && since < NEWS_FOR ? [piece] : [];
  });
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

/** A line about somebody who turned out to be another is about that one. */
function asOne(close: Readonly<CloseMenus>, same: readonly Same[]): CloseMenus {
  const who = (id: string | null) => same.find(({ piece }) => piece === id)?.is ?? id;
  const menu = (one: CloseMenus["nsfw"]) => ({ ...one, fields: one.fields.map((field) => ({ ...field, who: who(field.who) })) });
  return same.length ? { ...close, nsfw: menu(close.nsfw), edge: menu(close.edge) } : { ...close };
}

/** For the engine. */
export const storyOf = (
  { roleplay, branch, user, pieces, books, short = [], met, changed, ways, beyond, levels, close, same = [] }: Omit<Moment, "same" | "short" | "whole" | "group"> & Partial<Pick<Moment, "same" | "short">>,
  seed: number,
): Story => ({
  roleplay,
  branch,
  characters: peopleIn({ pieces }),
  books: [...books],
  ...(met && { met: [...met] }),
  short: [...short],
  ...(changed && { changed: [...changed] }),
  ...(ways?.length && { ways: [...ways] }),
  ...(beyond?.length && { beyond: [...beyond] }),
  ...(levels && { levels: { ...levels } }),
  ...(close && { close: asOne(close, same) }),
  user,
  turn_seed: seed,
});

/** Whom the user plays here has been deleted. */
export class NoPersona extends Error {}
