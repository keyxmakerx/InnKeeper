import type { MapThingKind } from "../../protocol/MapThingKind";

/** Something that can be put on a map, or a sign for oneself. */
export interface Offer {
  label: string;
  /** Words that find it too. */
  words: string;
}
export interface ThingOffer extends Offer {
  thing: Extract<MapThingKind, string>;
  /** Empty for the one that is usual in the map's theme. */
  form: string;
}
export interface SignOffer extends Offer {
  sign: string;
}

const thing = (label: string, thing: ThingOffer["thing"], form = "", words = ""): ThingOffer => ({
  label,
  thing,
  form,
  words,
});

/** All that has a drawing, in the order in which the sheet shows it. */
export const groups: readonly { name: string; things: readonly ThingOffer[] }[] = [
  {
    name: "Nature",
    things: [
      thing("Tree", "tall_plant", "", "wood forest"),
      thing("Leafy tree", "tall_plant", "leafy", "oak wood forest"),
      thing("Round tree", "tall_plant", "round", "street park"),
      thing("Pine", "tall_plant", "pine", "fir wood forest"),
      thing("Palm", "tall_plant", "palm", "beach oasis"),
      thing("Cactus", "tall_plant", "cactus", "desert"),
      thing("Coral", "tall_plant", "coral", "reef sea"),
      thing("Plants under glass", "tall_plant", "glass", "greenhouse garden"),
      thing("Bush", "low_plant", "", "hedge shrub"),
      thing("Rock", "rock", "", "stone boulder"),
    ],
  },
  {
    name: "Buildings",
    things: [
      thing("House", "dwelling", "", "home hut"),
      thing("Cottage", "dwelling", "house", "home hut farm"),
      thing("Tower block", "dwelling", "block", "office flats skyscraper"),
      thing("Flat roof", "dwelling", "flat", "house desert"),
      thing("Dome", "dwelling", "dome", "station base"),
    ],
  },
  {
    name: "Out and about",
    things: [
      thing("Lamp", "light", "", "street light lantern"),
      thing("Fire", "fire", "", "camp hearth"),
      thing("Well", "landmark", "well", "water"),
      thing("Boat", "vehicle", "boat", "ship harbour"),
      thing("Way out", "way_out", "", "exit door gate"),
    ],
  },
];
export const things = groups.flatMap((group) => group.things);

const sign = (sign: string, label: string, words = ""): SignOffer => ({ sign, label, words });
export const signOffers: readonly SignOffer[] = [
  sign("danger", "Danger", "skull death"),
  sign("question", "Question", "unknown"),
  sign("star", "Star", "favourite"),
  sign("heart", "Heart", "love"),
  sign("home", "Home"),
  sign("quest", "Quest", "task scroll"),
  sign("secret", "Secret", "eye"),
  sign("coin", "Treasure", "money coin"),
  sign("key", "Key"),
  sign("door", "Door", "way in"),
  sign("sword", "Fight", "sword battle"),
  sign("shield", "Safe", "shield guard"),
  sign("crown", "Crown", "king queen ruler"),
  sign("food", "Food", "eat"),
  sign("fire", "Camp", "fire"),
  sign("water", "Water"),
  sign("book", "Book", "read library"),
];

/** Those with all of these words in their name or the words beside it. */
export function found<One extends Offer>(offers: readonly One[], query: string): One[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return offers.filter(({ label, words: more }) => {
    const text = `${label} ${more}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
