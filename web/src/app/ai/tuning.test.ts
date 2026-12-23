// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { checkSettings, initSync } from "../../wasm/inn_wasm";
import { accepts, settingsTable } from "./index";
import type { OwnService } from "./service";
import { doubts, fitting, rowsFor, toTuning, toValues, usualFor } from "./tuning";

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

const at = (base_url: string, model: string): { own: OwnService } => ({
  own: { id: "a", kind: "openai_compatible", base_url, key: null, model, no_retention: true },
});

test("settings of another model are brought within what this one reaches", async () => {
  const rows = rowsFor(await settingsTable(), await accepts(at("http://localhost:1/v1", "small")), 4096);
  const kept = { temperature: 0.7, context_tokens: 100_000, max_tokens: null, stop: ["Sam:"] };
  expect(fitting(rows, kept)).toEqual({ temperature: 0.7, context_tokens: 4096, stop: ["Sam:"] });
});

test("every setting can be drawn, and all that a slider reaches can be saved", async () => {
  const table = await settingsTable();
  const uses = await accepts(at("http://localhost:1/v1", "small"));
  for (const context of [null, 4096, 200_000]) {
    const rows = rowsFor(table, uses, context);
    expect(rows).toHaveLength(table.length);
    for (const row of rows) {
      if (row.type !== "number") continue;
      expect(row.max, row.id).toBeGreaterThan(row.min);
      for (const value of [row.min, row.max]) {
        expect(() => checkSettings(JSON.stringify({ [row.id]: value }))).not.toThrow();
      }
    }
  }
});

test("a setting that the model has no use for says why", async () => {
  const table = await settingsTable();
  const openai = await accepts(at("https://api.openai.com/v1", "gpt-4o"));
  const unused = rowsFor(table, openai, null).filter((row) => row.unused);
  expect(unused.map(({ id }) => id)).toContain("top_k");
  const router = await accepts(at("https://openrouter.ai/api/v1", "a/b"));
  expect(rowsFor(table, router, null).some((row) => row.unused)).toBe(false);
  // Said once, and not beside every setting.
  expect(doubts(router)).toHaveLength(1);
});

test("what is as usual is not saved", async () => {
  const usual = usualFor(await settingsTable(), { context: 8192, reply: 1500 });
  expect(usual.temperature?.value).toBe(1);
  expect(usual.max_tokens?.value).toBe(1500);
  expect(toValues({ temperature: 0.5, top_p: null })).toEqual({ temperature: 0.5 });
  const values = { temperature: 0, reasoning_effort: "", stop: [] };
  expect(toTuning(values)).toEqual({ temperature: 0 });
  expect(toTuning({ stop: ["Sam:"] })).toEqual({ stop: ["Sam:"] });
});
