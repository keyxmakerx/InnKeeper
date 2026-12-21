// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import * as engine from "../engine";
import type { Roleplay } from "../engine/types/Roleplay";
import { initSync } from "../wasm/inn_wasm";

const here = import.meta.dirname;

beforeAll(() => {
  initSync({ module: readFileSync(resolve(here, "../wasm/inn_wasm_bg.wasm")) });
});

test("a card becomes a prompt in the browser build", () => {
  const file = readFileSync(
    resolve(here, "../../../crates/inn-engine/tests/fixtures/card_v3.json"),
  );
  const { card, format } = engine.importCard(file);
  expect(format).toBe("v3");
  expect(engine.importCard(engine.cardToJson(card)).card).toEqual(card);
  expect(engine.cardForLibrary(card)).not.toHaveProperty("source");

  const id = "00000000-0000-0000-0000-000000000001";
  const scene: Roleplay = {
    style: "cast",
    cast: [{ id, card, place: "stage" }],
    persona: { id, name: "Sam" },
    branch: [{ id, from: "user", name: "Sam", text: "When does the tide turn?" }],
    chat_seed: 1,
    turn_seed: 2,
  };
  expect(engine.nextSpeakers(scene, { order: "natural", most: 3 })).toEqual([{ character: id }]);
  const prompt = engine.buildPrompt(scene, {
    speaker: { character: id },
    aim: "reply",
    room: { context: 8000, reply: 500 },
  });
  expect(prompt.messages.map((message) => message.role)).toEqual(["system", "user"]);
  expect(prompt.lore).toHaveLength(1);
  expect(prompt.repeats).toBe(1);
});

test("failures arrive as codes", () => {
  const read = () => engine.importCard(new TextEncoder().encode("nonsense"));
  expect(read).toThrow(engine.EngineError);
  expect(read).toThrow("bad_json");
});
