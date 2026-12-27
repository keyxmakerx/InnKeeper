import { expect, test } from "vitest";
import { contextOf, explain, type Target } from "./index";

const own = (base_url: string, through?: "maple") => ({ own: { base_url, through } }) as Target;
const offered = (local: boolean) => ({ global: { local } }) as Target;

test("a model that does not say how much it reads is taken for a small one only at home", () => {
  const assumed = (target: Target) => contextOf({ target, context_tokens: null });
  expect(assumed(own("https://ai.example/v1"))).toBe(32_768);
  expect(assumed(own("http://127.0.0.1:8080/v1", "maple"))).toBe(32_768);
  expect(assumed(own("http://localhost:11434/v1"))).toBe(8192);
  expect(assumed(offered(false))).toBe(32_768);
  expect(assumed(offered(true))).toBe(8192);
});

test("what a service says goes first, then the user's own number", () => {
  const target = own("https://ai.example/v1");
  expect(contextOf({ target, context_tokens: 4096 }, 60_000)).toBe(4096);
  expect(contextOf({ target, context_tokens: null }, 60_000)).toBe(60_000);
});

test("whoever sent too much reads where to set less", () => {
  expect(explain("context_too_long")).toMatch(/“AI services”.*“How it writes”.*“How much of the chat to send”/);
});
