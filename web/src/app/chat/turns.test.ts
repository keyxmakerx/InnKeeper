import { expect, test } from "vitest";
import type { TurnOrder } from "../../protocol/TurnOrder";
import type { Ended } from "./playing.svelte";
import { whyEnded } from "./turns";

const told = (why: Ended["why"], order: TurnOrder = "natural", talk = true) =>
  whyEnded({ why, talk, ids: ["a", "b", "c"], from: null }, order, () => "Mara");

test("why they stopped is said in words that fit the order and what was asked", () => {
  expect(told("number")).toBe("They stopped at your limit of 3 replies.");
  expect(told("number", "natural", false)).toBe("They stopped after 3 replies.");
  expect(told("everyone", "list")).toBe("Everyone has spoken. Your turn.");
  expect(told("everyone")).toBe("Nobody has more to say. Your turn.");
  expect(told("no_speaker", "manual")).toBe("Tap who speaks next.");
  expect(told("no_speaker")).toBe("Nobody here can speak. Bring someone in.");
  expect(told("rest")).toBe("The scene has come to rest.");
  expect(told({ stands_by: "mara" })).toBe("They are waiting for Mara.");
});
