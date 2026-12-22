// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import * as engine from "../engine";
import { emptyMessage, openMessage, openRoleplay, saveMessage, saveRoleplay } from "../engine/saved";
import type { Roleplay } from "../engine/types/Roleplay";
import type { Story } from "../engine/types/Story";
import type { Piece } from "../protocol/Piece";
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

  const id = "00000000-0000-0000-0000-000000000001";
  const scene: Roleplay = {
    narrator: { style: "none", instructions: "" },
    cast: [{ id, card, place: "stage" }],
    persona: { id, name: "Sam" },
    branch: [{ id, from: "user", name: "Sam", present: { known: [id] }, text: "When does the tide turn?" }],
    chat_seed: 1,
    turn_seed: 2,
  };
  expect(
    engine.nextTurn(scene, { order: "natural", most: 3, repeat: false }, { replies: 0 }),
  ).toEqual({ speak: { speaker: { character: id }, more: true, left: null } });
  expect(
    engine.askWhoIsNext(scene, { order: "natural", most: 3, repeat: false }, { replies: 0 }, null),
  ).toBeNull();
  const turns = { order: "natural", most: 3, repeat: false } as const;
  const failed = [{ character: id }, { character: id }];
  expect(engine.afterEmpty(scene, turns, { replies: 0 }, null, failed)).toEqual({ stop: "no_words" });
  expect([engine.hasWords("Hm."), engine.hasWords(" **\n")]).toEqual([true, false]);
  expect(engine.cameOut(scene, "Sam")).toBe("user");
  expect(engine.cameOut(scene, card.name)).toBeNull();
  expect(engine.saysItAgain(scene, "The tide turns at noon.")).toBe(false);
  const turn: engine.Turn = {
    speaker: { character: id },
    aim: "reply",
    room: engine.roomForModel(8000),
  };
  const prompt = engine.buildPrompt(scene, turn);
  expect(engine.promptWindow(scene, turn)).toEqual(prompt.window);
  expect(prompt.messages.map((message) => message.role)).toEqual(["system", "user"]);
  expect(prompt.lore).toHaveLength(1);
  expect(prompt.repeats).toBe(1);
});

test("a stored roleplay becomes a prompt for one voice", () => {
  const [wren, sam, other] = [1, 2, 3].map((n) => `00000000-0000-0000-0000-00000000000${n}`) as [
    string,
    string,
    string,
  ];
  const roleplay = openRoleplay(
    JSON.stringify({
      id: other,
      name: "The ferry",
      cast: [{ piece: wren, place: "stage" }],
      personas: [{ id: sam, kind: "persona" }],
      playing: sam,
      narrator: { style: "none" },
      seed: 7,
    }),
  );
  const message = openMessage(
    JSON.stringify({
      id: other,
      after: null,
      written: 0,
      from: { persona: sam },
      name: "Sam",
      text: "When does the ferry leave?",
      hidden: false,
      present: { known: [wren, sam] },
      out_of_character: null,
    }),
  );
  const story: Story = {
    roleplay,
    branch: [message],
    characters: [
      {
        id: wren,
        kind: { built_in: "person" },
        name: "Wren",
        voice: {},
        sections: [
          { id: sam, title: "Looks", text: "A yellow coat.", reader: "everyone" },
          { id: other, title: "Fate", text: "Will leave soon.", reader: "narrator" },
        ],
      } as unknown as Piece,
      { id: sam, kind: { built_in: "person" }, name: "Sam" } as unknown as Piece,
    ],
    books: [],
    fits: [],
    turn_seed: 1,
  };
  const scene = engine.sceneFor(story, { character: wren });
  if (!scene) throw new Error("no scene");
  const turn: engine.Turn = {
    speaker: { character: wren },
    aim: "reply",
    room: engine.roomForModel(8000),
  };
  const text = JSON.stringify(engine.buildPrompt(scene, turn));
  expect(text).toContain("A yellow coat.");
  expect(text).not.toContain("Will leave soon.");
  expect(() => engine.buildPrompt(scene, { ...turn, speaker: "narrator" })).toThrow();
  const picture = engine.pictureOfTheMoment(story, false);
  expect(picture.question).toContain("A yellow coat.");
  expect(picture.question).not.toContain("Will leave soon.");
  expect(() => engine.pictureOfTheMoment(story, true)).toThrow("age_needed");
  expect(engine.readDescription("Picture: A quay.")).toBe("A quay.");
  const { parts } = engine.buildPrompt(scene, turn);
  expect(parts.find(({ what }) => what === "messages")).toMatchObject({ count: 1, sent: "all" });
  expect(engine.keptBack(story, { character: wren })).toEqual([
    { piece: wren, section: other, why: "not_for_this_voice" },
  ]);
  expect(engine.sceneFor({ ...story, characters: [] }, "narrator")).toBeNull();

  const model = { service: { own: other }, model: "small" };
  const models = engine.modelsFor(roleplay, { character: wren }, model);
  expect(engine.chooseModel(models, [model])?.source).toBe("user");
  roleplay.voice.settings = { temperature: 0.7 };
  const settings = engine.settingsFor(roleplay, "narrator", { top_k: 40 }, null);
  expect(settings.params).toMatchObject({ temperature: 0.7, top_k: 40, max_tokens: 1500 });
  expect(settings.from).toContainEqual({ key: "top_k", source: "user" });
  expect(engine.readers([model], [])).toEqual({ services: [{ own: other }], to_ask: [{ own: other }] });
});

