// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { StoryMap } from "../../protocol/StoryMap";
import { newPiece, openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import { emptyBook } from "../characters/records";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { type Move, PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, section, Store, WHOLE } from "./testing";
import { Things } from "./things";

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
const say = (words: string, ...moves: Move[]) => tell(words, moves);
async function tell(words: string, moves: Move[], { yes = true, pressed = false } = {}): Promise<void> {
  ai.asked.length = 0;
  ai.moves = moves;
  let isOver = false;
  const sent = talk.send(words, undefined, pressed).finally(() => (isOver = true));
  while (!isOver) {
    if (talk.question) {
      asked++;
      talk.reply(yes);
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

function story(name: string) {
  const robin = newPersona("Robin", "");
  store.put("persona", robin);
  const one = openRoleplay(
    JSON.stringify({ id: crypto.randomUUID(), name, personas: [{ id: robin.id, kind: "persona" }], playing: robin.id, narrator: { style: "voices_everyone" }, seed: 1, readers: [{ own: HOME }], cast: [] }),
  );
  store.put("chat", one);
  return one;
}
const ticked = () => answerOf(talk).maps[0]!.map.draft!.lines.map(({ on }) => on);

test("another AI is told of places that an AI named on a scene's map only after a yes", async () => {
  story("Fog");
  scene("The Quay");
  await say("Make a map for The Quay", "MAP\nadd place: Old Chapel\nEND");
  await answerOf(talk).maps[0]!.keep();
  const away = ai.choice("b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02", "Away");
  const other = new Talk({ data: store.data, models: modelsOf([away]), has: () => true, screen: () => screen, onsignedout: () => {} });
  talk.close();
  talk = other;
  const mill = "MAP\nadd place: Mill\nEND";
  await tell("Change the map of The Quay so that it has a mill", [mill], { yes: false });
  expect(asked).toBe(1);
  expect(ai.asked).toHaveLength(0);
  await say("Change the map of The Quay so that it has a mill", mill);
  expect(asked).toBe(2);
  expect(sent()).toContain("Old Chapel");
  // One yes is enough.
  await say("Change the map of The Quay so that it has a barn", "MAP\nadd place: Barn\nEND");
  expect(asked).toBe(2);
});

test("a map is not kept on the card once others play in the story", async () => {
  const fog = story("Fog");
  await say("Make a map for Fog", PLAN);
  const [card] = answerOf(talk).maps;
  const shared = vi.spyOn(Things.prototype, "isShared").mockImplementation(({ id }) => id === fog.id);
  await card!.keep();
  expect(card!.map.problem).toContain("Others play in this story");
  expect(await maps(fog.id)).toEqual([]);
  shared.mockRestore();
});

test("nothing is ticked if somebody else may have had a say in it", async () => {
  const quay = scene("The Quay");
  store.put("character", person("Gull", { creator: "Somebody" }));
  await say("Look at Gull", { search: { words: "gull" } }, "A bird.");
  await tell("Make a map for The Quay", [PLAN], { pressed: true });
  expect(ticked()).toEqual([false]);
  await say("Make a map for The Quay", PLAN);
  expect(ticked()).toEqual([true]);
  const book = { ...emptyBook(), name: "Harbour" };
  const pier = { ...newPiece({ built_in: "place" }, []), name: "Long Pier", creator: "Somebody" };
  await store.saveAll([
    { id: book.id, collection: "lorebook", parent: null, content: book },
    { id: pier.id, collection: "lore", parent: book.id, content: pier },
    { id: quay.id, collection: "scene", parent: null, content: { ...quay, books: [book.id] } },
  ]);
  await say("Make a map for The Quay", "MAP\nadd place: Mill\nEND");
  expect(ticked()).toEqual([false]);
});

const AWAY = "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02";
/** The same person, with an AI that may read no story of theirs. */
function withAway(): void {
  talk.close();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(AWAY, "Away")]), has: () => true, screen: () => screen, onsignedout: () => {} });
}

test("the name on a button is told to no AI, also after a no", async () => {
  story("Fog");
  story("Fog");
  withAway();
  await say("Make a map for Fog");
  const [label] = talk.said.at(-1)!.answers;
  expect(label).toBe("The story “Fog”");
  await tell(label!, [PLAN], { yes: false });
  expect(talk.problem).toContain("may not read this map");
  await say("Thanks", "You are welcome.");
  expect(sent()).toContain("Thanks");
  expect(sent()).not.toContain("The story “Fog”");
});

