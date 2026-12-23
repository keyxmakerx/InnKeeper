import { expect, test } from "vitest";
import type { MyService } from "../ai/mine.svelte";
import { describe } from "./services";

const told = (own: Partial<MyService>) =>
  describe({ services: [{ id: "1", name: "My secret name", ...own } as MyService], offered: [] }, { own: "1" });

test("the others hear which company reads, and never an address or the host's own name for it", () => {
  expect(told({ base_url: "https://openrouter.ai/api/v1" })).toEqual({ name: "OpenRouter", local: false });
  expect(told({ base_url: "https://ai.example/v1" })).toEqual({ name: "A service that the host chose", local: false });
});

test("a program at home that hands the text on to Maple goes by Maple's name", () => {
  const base_url = "http://127.0.0.1:8080/v1";
  expect(told({ base_url, through: "maple" })).toEqual({ name: "Maple", local: false });
  expect(told({ base_url })).toEqual({ name: "A program that the host runs", local: false });
});