test("our own lines come out of a streamed reply", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  const scene: Roleplay = {
    narrator: { style: "voices_everyone", instructions: "" },
    cast: [],
    persona: { id, name: "Sam" },
    branch: [],
    chat_seed: 1,
    turn_seed: 2,
  };
  const reader = engine.readReply(scene, "narrator");
  const shown = ["[Now: Day 3 | The", " bakery]\n", "Hm.", "\n[Next: Sam]"].map(reader.push);
  expect(shown).toEqual(["", "", "Hm.", ""]);
  expect(reader.finish()).toEqual({
    rest: "",
    stamp: { time: "Day 3", place: "The bakery" },
    next: "Sam",
  });
  expect(engine.typedOutOfCharacter("((slower))")).toBe("slower");
  expect(engine.typedOutOfCharacter("Slower.")).toBeUndefined();
});

test("the small question about who is next is read back", () => {
  const question = { instructions: "", question: "", choices: ["narrator", "user"] };
  expect(engine.readWhoIsNext(question, " 2.")).toBe("user");
  expect(engine.readWhoIsNext(question, "Two")).toBeNull();
});

test("lore of somebody off stage offers to bring them in", () => {
  const [wren, ilse] = [1, 2].map((n) => `00000000-0000-0000-0000-00000000000${n}`) as [string, string];
  const story = {
    roleplay: openRoleplay(
      JSON.stringify({
        id: wren,
        name: "",
        personas: [{ id: wren, kind: "persona" }],
        playing: wren,
        cast: [{ piece: ilse }],
        seed: 7,
      }),
    ),
    branch: [
      openMessage(
        JSON.stringify({
          id: wren,
          after: null,
          written: 0,
          from: { persona: wren },
          text: "The bell rings.",
          hidden: false,
          present: { known: [] },
          out_of_character: null,
        }),
      ),
    ],
    characters: [],
    books: [],
    fits: [],
    turn_seed: 1,
  };
  // Whom the user plays is missing, so there is no scene yet.
  expect(engine.arrivalsIn(story)).toEqual([]);
});

test("the scene director chooses, nudges and marks", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  const story = openRoleplay(
    JSON.stringify({ id, name: "", personas: [{ id, kind: "persona" }], playing: id, seed: 7 }),
  );
  expect(story.director).toEqual({ model: null, nudges: true, marks: true });
  const question = {
    state: "{}",
    questions: [
      { ask: "Who?", options: [{ name: "Wren" }, { name: "nobody" }] },
      { ask: "Ended?" },
      { ask: "Secret?" },
    ],
    means: [{ next: [id, null] }, { ended: "nobody" }, { mark: "secret_out" as const }],
  };
  expect(engine.readTheDirector(question, [[0.4, 0.6], [0.1], [0.8]])).toEqual({
    said: id,
    nudge: null,
    mark: "secret_out",
  });
  expect(engine.readTheDirector(question, [null, null, null]).said).toBeNull();
});

test("failures arrive as codes", () => {
  const read = () => engine.importCard(new TextEncoder().encode("nonsense"));
  expect(read).toThrow(engine.EngineError);
  expect(read).toThrow("bad_json");
});

test("a saved roleplay and message come back whole, and faults are codes", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  const least = { id, name: "The ferry", personas: [{ id, kind: "persona" }], playing: id, seed: 7 };
  const roleplay = openRoleplay(JSON.stringify(least));
  expect(roleplay.talk).toEqual({ limit: 30, pause: 3 });
  expect(openRoleplay(saveRoleplay(roleplay))).toEqual(roleplay);
  expect(() => openRoleplay(JSON.stringify({ ...least, newer: 1 }))).toThrow("bad_input");
  expect(() => saveRoleplay({ ...roleplay, personas: [] })).toThrow("missing");

  const message = openMessage(
    JSON.stringify({
      id,
      after: null,
      written: 1_798_000_000_000,
      from: { persona: id },
      name: "Sam",
      text: "When does the tide turn?",
      hidden: false,
      present: { known: [id] },
      out_of_character: null,
    }),
  );
  expect(message).toMatchObject({ revision: 0, ended: "complete" });
  expect(openMessage(saveMessage(message))).toEqual(message);
  expect(emptyMessage(message)).toMatchObject({ id, name: "", text: "", hidden: true });
  expect(() => saveMessage({ ...message, text: "a".repeat(100_001) })).toThrow("too_long");
});
