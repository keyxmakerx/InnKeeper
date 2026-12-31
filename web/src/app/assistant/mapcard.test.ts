// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import type { StoryMap } from "../../protocol/StoryMap";
import { openScene } from "../../engine";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { type Move, PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, section, Store, WHOLE } from "./testing";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const PLAN = "INSIDE The Boathouse\nKitchen | usual | stove\nEND";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
let asked: number;
beforeEach(async () => {
  screen = { name: "start" };
  asked = 0;
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
});
afterEach(() => {
  talk.close();
  ai.stop();
});

function scene(name: string, text = "A boathouse on stilts.") {
  const one = { ...openScene({ id: crypto.randomUUID(), name, narrator: besideCast() }), sections: [section("Situation", text)] };
  store.put("scene", one);
  return one;
}
async function say(words: string, ...moves: Move[]): Promise<void> {
  ai.asked.length = 0;
  ai.moves = moves;
  let isOver = false;
  const sent = talk.send(words).finally(() => (isOver = true));
  while (!isOver) {
    if (talk.question) {
      asked++;
      talk.reply(true);
    }
    await new Promise((done) => setTimeout(done, 2));
  }
  await sent;
}
const maps = async (parent: string) => (await store.list("map", parent)).flatMap((one) => (one.state === "open" ? [one.content as StoryMap] : []));
const sent = () => JSON.stringify(ai.asked);

test("a map for a scene is drawn from any page, and only Keep saves it", async () => {
  const quay = scene("The Quay");
  scene("The Mill", "A MILL.");
  await say("Make a map for The Quay", PLAN);
  expect(talk.problem).toBe("");
  const [card] = answerOf(talk).maps;
  expect(card!.name).toBe("The Quay");
  expect(card!.map.draft!.asked).toBe("Make a map for The Quay");
  expect(sent()).toContain("on stilts");
  expect(sent()).not.toContain("MILL");
  expect(await maps(quay.id)).toEqual([]);
  await card!.keep();
  expect(card!.map.problem).toBeUndefined();
  expect(await maps(quay.id)).not.toEqual([]);

  // What is asked next goes onto the same card, and it moves down.
  await say("Change the map of The Quay so that it has a pier", "MAP\nadd place: Pier, north of Kitchen\nEND");
  expect(talk.said.flatMap((one) => one.maps)).toEqual([card]);
  expect(card!.map.draft).toBeDefined();
});

test("two of one name are asked about on buttons, and the AI hears of neither", async () => {
  const [one, two] = [scene("The Quay", "FIRST."), scene("The Quay", "SECOND.")];
  await say("Make a map for The Quay", PLAN);
  expect(ai.asked).toHaveLength(0);
  const { answers } = talk.said.at(-1)!;
  expect(answers).toEqual(["The scene “The Quay”", "The scene “The Quay” (2)"]);
  await say(answers[1]!, PLAN);
  const [card] = answerOf(talk).maps;
  const [right, wrong] = card!.map.of === one!.id ? ["FIRST", "SECOND"] : ["SECOND", "FIRST"];
  expect([one!.id, two!.id]).toContain(card!.map.of);
  expect(sent()).toContain(right);
  expect(sent()).not.toContain(wrong);
  await say("Thanks", "You are welcome.");
  expect(sent()).not.toMatch(/\(2\)|SECOND|FIRST/);
});

test("with nothing that fits it says how to name one", async () => {
  await say("Make a map");
  expect(ai.asked).toHaveLength(0);
  expect(talk.said.at(-1)!.text).toContain("Which scene or story");
});

const drafted = (name = "The Salt Gate") => ({
  kind: "scene",
  name,
  sections: [{ title: "Situation", text: "A castle above the salt pans.", reader: "everyone" }, ...EVENTS],
  opening: { title: "", text: "The bell rings twice." },
  cast: ["Ondra"],
});
const ondra = { kind: "character", name: "Ondra", age: 30, line: "Tends the lamp.", ...WHOLE };

test("a scene and its map come in one go, and the map waits for the scene", async () => {
  await say("Make a scene in a castle, with a map", { draft: drafted(), "draft#2": ondra }, "Here it is.", PLAN);
  expect(talk.problem).toBe("");
  const [card] = answerOf(talk).maps;
  expect(card!.waits).toBe(true);
  expect(JSON.stringify(ai.asked.at(-1))).toContain("above the salt pans");
  expect(JSON.stringify(ai.asked[0])).toContain("The app draws the map itself");
  await card!.keep();
  expect(await store.list("map", card!.scene!.id)).toEqual([]);
  const salt = card!.scene!;
  await talk.drafts.keepAll(salt);
  expect(card!.waits).toBe(false);
  await card!.keep();
  expect(await maps(salt.id)).not.toEqual([]);
});

test("what the person wrote over a drafted scene goes to no AI for its map", async () => {
  await say("Make a scene in a castle", { draft: drafted(), "draft#2": ondra }, "Here it is.");
  const salt = talk.drafts.all.find(({ kind }) => kind === "scene")!;
  talk.drafts.change(salt, salt.fields.find(({ what }) => what === "section")!.id, "MY OWN WORDS");
  await say("Now make a map for it", PLAN);
  expect(answerOf(talk).maps).toHaveLength(1);
  expect(sent()).not.toContain("MY OWN WORDS");
});

test("a scene stays when its map cannot be drawn, and its words do not come back", async () => {
  await say("Make a scene in a castle, with a map", { draft: drafted(), "draft#2": ondra }, "Here it is.", "I like maps.", "I like maps.");
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(answerOf(talk).maps).toEqual([]);
  expect(talk.problem).toContain("The scene is there, but not its map.");
});
