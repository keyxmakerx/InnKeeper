import type { MapThingKind } from "../../protocol/MapThingKind";
import { catalogue, type Group, groups as names } from "../../ui/map-things";
import type { MapTheme } from "../../ui/map-themes";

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
  /** The themes that it belongs to. Left out if it fits none of the first two. */
  in?: readonly string[];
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

/** Drawn by hand, or in three dimensions only by `solid.ts`, so they have no recipe. */
const others: Partial<Record<Group, readonly ThingOffer[]>> = {
  nature: [
    thing("Palms", "tall_plant", "palm", "beach oasis"),
    thing("Cactus", "tall_plant", "cactus", "desert"),
    thing("Coral", "tall_plant", "coral", "reef sea"),
    thing("Plants under glass", "tall_plant", "glass", "greenhouse garden"),
  ],
  buildings: [
    thing("Flat roof", "dwelling", "flat", "house desert"),
    thing("Dome", "dwelling", "dome", "station base"),
  ],
  streets: [thing("Way out", "way_out", "", "exit door gate")],
};

/** All that has a drawing, in the order in which the sheet shows it. */
export const groups: readonly { name: string; things: readonly ThingOffer[] }[] = (Object.keys(names) as Group[]).map((group) => ({
  name: names[group],
  things: [
    ...catalogue
      .filter((one) => one.group === group)
      .map((one) => ({ ...thing(one.name, one.thing as ThingOffer["thing"], one.id, one.words), in: one.in })),
    ...(others[group] ?? []),
  ],
}));
export const things = groups.flatMap((group) => group.things);
/** What stands in rooms comes first inside a house. */
export const groupsFor = (inside: boolean): typeof groups =>
  inside ? [...groups].sort((a, b) => Number(b.name === names.rooms) - Number(a.name === names.rooms)) : groups;

/** What fits the theme comes first. The usual tree and the usual house have no form, so they change with the theme. */
export function inTheme(offers: readonly ThingOffer[], { tree, house }: Pick<MapTheme, "tree" | "house">): ThingOffer[] {
  const place = house === "block" ? "city" : "country";
  const isUsual = ({ thing, form }: ThingOffer) =>
    (thing === "tall_plant" && form === tree) || (thing === "dwelling" && form === house);
  const rank = (one: ThingOffer) => (isUsual(one) ? 0 : one.in?.includes(place) ? 1 : 2);
  return [...offers]
    .sort((a, b) => rank(a) - rank(b))
    .map((one) => (isUsual(one) ? { ...one, form: "" } : one));
}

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
