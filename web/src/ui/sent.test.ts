import { expect, it } from "vitest";
import { shares } from "./sent";

it("measures against the room there is", () => {
  expect(shares([100, 300], 1000)).toEqual([10, 30]);
});
it("never goes over the end when there is more than fits", () => {
  expect(shares([600, 600], 600)).toEqual([50, 50]);
});
it("shows small things, leaves out empty ones and survives an empty room", () => {
  expect(shares([1, 0], 100_000)).toEqual([0.5, 0]);
  expect(shares([], 0)).toEqual([]);
});
