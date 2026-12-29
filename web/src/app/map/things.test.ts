import { expect, test } from "vitest";
import { kindOf, signOf } from "../../ui/ground";
import { recipeFor } from "../../ui/map-things";
import { found, groups, groupsFor, inTheme, signOffers, type ThingOffer, things } from "./things";

test("every thing on offer has a drawing, and every sign its own", () => {
  const plain = { tree: "leafy", house: "house" } as const;
  const drawn = ({ thing, form }: ThingOffer) =>
    kindOf(thing, form) !== "other" || !!recipeFor({ kind: "other", form }, plain);
  expect(things.filter((one) => !drawn(one))).toEqual([]);
  expect(signOffers.filter(({ sign }) => signOf(sign) === "pin")).toEqual([]);
  expect(new Set(things.map(({ label }) => label)).size).toBe(things.length);
});

test("inside a house the things for rooms come first", () => {
  expect(groupsFor(true)[0]!.name).toBe("Rooms");
  expect(groupsFor(false)[0]!.name).toBe("Nature");
  expect(groupsFor(true)).toHaveLength(groups.length);
});

test("a thing is found by its name or by what people call it", () => {
  const labels = (query: string) => found(things, query).map(({ label }) => label);
  expect(labels("camp")).toEqual(["Campfire"]);
  expect(labels("  STREET light ")).toEqual(["Street lamp", "Traffic light"]);
  expect(labels("spaceship on wheels")).toEqual([]);
});

test("what fits the theme comes first, and its usual house has no form", () => {
  const houses = things.filter(({ thing }) => thing === "dwelling");
  const city = inTheme(houses, { tree: "round", house: "block" });
  expect(city.map(({ label }) => label)).toEqual(["Tower block", "House", "Shop", "Barn", "Tower", "Flat roof", "Dome", "Tent"]);
  expect(city.map(({ form }) => form).slice(0, 2)).toEqual(["", "house"]);
  expect(inTheme(houses, { tree: "leafy", house: "house" })[0]).toMatchObject({ label: "House", form: "" });
});
