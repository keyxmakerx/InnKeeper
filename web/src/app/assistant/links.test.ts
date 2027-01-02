import { expect, test } from "vitest";
import { labelForAges } from "./links";

test("whose age is missing is said, and of many only the first", () => {
  expect(labelForAges(["Robin"])).toBe("Fill in the missing age of Robin");
  expect(labelForAges(["Robin", " "])).toBe("Fill in the missing ages of Robin and somebody without a name");
  expect(labelForAges(["A", "B", "C", "D", "E"])).toBe("Fill in the missing ages of A, B, C, and 2 more");
});
