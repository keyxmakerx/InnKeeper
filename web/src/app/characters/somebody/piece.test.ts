import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { newPiece, openPiece } from "../../../engine";
import { initSync } from "../../../wasm/inn_wasm";
import { emptyDraft, filledUp, pieceOf, startedWith } from "./piece";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

test("a draft becomes a character that opens, and what is empty stays out", () => {
  const [seen, secret] = emptyDraft().sections;
  const blunt = { name: "Blunt", text: "Says it." };
  const made = pieceOf({
    ...emptyDraft(),
    name: " Bram Oakes ",
    line: "Walks the wall.",
    age: 41,
    sections: [seen!, { ...secret!, text: "Sings at night." }],
    traits: [blunt],
    opening: "“Who’s there?”",
  });
  expect(openPiece(made)).toMatchObject({
    name: "Bram Oakes",
    summary: "Walks the wall.",
    age: 41,
    drafted_from_private: false,
    sections: [
      { title: "Secrets", text: "Sings at night.", reader: "character" },
      { title: "Personality", traits: [blunt] },
    ],
    voice: { openings: [{ text: "“Who’s there?”" }] },
  });
});

test("nobody is without a name, and somebody who wrote nothing gets the usual sections", () => {
  const made = pieceOf(emptyDraft());
  expect(made.name).toBe("New person");
  expect(made.sections.length).toBeGreaterThan(0);
  expect(made.voice!.openings).toEqual([]);
});

test("traits go to what says how somebody is, and both readers get a place", () => {
  const sections = [{ title: "Personality", text: "Calm.", reader: "everyone" as const }];
  const filled = filledUp({ ...emptyDraft(), sections, traits: [{ name: "Proud", text: "" }] });
  expect(filled.sections.map(({ reader }) => reader)).toEqual(["everyone", "character"]);
  expect(pieceOf(filled).sections).toMatchObject([{ title: "Personality", traits: [{ name: "Proud" }] }]);
});

test("a first sentence that may hold a secret is not told to everyone", () => {
  const start = newPiece({ built_in: "person" }, []);
  const sentence = "A watchman who is afraid of the dark and has told nobody.";
  const kept = startedWith(start, sentence, true);
  expect(kept.summary).toBe("");
  expect(kept.sections.filter(({ text }) => text)).toMatchObject([{ title: "Secrets", text: sentence, reader: "character" }]);
  expect(startedWith(start, "A watchman.", false).summary).toBe("A watchman.");
});
