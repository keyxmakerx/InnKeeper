import type { MapBrush } from "../../protocol/MapBrush";
import type { MapMix } from "../../protocol/MapMix";
import { kindOf } from "../../ui/ground";
import type { Brush, Mix, Sowable } from "../../ui/map";
import type { MapTheme, ThemeId } from "../../ui/map-themes";
import { type ThingOffer, things } from "./things";

/** The same thing in another colour is another one for a brush. */
const idOf = ({ thing, form, colour = "" }: Pick<MapMix, "thing" | "form"> & { colour?: string }) =>
  [typeof thing === "string" ? thing : `own ${thing.own}`, form, colour].join("/");
const partOf = ({ thing, form }: ThingOffer): MapMix => ({ thing, form, colour: "", many: false });

/** A few to begin with, made of things that the app has. */
const starters: readonly { name: string; themes: readonly ThemeId[]; mix: readonly (readonly [string, "some" | "many"])[] }[] = [
  { name: "Wood", themes: ["plain", "country"], mix: [["Leafy tree", "many"], ["Bush", "some"], ["Rock", "some"]] },
  { name: "Village", themes: ["plain", "country"], mix: [["Cottage", "many"], ["Leafy tree", "some"], ["Lamp", "some"]] },
  { name: "Pine wood", themes: ["snow", "country"], mix: [["Pine", "many"], ["Rock", "some"]] },
  { name: "Oasis", themes: ["desert"], mix: [["Palm", "many"], ["Bush", "some"]] },
  { name: "Dry land", themes: ["desert"], mix: [["Cactus", "some"], ["Rock", "many"]] },
  { name: "Desert town", themes: ["desert"], mix: [["Flat roof", "many"], ["Palm", "some"]] },
  { name: "Streets", themes: ["city"], mix: [["Tower block", "many"], ["Round tree", "some"], ["Lamp", "some"]] },
  { name: "Park", themes: ["city"], mix: [["Round tree", "many"], ["Bush", "some"], ["Lamp", "some"]] },
  { name: "Reef", themes: ["sea"], mix: [["Coral", "many"], ["Rock", "some"]] },
  { name: "Colony", themes: ["space"], mix: [["Dome", "many"], ["Plants under glass", "some"], ["Lamp", "some"]] },
];

export interface Sowing {
  /** What the brush can lay. */
  things: Sowable[];
  /** Those that were kept come first. */
  mixes: Mix[];
  /** What stands for these ids on the stored map. */
  stored: (mix: Brush["mix"]) => MapMix[];
}

/** What there is to lay on a map with this theme. */
export function sowing(theme: MapTheme, from: ThemeId, kept: readonly MapBrush[]): Sowing {
  const parts = new Map<string, MapMix>();
  const list: Sowable[] = [];
  const add = (part: MapMix, label: string) => {
    const id = idOf(part);
    if (parts.has(id)) return id;
    parts.set(id, part);
    const { thing, form, colour } = part;
    const kind = typeof thing === "string" ? kindOf(thing, form) : "other";
    list.push({ id, label, kind, ...(form ? { form } : {}), ...(colour ? { colour } : {}) });
    return id;
  };
  /** The one that looks like this in the map's theme is there already, without a form. */
  const isUsual = ({ thing, form }: ThingOffer) =>
    (thing === "tall_plant" && form === theme.tree) || (thing === "dwelling" && form === theme.house);
  const called = (label: string) => {
    const offer = things.find((one) => one.label === label);
    return offer && isUsual(offer) ? things.find(({ thing, form }) => thing === offer.thing && !form) : offer;
  };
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
  // Nobody strews ways out.
  const offered = things.filter((offer) => offer.thing !== "way_out" && !isUsual(offer));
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
