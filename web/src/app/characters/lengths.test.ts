import { expect, test } from "vitest";
import { adviceOn } from "./lengths";

test("the advice says what works well, and what follows from more", () => {
  const length = { text: "summary" as const, good_from: 100, good_to: 600, loses_from: 1500 };
  expect(adviceOn({ ...length, words: 1 })).toBe("About 1 word. 100 to 600 work well.");
  expect(adviceOn({ ...length, words: 600 })).toBe("About 600 words. 100 to 600 work well.");
  expect(adviceOn({ ...length, words: 1500 })).toBe(
    "About 1,500 words. 100 to 600 work well, the AI may miss parts of more.",
  );
});