test("a place that was drafted from something private is told for a scene's map only after a yes", async () => {
  story("Fog");
  const book = { ...emptyBook(), name: "Harbour" };
  const crypt = { ...newPiece({ built_in: "place" }, []), name: "Old Crypt", drafted_from_private: true };
  const plain = person("Marta");
  const marta = { ...plain, voice: { ...plain.voice!, books: [book.id] } };
  store.put("lorebook", book);
  store.put("lore", crypt, book.id);
  store.put("character", marta);
  withAway();
  // Not kept yet, and then kept.
  await say("Make a scene in a castle with Marta", { search: { words: "marta" } }, { draft: { ...drafted("The Quay"), cast: ["Marta"] } }, "Here it is.");
  await tell("Now make a map for it", [PLAN], { yes: false });
  expect([asked, ai.asked.length]).toEqual([1, 0]);
  const quay = scene("The Mill");
  store.put("scene", { ...quay, books: [book.id] } as { id: string });
  await tell("Make a map for The Mill", [PLAN], { yes: false });
  expect([asked, ai.asked.length]).toEqual([2, 0]);
  talk.startOver();
  await say("Make a map for The Mill", PLAN);
  expect(asked).toBe(3);
  expect(sent()).toContain("Old Crypt");
});

test("what was said about a map goes when the scene is deleted", async () => {
  const quay = scene("The Quay");
  await say("Make a map for The Quay", PLAN);
  await answerOf(talk).maps[0]!.keep();
  talk.startOver();
  await say("Change the map of The Quay so that it has a pier", "Should the boathouse have a cellar?");
  await talk.keep();
  const kept = async () => JSON.stringify(await store.list("settings"));
  expect(await kept()).toContain("have a cellar");
  await store.remove(quay.id);
  await vi.waitFor(async () => expect(await kept()).not.toContain("have a cellar"));
});

test("a name that comes back into the box is still the one on the button", async () => {
  story("Fog");
  story("Fog");
  await say("Make a map for Fog");
  const label = talk.said.at(-1)!.answers[1]!;
  ai.moves = [{ status: 401, body: "{}" }];
  expect(await talk.send(label)).toBe(label);
  await say(label, PLAN);
  expect(answerOf(talk).maps).toHaveLength(1);
  expect(sent()).not.toContain(label);
});

test("a place in the lorebook of somebody hidden is asked about too, without its name", async () => {
  story("Fog");
  const book = { ...emptyBook(), name: "Lair" };
  const plain = person("Strangler", { spoiler: true });
  const hidden = { ...plain, voice: { ...plain.voice!, books: [book.id] } };
  store.put("lorebook", book);
  const crypt = { ...newPiece({ built_in: "place" }, []), name: "Old Crypt", creator: "Somebody", drafted_from_private: true };
  store.put("lore", crypt, book.id);
  store.put("character", hidden);
  const quay = scene("The Quay");
  store.put("scene", { ...quay, cast: [{ piece: hidden.id, importance: null, group: null }] } as { id: string });
  withAway();
  let told = "";
  const timer = setInterval(() => (told ||= JSON.stringify(talk.question?.circles ?? "")), 1);
  await tell("Make a map for The Quay", [PLAN], { yes: false });
  expect([asked, ai.asked.length]).toEqual([1, 0]);
  clearInterval(timer);
  expect(told).not.toMatch(/Old Crypt|Strangler/);
  talk.startOver();
  await say("Make a map for The Quay", PLAN);
  expect([asked, ai.asked.length]).toEqual([2, 1]);
  expect(ticked()).not.toContain(true);
});

test("somebody with a map is drafted, and no map is drawn", async () => {
  await say("Make me a thief with a map", { draft: ondra }, "Here is your thief.");
  expect(talk.problem).toBe("");
  expect(JSON.stringify(ai.asked[0])).not.toContain("The app draws the map itself");
  expect(answerOf(talk).maps).toEqual([]);
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["Ondra"]);
});

test("what is written about a place goes along with a map from the talk, but not what is no AI's", async () => {
  const book = { ...emptyBook(), name: "The coast" };
  store.put("lorebook", book);
  const shed = {
    ...newPiece({ built_in: "place" }, []),
    name: "The Net Shed",
    sections: [section("Looks", "TWO ROOMS UNDER A TIN ROOF."), { ...section("Mine", "FOR ME ALONE."), reader: "nobody" as const }],
  };
  store.put("lore", shed, book.id);
  const quay = scene("The Quay");
  store.put("scene", { ...quay, books: [book.id] } as { id: string });
  await say("Make a map for The Quay", PLAN);
  expect(talk.problem).toBe("");
  expect(sent()).toContain("TWO ROOMS UNDER A TIN ROOF");
  expect(sent()).not.toContain("FOR ME ALONE");
  expect(ticked()).not.toContain(false);
});
