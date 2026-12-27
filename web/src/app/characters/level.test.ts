import { expect, test } from "vitest";
import { countingLevel, hasMinors, isPlayedWithOthers, withoutAge } from "./level";

test("no badge says a level for adults where somebody is under 18", () => {
  const minors = hasMinors([{ age: null }, { age: 17 }]);
  expect(minors).toBe(true);
  expect(hasMinors([{ age: null }, { age: 18 }])).toBe(false);
  expect(countingLevel("nsfw", minors)).toBeNull();
  expect(countingLevel("edge", minors)).toBeNull();
  expect(countingLevel("sfw", minors)).toBe("sfw");
  expect(countingLevel("edge", false)).toBe("edge");
  expect(countingLevel(undefined, false)).toBeNull();
});

test("only a persona of somebody else makes it a story with others", () => {
  expect(isPlayedWithOthers({ personas: [{ id: "a", kind: "character" }] } as never)).toBe(false);
  expect(isPlayedWithOthers({ personas: [{ id: "a", kind: "character" }, { id: "b", kind: "player" }] } as never)).toBe(true);
});

test("a missing age is not an age, and nobody is named twice", () => {
  const [ada, bo, newborn] = [{ age: null }, { age: 30 }, { age: 0 }];
  expect(withoutAge([ada, bo, newborn, ada])).toEqual([ada]);
  expect(withoutAge([bo])).toEqual([]);
});
