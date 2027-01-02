import { isAppLook } from "../../app/library/looks";

/** What InnKeeper itself calls the fields of a story. Whatever is missing from the
    lists in this file stands among the texts, so a gap never hides anything. */
export const FIELDS = new Set(
  `
  sometime since until reveals section
  accent adults_in_messages after_event after_messages after_pause again age also
  also_rule always among_messages any below beside_cast blocks body books built_in
  called cast chance character closing description enabled event exact_case examples
  explicit fact from group groups heading https icon id importance instructions kind
  kinds lasts links look_back messages minute most name narrator note number openings order
  outcome outcomes own owner page patterns people percent person picture pictures piece
  pieces place places plan play playable point present reached reader repeat scene
  sections speaker speaks spoiler stage stamp starts story style summary tags
  talkativeness text themes time title traits turns unnoticed usage voice watched when_it_fits
  when_linked whole_words wordiness words changes creator day
  app at belongs bends cells colour colours distance drawn floor floors form forms
  ground height high inside laid left line look made main many map maps mask mix named
  outline part points shapes size solid solids sown spots stairs tall theme thick thing
  things to top turn upright wall ways wide width within word grid
  by covered drafted_from_outside drafted_from_private entry firmness for_story shipped hints kept ledger level limits line
  at_time clock hour minute left_empty clothes_left
  lines locked now on other outfits revision revisions secret shows state wishes
  `.match(/\w+/g),
);

/** What one of a list is, for fields of the same name that come again and again. */
export const THINGS = new Map([
  ["map", "The map"],
  ["maps", "Map"],
  ["places", "Place"],
  ["floors", "Floor"],
  ["shapes", "Ground"],
  ["things", "Thing"],
  ["own", "Own kind of thing"],
  ["pieces", "Entry"],
]);

const set = (words: string) => new Set(words.split(" "));

/** The ready-made words of each field that offers a choice. Anywhere else the same
    word is somebody's own, such as the tag "minor". */
export const CHOICES = new Map(
  Object.entries({
    accent: "gray red orange gold green teal blue purple pink",
    again: "never",
    app: "way_out door tall_plant low_plant rock light seat vehicle container sign landmark dwelling machine crossing fire other",
    also_rule: "any all not_all none",
    blocks: "divider",
    body: "lorebook",
    built_in: "person place faction thing event rule plot other",
    distance: "near some_way far",
    from: "gone narrator",
    ground: "ground paved water growth open rise building wall room",
    icon: "person place banner box hourglass scroll thread dot heart star moon flame leaf paw crown sword shield key coin book eye skull",
    importance: "minor supporting standard important critical",
    kind: "stairs lift ladder",
    look: "drawn raised painted",
    order: "natural list pooled manual",
    part: "early_morning morning noon afternoon evening night",
    place: "auto instructions before_characters after_characters scenario end stage nearby away",
    present: "gone narrator",
    reader: "everyone character narrator",
    solid: "block cylinder cone dome disc roof ball",
    shows: "hint noticeable strong",
    speaks: "when_needed first_each_round last_each_round when_asked",
    style: "none voices_everyone",
    wordiness: "few_words usual talkative",
  }).map(([field, words]) => [field, set(words)]),
);

/** Fields that hold a number, a yes or no, or an id. Not here, because they matter
    for judging something: the age, the picture and what the sender said about ages
    and sexual content. */
export const NUMBERS = set(
  "at belongs bends floor floors from grid height high inside laid left line main many place points size tall thick to top turn upright wide width always below chance character day enabled event exact_case group hour id lasts links look_back messages most number order outcome own owner patterns people percent person piece playable repeat speaker spoiler stage talkativeness unnoticed watched when_it_fits when_linked whole_words",
);

/** Fields that say how something on a map looks. The app's own words and plain colours
    are settings there, and any other is somebody's own. */
const LOOKS = set("colour form from part theme word");

/** Which cells of a grid are painted, written in the letters of base64. */
const CELLS = /^[A-Za-z\d+/]+$/;

export const isDrawing = (value: string, key: string): boolean =>
  (LOOKS.has(key) && isAppLook(value)) || (key === "cells" && CELLS.test(value));
