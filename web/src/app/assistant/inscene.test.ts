// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import { openScene } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { type Move, PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, Store, WHOLE } from "./testing";
import { howMany, isForScene, saysDraft, staysOutOfScene } from "./words";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  screen = { name: "start" };
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const scene = (cast?: unknown, name = "The Salt Gate") => ({
  kind: "scene",
  name,
  sections: [{ title: "Situation", text: "They wait for the tide.", reader: "everyone" }, ...EVENTS],
  opening: { title: "", text: "The bell rings twice." },
  ...(cast === undefined ? {} : { cast }),
});
const who = (name: string) => ({ kind: "character", name, age: 30, line: "Tends the lamp.", ...WHOLE });
/** One answer that drafts all of these. */
const all = (...those: object[]): Move => Object.fromEntries(those.map((one, at) => [`draft#${at}`, one]));
/** As somebody presses who keeps everything on every card. */
async function keepAll(): Promise<void> {
  for (const one of [...talk.drafts.all]) {
    if (one.exists) for (const { id, state } of one.fields) state || (await talk.drafts.keep(one, id));
    else await talk.drafts.keepAll(one);
  }
}
async function say(words: string, ...moves: Move[]): Promise<void> {
  ai.moves = moves;
  const sent = talk.send(words);
  let isOver = false;
  void sent.finally(() => (isOver = true));
  while (!isOver) {
    if (talk.question) talk.reply(true);
    await new Promise((done) => setTimeout(done, 2));
  }
  await sent;
}
const contents = async <T>(what: "scene" | "character") => (await store.list(what)).flatMap((one) => (one.state === "open" ? [one.content as T] : []));
/** The names in each scene that is saved. */
async function casts(): Promise<Record<string, string[]>> {
  const people = await contents<Piece>("character");
  const scenes = await contents<Scene>("scene");
  return Object.fromEntries(scenes.map(({ name, cast }) => [name, cast.map(({ piece }) => people.find(({ id }) => id === piece)!.name)]));
}

test("a model without tools connects them as well", async () => {
  const written = "DRAFT scene\nName: The Salt Gate\nLine: A port.\n## Situation\nThey wait.\nEND\nDRAFT character\nName: Ondra\nLine: Owns six barges.\nEND";
  await say("Make me a scene and a sailor", { status: 400, body: JSON.stringify({ error: { message: "small does not support tools" } }) }, written);
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra"] });
});

const TWO = [who("Ondra"), who("Pell")];
const WISH = "Make a scene at a harbour with two sailors";
test.each<[string, Move[]]>([
  ["names everybody", [all(scene(["Ondra", "Pell"]), ...TWO)]],
  ["names nobody", [all(scene(), ...TWO)]],
  ["comes after its people and names nobody", [all(...TWO, scene())]],
  ["names one of them", [all(scene(["Ondra"]), ...TWO), all(who("Pell"))]],
  ["names them in one text", [all(scene("Ondra, Pell"), ...TWO)]],
  ["names them as objects", [all(scene([{ name: "Ondra" }, { name: "Pell", role: "cook" }]), ...TWO)]],
  ["says who they are beside the name", [all(scene(["Ondra (the cook)", "Pell, a sailor"]), ...TWO)]],
])("the people of an answer are in its scene when it %s", async (_, moves) => {
  await say(WISH, ...moves);
  const drafted = talk.drafts.all.find(({ kind }) => kind === "scene")!;
  // The cards say so before anything is kept.
  for (const one of talk.drafts.all) if (one.kind === "character") expect(talk.drafts.scenesOf(one)).toEqual([drafted]);
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell"] });
});

test("somebody new comes with an outfit and is in the scene of the same answer", async () => {
  const dressed = { ...who("Ondra"), outfits: [{ name: "Party", wears: "red coat, silver shoes" }] };
  await say("Make a scene at a harbour with a sailor who has a party outfit", all(scene(["Ondra"]), dressed));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra"] });
  const [ondra] = await contents<Piece>("character");
  expect(ondra!.voice!.ledger.outfits).toMatchObject([{ name: "Party", pieces: [{ name: "red coat" }, { name: "silver shoes" }] }]);
});

test("as many people as the person asked for, and one more whom the AI adds by itself is in it too", async () => {
  const five = ["Ada", "Bea", "Cid", "Dov", "Eli"];
  await say("Make a scene with 5 people", all(scene(five), ...five.map(who)));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": five });
  expect([howMany("make five of them"), howMany("a scene at 5pm"), howMany("two people")]).toEqual([5, 0, 0]);
});

test("people of a later answer are in the scene of the talk, kept or not, if the person means it", async () => {
  await say("Make a scene at a harbour", all(scene([])));
  await say("Now make two characters for that scene", all(...TWO));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell"] });
  // Asked whether that is one of those who are there, the AI says so once more.
  await say("Add a cook", all(who("Mirel")), all(who("Mirel")));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell", "Mirel"] });
  // This one has nothing to do with it.
  await say("Make me a night nurse", all(who("Sefa")));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell", "Mirel"] });
});

