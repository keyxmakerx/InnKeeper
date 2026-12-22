import { expect, test } from "vitest";
import type { MapBrush } from "../../protocol/MapBrush";
import { type ThemeId, themeOf, themes } from "../../ui/map-themes";
import { sowing } from "./mixes";

const at = (from: ThemeId, kept: MapBrush[] = []) => sowing(themeOf(from), from, kept);

test("every theme has a mix to begin with, of things that can be laid", () => {
  for (const from of Object.keys(themes) as ThemeId[]) {
    const { mixes, stored, things } = at(from);
    expect(mixes.length, from).toBeGreaterThan(0);
    for (const { name, mix } of mixes) {
      expect(mix.length, name).toBeGreaterThan(1);
      expect(new Set(mix.map(({ id }) => id)).size, name).toBe(mix.length);
      expect(stored(mix), name).toHaveLength(mix.length);
    }
    expect(things.map(({ label }) => label)).not.toContain("Way out");
  }
});

test("the theme's own tree is on offer once, and changes along with the theme", () => {
  const { mixes, stored, things } = at("country");
  const labels = things.map(({ label }) => label);
  expect(labels).toContain("Tree");
  expect(labels).not.toContain("Leafy tree");
  expect(labels).toContain("Pine");
  const wood = mixes.find(({ name }) => name === "Wood")!;
  expect(stored(wood.mix)[0]).toEqual({ thing: "tall_plant", form: "", colour: "", many: true });
});

test("a kept mix comes first and is stored again as it was", () => {
  const mix = [
    { thing: "tall_plant", form: "leafy", colour: "#aa3344", many: true },
    { thing: "rock", form: "", colour: "", many: false },
    { thing: { own: "Totem" }, form: "", colour: "", many: false },
  ] satisfies MapBrush["mix"];
  const { mixes, stored, things } = at("country", [{ id: "kept", name: "Red wood", mix }]);
  expect(mixes[0]).toMatchObject({ id: "kept", name: "Red wood", own: true });
  expect(stored(mixes[0]!.mix)).toEqual(mix);
  expect(things.find(({ colour }) => colour)).toMatchObject({ label: "Leafy tree", colour: "#aa3344" });
  expect(stored([{ id: "nothing", many: true }])).toEqual([]);
});
