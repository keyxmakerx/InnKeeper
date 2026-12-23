/**
 * The maps of a story: what may be drawn of them, how far a walk is, and changing
 * them step by step. Load the WebAssembly module first. Nothing here stores
 * anything: save what `changeMaps` returns.
 */
import type { MapPlace } from "../protocol/MapPlace";
import type { MapSettings } from "../protocol/MapSettings";
import type { StoryMap } from "../protocol/StoryMap";
import * as core from "../wasm/inn_wasm";
import { answer } from "./call";
import type { Atlas } from "./types/Atlas";
import type { Changed } from "./types/Changed";
import type { KnownPlace } from "./types/KnownPlace";
import type { MapStep } from "./types/MapStep";
import type { NamedPlace } from "./types/NamedPlace";
import type { ReadSteps } from "./types/ReadSteps";

const json = JSON.stringify;

/** What somebody knows of a story's places. The map never shows more than this. */
export interface Knowing {
  /** In the order in which they came to know them. */
  places: KnownPlace[];
  ways: [MapPlace, MapPlace][];
}

/** The floor that a map begins with. */
export const FIRST_FLOOR = "00000000-0000-0000-0000-000000000000";

/** The id of the map that a story begins with, whether it is stored or not. */
export const firstMap = (story: string): string => answer(() => core.firstMap(json(story)));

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
