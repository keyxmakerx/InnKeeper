import { grounds, paints, buildings, themes, trees } from "../../ui/map-themes";
import { catalogue } from "../../ui/map-things";

/** The app's own words for how a map and the things on it look. */
const known: ReadonlySet<string> = new Set([
  "",
  "background",
  ...["ground", "paved", "water", "growth", "open", "rise", "building", "wall", "room"],
  ...["way_out", "door", "tall_plant", "low_plant", "rock", "light", "seat", "vehicle", "container"],
  ...["sign", "landmark", "dwelling", "machine", "crossing", "fire", "other", "well", "boat"],
  ...Object.keys(grounds),
  ...paints,
  ...trees,
  ...buildings,
  ...Object.keys(themes),
  ...catalogue.map(({ id }) => id),
]);

/** False for a word that somebody typed, or that came out of a file. */
export const isAppLook = (word: string): boolean => known.has(word) || /^#[\da-f]{6}$/i.test(word);
