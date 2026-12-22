import { expect, test } from "vitest";
import { adviceOn } from "./lengths";

test("the advice says what works well, and what gets lost only once it does", () => {
  const length = { text: "summary" as const, good_from: 100, good_to: 600, loses_from: 1500 };
  expect(adviceOn({ ...length, words: 1 })).toBe("About 1 word. 100 to 600 work well.");
  expect(adviceOn({ ...length, words: 1499 })).toBe("About 1,499 words. 100 to 600 work well.");
  expect(adviceOn({ ...length, words: 1500 })).toBe(
    "About 1,500 words. From about 1,500 on, an AI overlooks parts of it. 100 to 600 work well.",
  );
});