test("“a scene with them” has those of the answer before, and nobody from earlier", async () => {
  await say("Make me a night nurse", all(who("Sefa")));
  await say("Make two sailors", all(...TWO));
  await keepAll();
  await say("Now a scene with them", all(scene()));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell"] });
});

test("nobody goes in where the person says no, or where it could be one of two scenes", async () => {
  await say("Make a scene at a harbour, and a nurse who is not in the scene", all(scene(["Pell"]), ...TWO));
  await say("Make two scenes and a cook", all(scene([], "The Mill"), scene([], "The Quay"), who("Mirel")));
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Pell"], "The Mill": [], "The Quay": [] });
});

test("people and a scene that are there already come together by a press", async () => {
  for (const name of ["Vera", "Ivo"]) store.put("character", person(name));
  const quay = openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() });
  store.put("scene", quay);
  screen = { name: "scene", id: quay.id } as unknown as Screen;
  await say("Put Vera and Ivo into The Quay", { search: { words: "vera" }, "search#2": { words: "ivo" }, "search#3": { words: "quay" } }, { read: { ref: "scene-1" } }, "…");
  const refs = [...JSON.stringify(ai.asked.at(-1)!.messages).matchAll(/(character|scene)-\d+/g)].map(([one]) => one);
  const cast = [...new Set(refs.filter((one) => one.startsWith("character")))];
  await say("Go on", { read: { ref: refs.find((one) => one.startsWith("scene"))! } }, { draft: { ref: refs.find((one) => one.startsWith("scene"))!, cast } }, "Here.");
  expect(await casts()).toEqual({ "The Quay": [] });
  await keepAll();
  expect((await casts())["The Quay"]!.sort()).toEqual(["Ivo", "Vera"]);
});

test("an answer that only says it drafts something is asked for the draft once, and it is said if none comes", async () => {
  await say("Make me a character who paints signs", "I'm drafting them for you now.", all(who("Vince")), "Here is Vince.");
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["Vince"]);
  expect(JSON.stringify(ai.asked)).toContain("words alone make no card");
  expect(talk.said.map(({ text }) => text).join()).not.toContain("drafting");
  expect(talk.problem).toBe("");

  const before = ai.asked.length;
  await say("Make him taller", "I've updated the draft.", "I've updated it.");
  expect(ai.asked).toHaveLength(before + 2);
  expect(talk.problem).toContain("Nothing was drafted.");

  // Questions and answers stay what they are.
  for (const [words, answer] of [["What do you think of him?", "I made him kind."], ["Thanks", "Any time."]] as const) {
    const asked = ai.asked.length;
    await say(words, answer);
    expect(ai.asked).toHaveLength(asked + 1);
    expect(talk.problem).toBe("");
  }
});

test("a scene or somebody under the ref of somebody else writes over nobody", async () => {
  await say("Make two sailors", all(...TWO));
  await keepAll();
  await say("Now make a scene with them", all({ ...scene(["Ondra", "Pell"]), ref: "draft-1" }), "Here.");
  await keepAll();
  expect(await casts()).toEqual({ "The Salt Gate": ["Ondra", "Pell"] });
  // The scene waits for both, and the AI gives the second the ref of the first.
  await say("Make a scene in a mill with two people", all(scene(["Mirel", "Tobin"], "The Mill"), who("Mirel")), all({ ...who("Tobin"), ref: talk.drafts.byRef("draft-7") ? "draft-7" : "draft-1" }));
  await keepAll();
  expect((await casts())["The Mill"]).toEqual(["Mirel", "Tobin"]);
  expect((await contents<Piece>("character")).map(({ name }) => name).sort()).toEqual(["Mirel", "Ondra", "Pell", "Tobin"]);
  // A new name for the same one stays a change.
  await say("Call Tobin Hark instead", all({ ref: talk.drafts.named("character", "Tobin")!.ref, kind: "character", name: "Hark" }));
  expect(talk.drafts.all.filter(({ kind }) => kind === "character")).toHaveLength(4);
});

test("which words mean the scene of the talk", () => {
  for (const words of ["two people for it", "add a cook", "make somebody for this scene", "a rival in the story"]) expect(isForScene(words), words).toBe(true);
  for (const words of ["make me a baker", "somebody good at cards"]) expect(isForScene(words), words).toBe(false);
  for (const words of ["but don't put them in the scene", "a separate character"]) expect(staysOutOfScene(words), words).toBe(true);
  for (const words of ["a scene with two nuns", "add a cook to it"]) expect(staysOutOfScene(words), words).toBe(false);
  for (const text of ["I've drafted Vera.", "The draft is ready.", "I'll write her now."]) expect(saysDraft(text), text).toBe(true);
  for (const text of ["I did not change anything.", "Vera is a baker."]) expect(saysDraft(text), text).toBe(false);
});

test("an answer that only speaks of cards is not lost when the app asks once more", async () => {
  await say("Tell me how this works", "You ask, and I show the draft as a card.", "There is nothing to draft.");
  expect(talk.said.map(({ text }) => text).join("\n")).toContain("I show the draft as a card.");
  expect(talk.problem).toBe("");
});
