import { expect, test } from "vitest";
import { aboutModel } from "./about";

test("a model says what its service's list tells of it, and no more", () => {
  const small = { id: "a/small", name: "Small", context_tokens: null };
  expect(aboutModel({ ...small, name: "a/small" })).toBe("");
  expect(aboutModel({ ...small, tools: true, context_tokens: 8192 })).toBe(
    `a/small, reads ${(8192).toLocaleString()} tokens, can use tools`,
  );
  expect(aboutModel({ ...small, tools: false })).toBe("a/small, cannot use tools");
  expect(aboutModel({ ...small, tools: false, purpose: "pictures" })).toBe("a/small, makes pictures");
  expect(aboutModel({ ...small, tools: false, reads_scans: true })).toBe(
    "a/small, only copies text out of pictures",
  );
});
