import { expect, test } from "vitest";
import { type Named, withoutRoom } from "./names";

/** A name of 80 by 20 pixels, with a sign above it. */
const at = (id: string, x: number, y: number): Named => ({
  id,
  name: { left: x - 40, right: x + 40, top: y, bottom: y + 20 },
  rest: [{ left: x - 18, right: x + 18, top: y - 40, bottom: y - 4 }],
});

test("of two names that would lie on each other, the more important one stays", () => {
  const [inn, mill, pass] = [at("inn", 0, 0), at("mill", 60, 10), at("pass", 130, 0)];
  expect(withoutRoom([inn, mill, pass])).toEqual(new Set(["mill"]));
  expect(withoutRoom([mill, inn, pass])).toEqual(new Set(["inn", "pass"]));
});

test("a name does not lie on the sign of a more important place, and may touch its edge", () => {
  const inn = at("inn", 0, 0);
  expect(withoutRoom([inn, at("mill", 0, -30)])).toEqual(new Set(["mill"]));
  expect(withoutRoom([at("mill", 0, -30), inn])).toEqual(new Set());
  expect(withoutRoom([inn, at("mill", 77, 0)])).toEqual(new Set());
});
