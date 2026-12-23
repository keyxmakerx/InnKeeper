import { expect, test } from "vitest";
import { pacer } from "./pace";

const run = (gaps: readonly number[]) => {
  const slow = pacer();
  let now = 0;
  return gaps.filter((gap) => slow((now += gap))).length;
};
const times = (count: number, gap: number) => Array.from({ length: count }, () => gap);

test("a device that keeps up is left alone, also when one picture takes long", () => {
  expect(run(times(200, 16))).toBe(0);
  expect(run(times(200, 33))).toBe(0);
  expect(run([...times(20, 16), 300, ...times(20, 16), 300, ...times(20, 16)])).toBe(0);
});

test("one that does not is noticed after a second or two, and once", () => {
  expect(run(times(30, 90))).toBe(1);
});

test("what was drawn before a pause does not count", () => {
  expect(run([...times(15, 90), 2000, ...times(15, 90)])).toBe(0);
  // Single steps with long breaks are no movement at all.
  expect(run(times(200, 900))).toBe(0);
});
