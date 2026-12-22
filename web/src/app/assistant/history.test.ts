// @vitest-environment node
import { expect, test } from "vitest";
import type { ChatMessage } from "../../protocol/ChatMessage";
import { loadVault } from "../data/testing";
import { shorten, sizeOf, spoken } from "./history";

loadVault();

const turn = (n: number, size = 400): ChatMessage[] => [
  { role: "user", content: `Question ${n}` },
  { role: "assistant", content: "", tool_calls: [{ id: `c${n}`, name: "read", arguments: "{}" }] },
  { role: "tool", content: "word ".repeat(size), tool_call_id: `c${n}` },
  { role: "assistant", content: `Answer ${n}` },
];

test("the oldest exchanges go first, and always whole", () => {
  const all = [1, 2, 3].flatMap((n) => turn(n));
  expect(shorten(all, 100_000)).toEqual(all);
  expect(shorten(all, sizeOf(turn(3)) + 50)).toEqual(turn(3));
});

test("one long exchange loses what it read, but no answer to a call", () => {
  const short = shorten(turn(1, 4_000), 500);
  expect(sizeOf(short)).toBeLessThan(500);
  expect(short.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "assistant"]);
  expect(short[2]).toMatchObject({ tool_call_id: "c1" });
});

test("a model without tools gets only what was said", () => {
  expect(spoken(turn(1))).toEqual([
    { role: "user", content: "Question 1" },
    { role: "assistant", content: "Answer 1" },
  ]);
});
