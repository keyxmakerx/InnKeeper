import { fold, wordsIn } from "../search/words";
import { isNamedIn, wantsNew, wantsTelling } from "./words";

/** “Don't draw a map” wants none, and “how do I make a map?” wants an explanation. */
const NOT = /\b(?:don['’]?t|do not|without|not|never|no|how|why|where) [^.!?;\n]*/giu;
/** Not “give the thief a map”, or “a scene about a treasure map”. */
const DRAWS = new RegExp(
  [
    "\\b(?:make|draw|create|build|design|generate|sketch|redraw|redo|need|want)\\b(?:(?!\\b(?:who|whose|which|where|about|with|treasure|characters?|events?)\\b)[^.!?;\\n]){0,60}\\bmaps?\\b(?!['’-])",
    "\\b(?:change|update|fix|extend|finish) (?:the|its|that|this|my) maps?\\b",
    "\\badd (?:a|the|its|another) maps?\\b(?: (?:to|for|of)\\b|\\W*$)",
    "\\bgive (?:it|(?:this|that|the|my)(?: new)? (?:scene|story)) (?:a|its own) map\\b",
    "\\b(?:on|onto|to) the map (?:of|for)\\b",
    "^\\W*(?:an? |the )?(?:new )?maps? (?:for|of)\\b",
  ].join("|"),
  "iu",
);
/** “A scene in a castle, with a map.” */
const BRINGS = /\b(?:with|and|plus|including)(?: also)? (?:a|its(?: own)?|the) maps?\b/iu;
const SCENE = /\b(?:scenes?|scenarios?|stor(?:y|ies)|settings?)\b/iu;
/** Whether the person wants a map drawn or changed. English only: in another language they can
 * ask for it on the map itself. */
export function wantsMap(words: string): boolean {
  const rest = words.replace(NOT, " ");
  return !wantsTelling(words) && (DRAWS.test(rest) || (wantsNew(words) && SCENE.test(rest) && BRINGS.test(rest)));
}

/** A scene or story that a map can be for. */
export interface MapPlaceOf {
  id: string;
  name: string;
  what: "scene" | "story";
  /** Whoever is in it, to tell two of one name apart. */
  people: readonly string[];
  /** It stands on the open page. */
  isOpen: boolean;
  /** Its draft was written in this conversation, and the newest comes last. */
  drafted: number;
}

const HERE = /\b(?:this|here|current|open)\b/iu;

/**
 * Whom these words mean. One if that is clear, several if the person has to say, and none if
 * nothing fits.
 */
export function meantBy(words: string, all: readonly MapPlaceOf[]): readonly MapPlaceOf[] {
  const said = new Set(wordsIn(words).map(fold));
  const isWhole = ({ name }: MapPlaceOf) => wordsIn(name).length > 0 && wordsIn(name).every((one) => said.has(fold(one)));
  const whole = all.filter(isWhole);
  if (whole.length) {
    // “The Old Mill” means that one and not “The Mill” too.
    const longest = Math.max(...whole.map(({ name }) => wordsIn(name).length));
    return narrowed(words, whole.filter(({ name }) => wordsIn(name).length === longest));
  }
  const named = all.filter(({ name }) => isNamedIn(name, words));
  if (named.length) return narrowed(words, named);
  const open = all.filter(({ isOpen }) => isOpen);
  const newest = all.filter(({ drafted }) => drafted > 0).sort((a, b) => b.drafted - a.drafted).slice(0, 1);
  if (HERE.test(words) && open.length) return open;
  return [...new Set([...newest, ...open])];
}

/** “The scene” and “the story” tell two of one name apart. */
function narrowed(words: string, all: readonly MapPlaceOf[]): readonly MapPlaceOf[] {
  if (all.length < 2) return all;
  const what = (["scene", "story"] as const).filter((one) => new RegExp(`\\b${one}\\b`, "iu").test(words));
  const some = what.length === 1 ? all.filter((one) => one.what === what[0]) : [];
  return some.length ? some : all;
}

const listed = new Intl.ListFormat("en", { type: "conjunction" });

/** What stands on a button for each, and never the same twice. */
export function labelsFor(all: readonly MapPlaceOf[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const { id, name, what, people } of all) {
    const isTwice = all.filter((one) => one.name === name).length > 1;
    const plain = name || "No name";
    const long = `The ${what} “${plain}”${people.length ? ` with ${listed.format(people.slice(0, 2))}` : ""}`;
    const label = isTwice ? long : plain;
    let nth = 1;
    let own = label;
    while (labels.has(own)) own = `${label} (${++nth})`;
    labels.set(own, id);
  }
  return labels;
}
