/**
 * The maps of a story: what may be drawn of them, how far a walk is, and changing
 * them step by step. Load the WebAssembly module first. Nothing here stores
 * anything: save what `changeMaps` returns.
 */
import type { Kind } from "../protocol/Kind";
import type { MapHome } from "../protocol/MapHome";
import type { MapPlace } from "../protocol/MapPlace";
import type { MapSettings } from "../protocol/MapSettings";
import type { Piece } from "../protocol/Piece";
import type { PublicMaps } from "../protocol/PublicMaps";
import type { PublicStory } from "../protocol/PublicStory";
import type { StoryMap } from "../protocol/StoryMap";
import type { TogetherMaps } from "../protocol/TogetherMaps";
import type { TogetherPlace } from "../protocol/TogetherPlace";
import * as core from "../wasm/inn_wasm";
import { answer, run } from "./call";
import type { Atlas } from "./types/Atlas";
import type { Changed } from "./types/Changed";
import type { DrawnWay } from "./types/DrawnWay";
import type { KnownPlace } from "./types/KnownPlace";
import type { MapBeside } from "./types/MapBeside";
import type { MapOffer } from "./types/MapOffer";
import type { MapPick } from "./types/MapPick";
import type { MapQuestion } from "./types/MapQuestion";
import type { MapSecrets } from "./types/MapSecrets";
import type { MapSent } from "./types/MapSent";
import type { MapStep } from "./types/MapStep";
import type { MapView } from "./types/MapView";
import type { NamedPlace } from "./types/NamedPlace";
import type { Numbers } from "./types/Numbers";
import type { PlanFor } from "./types/PlanFor";
import type { PlayersMaps } from "./types/PlayersMaps";
import type { Prepared } from "./types/Prepared";
import type { ReadSteps } from "./types/ReadSteps";
import type { Same } from "./types/Same";
import type { SharedMaps } from "./types/SharedMaps";
import type { ShownMaps } from "./types/ShownMaps";
import type { TakenMaps } from "./types/TakenMaps";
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
 * What came from the host, as far as this player's persona has been told of it. The
 * question needs `players`. Keep nothing of the rest where a screen could find it.
 */
export const mapsForPlayer = (question: MapQuestion): PlayersMaps =>
  answer(() => core.mapsForPlayer(json(question)));

/**
 * Whether the persona of the question is where this other person is, as far as the
 * messages say. Then their groups are one: `joinGroups`. It looks at the whole story, so
 * do not show the answer to anybody before they meet.
 */
export const isSamePlace = (question: MapQuestion, other: string): boolean =>
  run(() => core.isSamePlace(json(question), json(other)));

/** Whether these words name a room and not its house, such as "The bedroom". On a map
 * it is a part of the house where the story was before. */
export const isRoom = (place: string): boolean => run(() => core.isRoom(place));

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

/**
 * The ways on the maps, for `ways` of a story that goes to an AI. Take the maps from
 * `mapsHere`. `players` is whether other people play along: they do not see a place
 * that only the user thought of.
 */
export const drawnWays = (maps: readonly StoryMap[], players: boolean): DrawnWay[] =>
  answer(() => core.drawnWays(json(maps), players));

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

/** For an AI: how it writes what is there, for the app to lay out. `readMapSteps` takes
 * either. */
export const planLines = (): string => core.planLines();

/** Which map a plan is for. Null if the text is none. `here` is where the persona is. */
export const planFor = (
  story: string,
  seed: number,
  maps: StoryMap[],
  knowing: Knowing,
  map: string,
  names: NamedPlace[],
  here: MapPlace | null,
  text: string,
): PlanFor | null =>
  answer(() =>
    core.planFor(json(story), seed, json(maps), pair(knowing), json(map), json(names), json(here), text),
  );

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
const NEW = 800;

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

/** A story's maps and everything that is on them, hidden places too. */
export interface WholeMaps extends Knowing {
  story: string;
  seed: number;
  maps: StoryMap[];
  /** Every piece in the story's lorebooks. */
  pieces: Piece[];
}

/** What of this map can go into the library, or into another story. */
export const offerMaps = (whole: WholeMaps, map: string): MapOffer =>
  answer(() => core.offerMaps(json(whole), json(map)));

/** The readable copy of what was picked, and what of it only the user's own stories get. `numbers` are those of the last revision. */
export const prepareMaps = (
  whole: WholeMaps,
  pick: MapPick,
  kinds: readonly Kind[],
  numbers: Numbers = { given: {}, used: 0 },
): [Prepared, MapBeside] =>
  answer(() => core.prepareMaps(json(whole), json(pick), json(kinds), json(numbers)));

/** What `prepareItem` gave for a scene, with what was picked of its map. */
export const addMaps = (prepared: Prepared, whole: WholeMaps, pick: MapPick, kinds: readonly Kind[]): Prepared =>
  answer(() => core.addMaps(json(prepared), json(whole), json(pick), json(kinds)));

/** Published maps as they are drawn. Null if the item holds none. */
export const showMaps = (story: PublicStory, withSpoilers: boolean): ShownMaps | null =>
  answer(() => core.showMaps(json(story), withSpoilers));

/** What of an item's maps is only for those who ask for the spoilers. Null if it has none. */
export const mapSecrets = (story: PublicStory): MapSecrets | null =>
  answer(() => core.mapSecrets(json(story)));

/** A name from elsewhere as a map can have it: trimmed, and cut if it is too long. */
export const mapName = (name: string): string => core.mapName(name);

/** The names in the item that a story has too, for asking whether they are the same. */
export const metPlaces = (maps: PublicMaps, loose: readonly MapPlace[]): MapPlace[] =>
  answer(() => core.metPlaces(json(maps), json(loose)));

/** The story that published maps go to. */
export interface MapTarget {
  story: string;
  /** All that it has now. Read them just before. */
  maps: readonly StoryMap[];
  /** It has places already, so the copy lies beside its first map. */
  begun: boolean;
  /** The places without a piece that it has, on a map or not. */
  loose: readonly MapPlace[];
  /** Those of them that the user says are the same as in the item. */
  same: readonly MapPlace[];
  /** See `MapBeside`. */
  suggested: readonly number[];
}

/**
 * The maps to save below the story, in one go. Only for an item that has passed
 * `checkStory`, with the `numbers` of its `copyStory`. Throws if the story has no
 * room for them.
 */
export const takeMaps = (maps: PublicMaps, numbers: Numbers, into: MapTarget): TakenMaps =>
  answer(() => core.takeMaps(json(maps), json(numbers), json(into), () => crypto.randomUUID()));
