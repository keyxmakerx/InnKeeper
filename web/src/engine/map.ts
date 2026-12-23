/**
 * The maps of a story: what may be drawn of them, how far a walk is, and changing
 * them step by step. Load the WebAssembly module first. Nothing here stores
 * anything: save what `changeMaps` returns.
 */
import type { MapHome } from "../protocol/MapHome";
import type { MapPlace } from "../protocol/MapPlace";
import type { MapSettings } from "../protocol/MapSettings";
import type { Piece } from "../protocol/Piece";
import type { StoryMap } from "../protocol/StoryMap";
import type { TogetherMaps } from "../protocol/TogetherMaps";
import type { TogetherPlace } from "../protocol/TogetherPlace";
import * as core from "../wasm/inn_wasm";
import { answer, run } from "./call";
import type { Atlas } from "./types/Atlas";
import type { Changed } from "./types/Changed";
import type { KnownPlace } from "./types/KnownPlace";
import type { MapQuestion } from "./types/MapQuestion";
import type { MapSent } from "./types/MapSent";
import type { MapStep } from "./types/MapStep";
import type { MapView } from "./types/MapView";
import type { NamedPlace } from "./types/NamedPlace";
import type { ReadSteps } from "./types/ReadSteps";
import type { Same } from "./types/Same";
import type { SharedMaps } from "./types/SharedMaps";
import type { Whereabouts } from "./types/Whereabouts";

const json = JSON.stringify;

/** What somebody knows of a story's places. The map never shows more than this. */
export interface Knowing {
  /** In the order in which they came to know them. */
  places: KnownPlace[];
  ways: [MapPlace, MapPlace][];
}

/**
 * The map as this persona knows it: places, ways, and who stands or walks where.
 * Take every name and text from here and never from the piece itself. `known` and
 * `ways` are what `drawMaps` and `changeMaps` want. The question holds decrypted
 * text: do not keep it.
 */
export const storyMap = (question: MapQuestion): MapView =>
  answer(() => core.storyMap(json(question)));

/** What `drawMaps` and `changeMaps` want of a map. */
export const knowingOf = ({ known, ways }: MapView): Knowing => ({ places: known, ways });

/**
 * For the host of a shared story while everyone is shown: who is where, as far as
 * the players may know, with the shared ids in it. The question needs `shared_ids`.
 * Whatever has none is left out. Make it again when somebody hears of a place.
 */
export const whereabouts = (question: MapQuestion, sent: MapSent): Whereabouts[] =>
  answer(() => core.whereabouts(json(question), json(sent)));

/**
 * The maps and places that the players of a shared story get: what their personas
 * together know, and nothing that only the host does. `shared` is the id of the shared
 * story. The question needs `shared_seed`, and `shared_ids` also for places, for
 * everything in `mapIds` and for the pictures of places.
 */
export const sharedMaps = (question: MapQuestion, sent: MapSent, shared: string): SharedMaps =>
  answer(() => core.sharedMaps(json(question), json(sent), json(shared)));

/** The ids in these maps that need a new one in a shared story. */
export const mapIds = (story: string, maps: readonly StoryMap[]): string[] =>
  answer(() => core.mapIds(json(story), json(maps)));

// In a player's browser. Each refuses what no host's browser would send.

export const viewMap = (map: StoryMap): StoryMap => answer(() => core.viewMap(json(map)));
export const viewMapSettings = (given: TogetherMaps): MapSettings =>
  answer(() => core.viewMapSettings(json(given)));
export const viewWhereabouts = (given: Whereabouts[]): Whereabouts[] =>
  answer(() => core.viewWhereabouts(json(given)));
export const viewPlace = (given: TogetherPlace): Piece =>
  answer(() => core.viewPlace(json(given)));

/**
 * Whether the persona of the question is where this other person is, as far as the
 * messages say. Then their groups are one: `joinGroups`. It looks at the whole story, so
 * do not show the answer to anybody before they meet.
 */
export const isSamePlace = (question: MapQuestion, other: string): boolean =>
  run(() => core.isSamePlace(json(question), json(other)));

/** The floor that a map begins with. */
export const FIRST_FLOOR = "00000000-0000-0000-0000-000000000000";

/** The id of the map that a story begins with, whether it is stored or not. */
export const firstMap = (story: string): string => answer(() => core.firstMap(json(story)));

/**
 * The maps and homes as if each place had always been the one that it turned out to be.
 * Give these to everything here. What is stored keeps the ids it has until the user
 * changes that map.
 */
export const mapsHere = (
  maps: StoryMap[],
  homes: MapHome[],
  same: readonly Same[],
): [StoryMap[], MapHome[]] =>
  same.length === 0 ? [maps, homes] : answer(() => core.mapsHere(json([maps, homes]), json(same)));

const pair = ({ places, ways }: Knowing) => json([places, ways]);

/**
 * `maps` are all of the story's that are stored, in any order. With
 * `changing`, a floor or a map on which there is nothing yet shows too.
 */
export const drawMaps = (
  story: string,
  seed: number,
  maps: StoryMap[],
  knowing: Knowing,
  changing = false,
): Atlas => answer(() => core.drawMaps(json(story), seed, json(maps), pair(knowing), changing));

/**
 * Takes the steps on the map with this id, which need not be stored yet. `knowing`
 * must be what the screen shows, because a step cannot touch anything else. A step
 * that cannot be done is left out and listed in `refused`.
 */
export const changeMaps = (
  story: string,
  settings: MapSettings,
  maps: StoryMap[],
  knowing: Knowing,
  map: string,
  steps: MapStep[],
): Changed =>
  answer(() =>
    core.changeMaps(json(story), json(settings), json(maps), pair(knowing), json(map), json(steps)),
  );

/** Which map and which of its floors is on the screen. */
export interface LookingAt {
  map: string;
  floor: string;
}

/** For an AI: how it writes changes, one on each line. */
export const mapLines = (): string => core.mapLines();

/**
 * For an AI: what the user sees of a map, in words. A place that `names` does not
 * list is left out, with all that belongs to it.
 */
export const tellMap = (
  story: string,
  seed: number,
  maps: StoryMap[],
  knowing: Knowing,
  map: string,
  names: NamedPlace[],
): string =>
  answer(() => core.tellMap(json(story), seed, json(maps), pair(knowing), json(map), json(names)));

/** How many new things the lines of one draft can hold. */
const NEW = 240;

/**
 * Turns the lines of an AI into steps for `changeMaps`. What a line's problem
 * `hidden` says is for the user alone and must never go back to the AI. `hidden` are
 * places that nothing new may be mixed up with.
 */
export const readMapSteps = (
  story: string,
  seed: number,
  maps: StoryMap[],
  knowing: Knowing,
  at: LookingAt,
  names: NamedPlace[],
  hidden: MapPlace[],
  text: string,
): ReadSteps => {
  const ids = Array.from({ length: NEW }, () => crypto.randomUUID());
  return answer(() =>
    core.readMapSteps(
      json(story),
      seed,
      json(maps),
      pair(knowing),
      json([at.map, at.floor]),
      json(names),
      json(hidden),
      text,
      json(ids),
    ),
  );
};
