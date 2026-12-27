// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Clearing } from "./clearing.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";
import { wantsCleared } from "./words";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const AWAY = "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  screen = { name: "start" };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME), ai.choice(AWAY, "Far Away")]), has: () => true, screen: () => screen, onsignedout: () => {} });
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const somebody = (name: string, part: Partial<Piece> = {}) => {
  const one = person(name, { summary: `Line of ${name}.`, sections: [section("About", "One two three.")], ...part });
  store.put("character", one);
  return one;
};
function scene(name: string, cast: Piece[]) {
  const one = { ...openScene({ id: crypto.randomUUID(), name, narrator: besideCast() }), cast: cast.map(({ id }) => ({ piece: id, importance: null, group: null })) };
  store.put("scene", one);
  return one;
}
function story(name: string, cast: Piece[]): SavedRoleplay {
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name, personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [{ own: HOME }], cast: cast.map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", saved);
  return saved;
}
const hasTool = () => ai.asked.at(-1)!.tools!.some((one) => JSON.stringify(one).includes('"clear_out"'));
const refs = () => [...new Set(JSON.stringify(ai.results).match(/(?:character|scene|story|persona|lorebook)-\d+/g) ?? [])];
/** Searches by the name, and then asks for the card with all that was found. */
async function card(words = "Delete all Veras", search = "vera"): Promise<Clearing | undefined> {
  ai.moves = [{ search: { words: search } }, "Found."];
  await talk.send(`Find ${search}`);
  const found = refs();
  ai.moves = [{ clear_out: { refs: found } }, "Look at the card."];
  await talk.send(words);
  return answerOf(talk).clearings[0];
}
const there = async (one: { id: string }) => !!(await store.get(one.id));

test("the words that ask for something to be deleted", () => {
  for (const yes of ["Delete these four", "get rid of the copies", "Please remove the duplicates", "Can you clean up my characters?", "erase Vera"]) expect(wantsCleared(yes), yes).toBe(true);
  for (const no of ["Don't delete Vera", "Remove the beard from Ivo", "Make me somebody new", "Ja, bitte", "Yes"]) expect(wantsCleared(no), no).toBe(false);
});

test("the tool is there only after the person typed it, and ends with what they write next", async () => {
  somebody("Vera");
  ai.moves = [{ search: { words: "vera" } }, { offer: { answers: ["Yes, delete them all"] } }, "Shall I delete them?"];
  await talk.send("Which Veras do I have?");
  expect(hasTool()).toBe(false);
  // A press on what the AI offered is no word of the person's.
  ai.moves = [{ clear_out: { refs: ["character-1"] } }, "Hm."];
  await talk.press("Yes, delete them all");
  expect(hasTool()).toBe(false);
  expect(answerOf(talk).clearings).toEqual([]);
  ai.moves = ["Look."];
  await talk.send("Delete Vera");
  expect(hasTool()).toBe(true);
  ai.moves = ["Fine."];
  await talk.send("Thanks");
  expect(hasTool()).toBe(false);
});

test("a plain yes to its question opens no card, and the page says what to write", async () => {
  somebody("Vera");
  const ask = async () => {
    ai.moves = ["I found two. Shall I delete them?"];
    await talk.send("Which Veras do I have?");
    expect(talk.needsWords).toBe(false);
    ai.moves = ["I cannot do that."];
  };
  for (const yes of ["Yes", "ok, please do", "Yeah both"]) {
    await ask();
    await talk.send(yes);
    expect(talk.needsWords, yes).toBe(true);
    expect(hasTool()).toBe(false);
  }
  await ask();
  await talk.press("Delete them all");
  expect(talk.needsWords).toBe(true);
  expect(hasTool()).toBe(false);
  // The AI is told nothing of it.
  expect(JSON.stringify(ai.asked)).not.toContain("a yes alone");
  for (const other of ["Yes, delete them", "No", "Who is Vera?"]) {
    await ask();
    await talk.send(other);
    expect(talk.needsWords, other).toBe(false);
  }
  ai.moves = ["The mill is old. Shall I write more?"];
  await talk.send("Tell me of the mill");
  ai.moves = ["More."];
  await talk.send("Yes");
  expect(talk.needsWords).toBe(false);
  await ask();
  await talk.send("Yes");
  talk.startOver();
  expect(talk.needsWords).toBe(false);
});

