import { expect, test } from "vitest";
import { kindOf, signOf } from "../../ui/ground";
import { found, signOffers, things } from "./things";

test("every thing on offer has a drawing, and every sign its own", () => {
  expect(things.filter(({ thing, form }) => kindOf(thing, form) === "other")).toEqual([]);
  expect(signOffers.filter(({ sign }) => signOf(sign) === "pin")).toEqual([]);
  expect(new Set(things.map(({ label }) => label)).size).toBe(things.length);
});

test("a thing is found by its name or by what people call it", () => {
  const labels = (query: string) => found(things, query).map(({ label }) => label);
  expect(labels("camp")).toEqual(["Fire"]);
  expect(labels("  STREET light ")).toEqual(["Lamp"]);
  expect(labels("spaceship on wheels")).toEqual([]);
});
