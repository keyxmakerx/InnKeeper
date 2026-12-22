import { expect, test } from "vitest";
import { left, paceOf, tightest } from "./usage";

test("nearly nothing left is not nothing", () => {
  expect([0.999, 1, 1.4, 0, -1].map(left)).toEqual([1, 0, 0, 100, 100]);
});

test("says how long it lasts only when that can be known", () => {
  const pace = (used?: number, passed?: number) => paceOf({ label: "", ...(used === undefined ? {} : { used }), ...(passed === undefined ? {} : { passed }) });
  expect(pace(0.4)).toBeUndefined();
  expect(pace(0.08, 0.02)).toBeUndefined();
  expect(pace(0.4, 0.6)).toBe("Lasts at this pace");
  expect(pace(0.7, 0.4)).toBe("Runs out early at this pace");
  expect(pace(0.95, 0.99)).toBe("Almost used up");
  expect(pace(1)).toBe("Used up");
  expect(pace(1.2)).toBe("120% used, more than the plan has");
  expect(pace()).toBe("The service doesn’t say how much is used");
});

test("shows the limit that ends first, and one that is not known only when there is no other", () => {
  const [week, day, unknown] = [{ label: "week", used: 0.2 }, { label: "day", used: 0 }, { label: "month" }];
  expect(tightest([unknown, day, week])).toBe(week);
  expect(tightest([unknown, day])).toBe(day);
  expect(tightest([unknown])).toBe(unknown);
  expect(tightest([])).toBeUndefined();
});
