import { expect, test } from "vitest";
import { left, paceOf } from "./usage";

test("nearly nothing left is not nothing", () => {
  expect(left(0.999)).toBe(1);
  expect(left(1)).toBe(0);
  expect(left(1.4)).toBe(0);
  expect(left(0)).toBe(100);
  expect(left(-1)).toBe(100);
});

test("says how long it lasts only when that can be known", () => {
  expect(paceOf({ label: "", used: 0.4 }).words).toBe("40% used");
  expect(paceOf({ label: "", used: 0.08, passed: 0.02 }).words).toBe("8% used");
  expect(paceOf({ label: "", used: 0.4, passed: 0.6 }).words).toBe("At this pace it lasts");
  expect(paceOf({ label: "", used: 0.7, passed: 0.4 })).toEqual({ words: "At this pace it runs out early", low: false });
  expect(paceOf({ label: "", used: 0.95, passed: 0.99 }).low).toBe(true);
  expect(paceOf({ label: "", used: 1 })).toEqual({ words: "Used up", low: true });
});