test("nothing goes before the press, and then only what is ticked", async () => {
  const veras = [somebody("Vera"), somebody("Vera", { summary: "The one I worked on.", sections: [section("About", "Many more words stand in this one.")] }), somebody("Vera")];
  const shown = (await card())!;
  expect(shown.rows.map(({ line, size }) => [line, size])).toContainEqual(["The one I worked on.", "12 words"]);
  expect(new Set(shown.rows.map(({ print }) => print)).size).toBe(3);
  expect(shown.going).toHaveLength(3);
  for (const one of veras) expect(await there(one)).toBe(true);
  shown.tick(veras[1]!.id, false);
  await shown.remove();
  expect(await Promise.all(veras.map(there))).toEqual([false, true, false]);
  expect(shown).toMatchObject({ isOver: true, gone: ["Vera", "Vera"], kept: [] });

  // The AI hears which refs are gone, and nothing else.
  ai.moves = ["Good."];
  await talk.send("Thanks");
  expect(ai.asked.at(-1)!.messages.at(-1)!.content).toMatch(/deleted: character-\d, character-\d[\],]/);
});

test("whatever a story or scene uses is named, and has no tick at first", async () => {
  const [vera, other] = [somebody("Vera"), somebody("Vera")];
  scene("The Quay", [vera]);
  story("The Harbour", [vera]);
  const shown = (await card())!;
  const rows = new Map(shown.rows.map((one) => [one.id, one]));
  expect([...rows.get(vera.id)!.uses].sort()).toEqual(["the scene “The Quay”", "the story “The Harbour”"]);
  expect(rows.get(other.id)!.uses).toEqual([]);
  expect(shown.going.map(({ id }) => id)).toEqual([other.id]);
});

test("a story has no tick at first, also if nothing uses it", async () => {
  const vera = somebody("Vera at the quay");
  const quay = story("The Quay", []);
  const shown = (await card("Delete the quay", "quay"))!;
  expect(new Set(shown.rows.map(({ id }) => id))).toEqual(new Set([vera.id, quay.id]));
  expect(shown.going.map(({ id }) => id)).toEqual([vera.id]);
});

test("in an open story it finds what lies outside of it", async () => {
  const harbour = story("The Harbour", [somebody("Vera")]);
  for (let n = 0; n < 3; n++) somebody("Net mender");
  screen = { name: "write", story: harbour.id };
  ai.moves = [{ search: { words: "mender" } }, "Found."];
  await talk.send("Get rid of the copies of whom you made");
  expect(answerOf(talk).found).toHaveLength(3);
  ai.moves = [{ clear_out: { refs: refs() } }, "Look."];
  await talk.send("Delete those three");
  expect(answerOf(talk).clearings[0]!.going).toHaveLength(3);
});

test("after text by somebody else nothing is ticked at first", async () => {
  somebody("Vera", { creator: "Gull" });
  const timer = setInterval(() => talk.question && talk.reply(true), 5);
  ai.moves = [{ search: { words: "vera" } }, "Found."];
  await talk.send("Find Vera");
  ai.moves = [{ read: { ref: "character-1" } }, "Read."];
  await talk.send("Read Vera");
  ai.moves = [{ clear_out: { refs: ["character-1"] } }, "Look."];
  await talk.send("Delete Vera");
  clearInterval(timer);
  const [shown] = answerOf(talk).clearings;
  expect(shown!.rows).toHaveLength(1);
  expect(shown!.going).toEqual([]);
});

