// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { EngineError } from "../engine";
import { RoleplayMemory } from "../engine/memory";
import type { MemoryMessage } from "../engine/types/MemoryMessage";
import { initSync } from "../wasm/inn_wasm";

beforeAll(() => {
  const wasm = resolve(import.meta.dirname, "../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(wasm) });
});

const pieces = [
  { id: "mara", name: "Mara", by_player: false },
  { id: "ilse", name: "Ilse", by_player: false },
];
const settings = { on: true, every: 10, leave: 0, begin: 0 };
// Long enough for a round. Shorter ones wait until more has come together.
const chat: MemoryMessage[] = Array.from({ length: 10 }, (_, n) => ({
  id: `a${n}`,
  speaker: "mara",
  text: n === 1 ? "The blue key is lost. ((slower please))" : "Mara waits by the mill, and nobody comes. ".repeat(7),
  present: ["mara"],
  stamp: { time: "Day 1", place: "The mill" },
}));

test("a round goes from the messages to a stored record and back", () => {
  const memory = new RoleplayMemory();
  memory.setChat(0, chat.slice(0, 9), []);
  expect(memory.due(settings, 0)).toBeNull();
  memory.setChat(9, chat.slice(9), []);
  const due = memory.due(settings, 0)!;
  expect(due).toEqual([0, 10]);

  const run = crypto.randomUUID();
  const asked = memory.ask(run, due, pieces, 8000, 0)!;
  expect(asked.covers).toBe(10);
  expect(asked.request.user).toContain("The blue key is lost.");
  expect(asked.request.user).not.toContain("slower");
  expect(() => memory.answer(run, "I cannot do that.", pieces)).toThrow("not_usable");

  memory.ask(run, due, pieces, 8000, 1);
  const reply = JSON.stringify({
    scenes: [{ text: "Mara waited." }],
    memories: [{ title: "Key", kind: "item", text: "It is lost.", known_by: ["Ilse"], messages: [2] }],
  });
  // After a failure it asks about half as many.
  expect(memory.answer(run, reply, pieces)).toMatchObject({ run, added: 2, claimed: 1 });

  const again = new RoleplayMemory();
  again.setChat(0, chat, []);
  expect(again.put(["{}", memory.record(run)!])).toEqual([0]);
  expect(again.shown()).toEqual(memory.shown());
  const key = again.shown().find((shown) => shown.versions[0]!.kind === "item")!;
  expect(key.versions[0]).toMatchObject({ run, messages: ["a1"], claimed: ["ilse"] });

  const reader = { character: "mara" };
  const wanted = { reader, pieces, stage: ["mara"], history_from: 10, left_out: [] };
  const [story] = again.choose(wanted, 1000);
  expect(story!.text).toBe("Story part 1 of 1 (Day 1, The mill): Mara waited.");

  again.setChat(10, [{ id: "b", speaker: "mara", text: "Which key?", present: ["mara"] }], []);
  const passage = { at: 1, id: "a1", revision: 0, text: "The blue key is lost." };
  expect(again.recall(wanted, [], 500)).toEqual([passage]);
  expect(again.recall({ ...wanted, reader: { character: "ilse" } }, [], 500)).toEqual([]);

  const written = again.act({
    type: "write",
    kind: "place",
    wording: { ...key.versions[0]!.wording, title: "Mill", text: "It burned.", known_by: "everyone" },
  });
  expect(again.record(written.saved[0]!)).toContain("It burned.");
  expect(again.act({ type: "delete", memory: key.id }).saved).toEqual([run]);
  again.takeOut(written.saved);
  expect(again.shown()).toHaveLength(1);
  again.close();
  memory.close();
});

test("messages that no model reads are skipped and can be read later", () => {
  const memory = new RoleplayMemory();
  memory.setChat(0, chat, []);
  const run = crypto.randomUUID();
  for (const tries of [0, 1, 2]) {
    expect(memory.skip(run, "small").saved).toEqual([]);
    expect(memory.ask(run, [0, 10], pieces, 8000, tries)).not.toBeNull();
    expect(() => memory.answer(run, "I cannot do that.", pieces)).toThrow("not_usable");
  }
  expect(memory.ask(run, [0, 10], pieces, 8000, 3)).toBeNull();
  expect(memory.skip(run, "small").saved).toEqual([run]);
  expect(memory.skipped()).toEqual([{ run, messages: ["a0", "a1"] }]);
  expect(memory.worthAnotherLook("small")).toEqual([]);
  expect(memory.worthAnotherLook("large")).toEqual([{ run, from: 0, to: 2 }]);
  memory.act({ type: "read_again", run });
  expect(memory.due(settings, 0)).toEqual([0, 10]);
  memory.close();
});

test("failures arrive as codes", () => {
  const memory = new RoleplayMemory();
  expect(() => memory.setChat(5, [], [])).toThrow(EngineError);
  expect(() => memory.answer("nobody asked", "{}", [])).toThrow("already_read");
});
