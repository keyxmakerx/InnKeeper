import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { partsOf } from "./lines";
import { readable } from "../characters/filled-in";
import { readableParts } from "./reading";
import { full } from "./testing";

beforeAll(() => {
  initSync({ module: readFileSync(resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm")) });
});

test("a name that is filled in later is said in words", () => {
  expect(readable("Mind the globe, {{user}}. {{ User }} and <USER>.")).toBe(
    "Mind the globe, [your name]. [your name] and [your name].",
  );
  expect(readable("{{char}} nods at <bot>.", "Wren")).toBe("Wren nods at Wren.");
  expect(readable("{{char}} nods.")).toBe("[whoever speaks] nods.");
  // Nothing in a name counts as a pattern, and everything else stays.
  expect(readable("{{char}}", "$& $1")).toBe("$& $1");
  expect(readable("{{random:a,b}} {{users}} <u>")).toBe("{{random:a,b}} {{users}} <u>");
});

test("whoever looks at a story reads names, and whoever checks it what stands there", () => {
  const story = full();
  if (story.body === "lorebook" || !("scene" in story.body)) throw new Error("no scene");
  const { scene } = story.body;
  scene.openings[0]!.text = "{{char}} waits for {{user}}.";
  scene.sections[0]!.title = "What {{user}} knows";
  scene.cast[0]!.piece.voice!.openings[0]!.text = "{{char}} waves at {{user}}.";
  const lines = readableParts(story).flatMap(({ lines }) => lines);
  const texts = lines.flatMap(({ label, title = "", text }) => [label, title, text]).join("\n");
  expect(texts).toContain("[whoever speaks] waits for [your name].");
  expect(texts).toContain("What [your name] knows");
  expect(texts).toContain("Little Wren waves at [your name].");
  expect(texts).not.toContain("{{");
  expect(JSON.stringify(partsOf(story))).toContain("{{char}} waves at {{user}}.");
});
