import type { MapBrush } from "../../protocol/MapBrush";
import type { MapMix } from "../../protocol/MapMix";
import type { MapOwnThing } from "../../protocol/MapOwnThing";
import { kindOf, lookOf } from "../../ui/ground";
import type { Brush, Mix, Sowable } from "../../ui/map";
import type { MapTheme, ThemeId } from "../../ui/map-themes";
import { inTheme, type ThingOffer, things } from "./things";

/** The same thing in another colour is another one for a brush. */
const idOf = ({ thing, form, colour = "" }: Pick<MapMix, "thing" | "form"> & { colour?: string }) =>
  [typeof thing === "string" ? thing : `own ${thing.own}`, form, colour].join("/");
const partOf = ({ thing, form }: ThingOffer): MapMix => ({ thing, form, colour: "", many: false });

/** A few to begin with, made of things that the app has. */
const starters: readonly { name: string; themes: readonly ThemeId[]; mix: readonly (readonly [string, "some" | "many"])[] }[] = [
  { name: "Wood", themes: ["plain", "country"], mix: [["Leafy trees", "many"], ["Bush", "some"], ["Rock", "some"]] },
  { name: "Meadow", themes: ["plain", "country"], mix: [["Flowers", "many"], ["Bush", "some"]] },
  { name: "Village", themes: ["plain", "country"], mix: [["House", "many"], ["Leafy trees", "some"], ["Street lamp", "some"]] },
  { name: "Farm", themes: ["country"], mix: [["Haystack", "many"], ["Fence", "some"], ["Cart", "some"]] },
  { name: "Pine wood", themes: ["snow", "country"], mix: [["Pines", "many"], ["Rock", "some"]] },
  { name: "Oasis", themes: ["desert"], mix: [["Palms", "many"], ["Bush", "some"]] },
  { name: "Dry land", themes: ["desert"], mix: [["Cactus", "some"], ["Rock", "many"]] },
  { name: "Desert town", themes: ["desert"], mix: [["Flat roof", "many"], ["Palms", "some"]] },
  { name: "Streets", themes: ["city"], mix: [["Tower block", "many"], ["Shop", "some"], ["Round trees", "some"], ["Street lamp", "some"]] },
  { name: "Park", themes: ["city"], mix: [["Round trees", "many"], ["Bush", "some"], ["Bench", "some"]] },
  { name: "Reef", themes: ["sea"], mix: [["Coral", "many"], ["Rock", "some"]] },
  { name: "Colony", themes: ["space"], mix: [["Dome", "many"], ["Plants under glass", "some"], ["Street lamp", "some"]] },
];

export interface Sowing {
  /** What the brush can lay. */
  things: Sowable[];
  /** Those that were kept come first. */
  mixes: Mix[];
  /** What stands for these ids on the stored map. */
  stored: (mix: Brush["mix"]) => MapMix[];
}

/** What there is to lay on a map with this theme. The things of one's own come first. */
export function sowing(
  theme: MapTheme,
  from: ThemeId,
  kept: readonly MapBrush[],
  made: readonly MapOwnThing[] = [],
  pictures: Readonly<Record<string, string>> = {},
): Sowing {
  const parts = new Map<string, MapMix>();
  const list: Sowable[] = [];
  const add = (part: MapMix, label: string) => {
    const id = idOf(part);
    if (parts.has(id)) return id;
    parts.set(id, part);
    const { thing, form, colour } = part;
    const kind = typeof thing === "string" ? kindOf(thing, form) : "other";
    const mine = typeof thing === "string" ? undefined : made.find((one) => one.id === thing.own);
    const { size: _, ...look } = mine ? lookOf(mine.made, pictures) : {};
    list.push({ id, label, kind, ...(form ? { form } : {}), ...(colour ? { colour } : {}), ...look });
    return id;
  };
  for (const { id, name } of made) add({ thing: { own: id }, form: "", colour: "", many: false }, name);
  // Nobody strews ways out.
  const offered = inTheme(things, theme).filter(({ thing }) => thing !== "way_out");
  const called = (label: string) => offered.find((one) => one.label === label);
  const own = kept.map(({ id, name, mix }): Mix => ({
    id,
    name,
    own: true,
    mix: mix.map((part) => ({ id: idOf(part), many: part.many })),
  }));
  const starting = starters
    .filter(({ themes }) => themes.includes(from))
    .map(({ name, mix }): Mix => ({
      id: name,
      name,
      mix: mix.flatMap(([label, often]) => {
        const offer = called(label);
        return offer ? [{ id: add(partOf(offer), offer.label), many: often === "many" }] : [];
      }),
    }));
  for (const offer of offered) add(partOf(offer), offer.label);
  for (const part of kept.flatMap(({ mix }) => mix)) {
    const usual = things.find(({ thing, form }) => thing === part.thing && form === part.form);
    add(part, usual?.label ?? "Something of your own");
  }
  return {
    things: list,
    mixes: [...own, ...starting],
    stored: (mix) =>
      mix.flatMap(({ id, many }) => {
        const part = parts.get(id);
        return part ? [{ ...part, many }] : [];
      }),
  };
}