test("what changed since the card was made stays, and waits for another press", async () => {
  const vera = somebody("Vera");
  const shown = (await card())!;
  const later: Piece = { ...vera, summary: "I wrote this just now." };
  store.put("character", later);
  await shown.remove();
  expect(await there(vera)).toBe(true);
  expect(shown.isOver).toBe(false);
  expect(shown.changed.has(vera.id)).toBe(true);
  expect(shown.rows[0]!.line).toBe("I wrote this just now.");
  expect(shown.going).toEqual([]);
  // A story that uses them by now is a change too.
  shown.tick(vera.id, true);
  story("The Harbour", [vera]);
  await shown.remove();
  expect(await there(vera)).toBe(true);
  expect(shown.rows[0]!.uses).toEqual(["the story “The Harbour”"]);
  shown.tick(vera.id, true);
  await shown.remove();
  expect(await there(vera)).toBe(false);
});

test("what was told of somebody deleted still goes to no other service without a question", async () => {
  const vera = somebody("Vera");
  story("The Harbour", [vera]);
  const shown = (await card())!;
  shown.tick(vera.id, true);
  await shown.remove();
  expect(await there(vera)).toBe(false);
  talk.use({ service: { own: AWAY }, model: talk.choice!.ref.model });
  const { length } = ai.asked;
  const going = talk.send("Go on");
  await vi.waitFor(() => expect(talk.question?.things.map(({ name }) => name)).toEqual(["Vera"]));
  talk.reply(false);
  await going;
  expect(ai.asked).toHaveLength(length);
});

test("the same once their story is deleted too, and the service that was told goes on", async () => {
  const vera = somebody("Vera", { for_story: true });
  const harbour = story("The Harbour", [vera]);
  await card();
  await store.remove(harbour.id);
  await store.remove(vera.id);
  await vi.waitFor(() => expect(talk.notKept).toBe("deleted"));
  ai.moves = ["Yes."];
  await talk.send("Go on");
  expect(talk.problem).toBe("");
  expect(talk.question).toBeNull();
  talk.use({ service: { own: AWAY }, model: talk.choice!.ref.model });
  const { length } = ai.asked;
  const going = talk.send("Go on");
  await vi.waitFor(() => expect(talk.question?.things.map(({ name }) => name)).toEqual(["Vera"]));
  talk.reply(false);
  await going;
  expect(ai.asked).toHaveLength(length);
});

test("only refs count, and somebody hidden is like nobody", async () => {
  somebody("Vera");
  const heir = somebody("Heir", { spoiler: true });
  ai.moves = [{ search: { words: "vera" } }, "Found."];
  await talk.send("Find Vera");
  screen = { name: "change", thing: heir.id };
  ai.moves = [{ clear_out: { refs: ["Vera", "Heir", heir.id, "character-2", "character-99"] } }, "Hm."];
  await talk.send("Delete Vera and the heir");
  expect(answerOf(talk).clearings).toEqual([]);
  const answer = String((ai.results[0] as { problem: string }).problem);
  expect(answer.match(/No such ref/g)).toHaveLength(5);
  expect(answer.replaceAll(/No such ref: [^.]*\./g, "No such ref.")).not.toMatch(/Heir|hidden/);
});

test("a ref of the open page is not enough, and somebody hidden since is gone for the AI", async () => {
  const vera = somebody("Vera");
  screen = { name: "change", thing: vera.id };
  ai.moves = [{ clear_out: { refs: ["character-1"] } }, "Hm."];
  await talk.send("Delete this one");
  expect(ai.sent).toContain("character-1");
  expect(answerOf(talk).clearings).toEqual([]);
  ai.moves = [{ read: { ref: "character-1" } }, "Read."];
  await talk.send("Read it");
  const hidden: Piece = { ...vera, spoiler: true };
  store.put("character", hidden);
  ai.moves = [{ clear_out: { refs: ["character-1"] } }, "Hm."];
  await talk.send("Now delete it");
  expect(answerOf(talk).clearings).toEqual([]);
  expect(JSON.stringify(ai.results)).toContain("No such ref: character-1");
});

