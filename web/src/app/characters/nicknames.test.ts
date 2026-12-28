import { expect, test } from "vitest";
import { asNicknames } from "./nicknames";

test("no more and no longer nicknames than one person can have", () => {
  expect(asNicknames(["Sparky", "Kit"])).toEqual(["Sparky", "Kit"]);
  expect(asNicknames(Array.from({ length: 12 }, (_, n) => `Kit ${n}`))).toHaveLength(8);
  expect(asNicknames(["\u{1f525}".repeat(70)])).toEqual(["\u{1f525}".repeat(60)]);
});