test("a scene that is not kept yet loses whoever is deleted", async () => {
  const [vera, ivo] = [somebody("Vera"), somebody("Ivo")];
  ai.moves = [{ search: { words: "vera" } }, { search: { words: "ivo" } }, "Found."];
  await talk.send("Find Vera and Ivo");
  ai.moves = [{ draft: { kind: "scene", name: "The Quay", cast: ["character-1", "character-2"] } }, "Here."];
  await talk.send("Make a scene with Vera and Ivo");
  const [quay] = answerOf(talk).drafts;
  const people = () => quay!.fields.find(({ what }) => what === "cast");
  expect(people()).toMatchObject({ people: [vera.id, ivo.id], text: "Vera, Ivo" });
  ai.moves = [{ clear_out: { refs: ["character-1"] } }, "Look."];
  await talk.send("Delete Vera");
  await answerOf(talk).clearings[0]!.remove();
  await vi.waitFor(() => expect(people()).toMatchObject({ people: [ivo.id], text: "Ivo" }));
});

test("there is one card at a time, with twenty things at most, and none again after “Not now”", async () => {
  for (let n = 0; n < 3; n++) somebody("Vera");
  const shown = (await card())!;
  ai.moves = [{ clear_out: { refs: refs() } }, "Hm."];
  const again = await (talk as unknown as { desk: { run(call: object, service: object): Promise<string> } }).desk.run({ name: "clear_out", arguments: '{"refs":["character-1"]}' }, { own: HOME });
  expect(again).toContain("There is a card for that already");
  shown.close();
  const after = await (talk as unknown as { desk: { run(call: object, service: object): Promise<string> } }).desk.run({ name: "clear_out", arguments: '{"refs":["character-1"]}' }, { own: HOME });
  expect(after).toContain("Nothing can be deleted now");
  // What they write next closes a card that was left open.
  const next = (await card("Then delete the Veras after all"))!;
  ai.moves = ["Fine."];
  await talk.send("Wait");
  expect(next.isOver).toBe(true);
  await next.remove();
  expect(await store.data.list("character")).toHaveLength(3);
});

test("a draft of somebody who is deleted leaves the conversation, and brings nobody back into a scene", async () => {
  ai.moves = [{ draft: { kind: "scene", name: "The Quay", cast: ["Vera"] }, "draft#2": { kind: "character", name: "Vera", age: 40, line: "Mends nets." } }, "Here."];
  await talk.send("Make a new scene with a net mender");
  const [quay, vera] = answerOf(talk).drafts;
  await talk.drafts.keep(vera!, vera!.fields.find(({ what }) => what === "name")!.id);
  ai.moves = [{ clear_out: { refs: [vera!.ref] } }, "Look."];
  await talk.send("Delete Vera again");
  await answerOf(talk).clearings[0]!.remove();
  await vi.waitFor(() => expect(talk.drafts.all).toEqual([quay]));
  expect(talk.said.flatMap(({ drafts }) => drafts)).toEqual([quay]);
  await talk.drafts.keep(quay!, quay!.fields.find(({ what }) => what === "name")!.id);
  expect(((await store.get(quay!.id)) as { content: { cast: [] } }).content.cast).toEqual([]);
});

test("a persona says what goes with it, and a story counts its messages", async () => {
  const saved = story("Robin's Harbour", []);
  const { id } = saved.personas[0]!;
  const wish = { id: crypto.randomUUID(), text: "A boat.", on: true, covered: false, hints: [] };
  store.put("persona", { ...newPersona("Robin", "Wet boots."), id, limits: [{ id: crypto.randomUUID(), text: "No storms.", firmness: "never" }], wishes: [wish] } as unknown as Piece);
  const shown = (await card("Delete all of Robin", "robin"))!;
  expect(shown.rows.find((one) => one.id === id)?.uses).toEqual(["the story “Robin's Harbour”"]);
  expect(shown.rows.find((one) => one.id === id)?.loses).toBe("Its limits stay in that story, and its secret wishes are deleted.");
  expect(shown.rows.find(({ id }) => id === saved.id)).toMatchObject({ what: "story", size: "0 messages" });
  expect(shown.hasHomes).toBe(false);
  shown.tick(saved.id, true);
  expect(shown.hasHomes).toBe(true);
});
