// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { clear, planner } from "../characters/clearing";
import { newPersona } from "../characters/personas";
import { emptyBook } from "../characters/records";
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
/** What the window does once the person looked through it, without those they left out. */
async function remove(shown: Clearing, out: readonly { id: string }[] = []): Promise<void> {
  const all = await shown.toLookThrough();
  if (!all) return;
  const going = all.filter(({ id }) => !out.some((one) => one.id === id));
  expect(await clear(store.data, going, [], (id) => shown.went(id))).toEqual([]);
  shown.close();
}
const there = async (one: { id: string }) => !!(await store.get(one.id));

test("the words that ask for something to be deleted", () => {
  for (const yes of ["Delete these four", "get rid of the copies", "Please remove the duplicates", "Can you clean up my characters?", "erase Vera", "remove Ivo", "Remove my characters", "wipe my account clean", "clear everything", "get rid of it all", "I want to start from scratch", "I want a clean slate", "How do I do that? Just delete Vera", "I want you to delete everything I built", "Remove all copies from my collection", "Remove Ivo from my characters"]) expect(wantsCleared(yes), yes).toBe(true);
  for (const no of ["Don't delete Vera", "Remove the beard from Ivo", "How do I delete a story?", "Where can I erase my scenes?", "Remove Ivo's beard", "Remove Ivo’s scar", "Make the story start with a storm", "Clear skies over the harbour", "Remove Ivo from The Quay", "Write a scene where they start fresh in a new town", "Let's start from scratch with Vera's backstory", "Wipe the smile off his face", "Make me somebody new", "Ja, bitte", "Yes"]) expect(wantsCleared(no), no).toBe(false);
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

test("nothing goes before the press, and then only what is not left out", async () => {
  const veras = [somebody("Vera"), somebody("Vera", { summary: "The one I worked on.", sections: [section("About", "Many more words stand in this one.")] }), somebody("Vera")];
  const shown = (await card())!;
  expect(shown.rows.map(({ line, size }) => [line, size])).toContainEqual(["The one I worked on.", "12 words"]);
  expect(new Set(shown.rows.map(({ print }) => print)).size).toBe(3);
  for (const one of veras) expect(await there(one)).toBe(true);
  await remove(shown, [veras[1]!]);
  expect(await Promise.all(veras.map(there))).toEqual([false, true, false]);
  expect(shown).toMatchObject({ isOver: true, gone: ["Vera", "Vera"] });

  // The AI hears which refs are gone, and nothing else.
  ai.moves = ["Good."];
  await talk.send("Thanks");
  expect(ai.asked.at(-1)!.messages.at(-1)!.content).toMatch(/deleted: character-\d, character-\d[\],]/);
});

test("whatever a story or scene uses is named", async () => {
  const [vera, other] = [somebody("Vera"), somebody("Vera")];
  scene("The Quay", [vera]);
  story("The Harbour", [vera]);
  const shown = (await card())!;
  const rows = new Map(shown.rows.map((one) => [one.id, one]));
  expect([...rows.get(vera.id)!.uses].sort()).toEqual(["the scene “The Quay”", "the story “The Harbour”"]);
  expect(rows.get(other.id)!.uses).toEqual([]);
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
  expect(answerOf(talk).clearings[0]!.rows).toHaveLength(3);
});

test("after text by somebody else the card says so", async () => {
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
  expect(shown!.careful).toBe(true);
});

test("what changed since the card was made stays, and waits for another press", async () => {
  const vera = somebody("Vera");
  const shown = (await card())!;
  const later: Piece = { ...vera, summary: "I wrote this just now." };
  store.put("character", later);
  await remove(shown);
  expect(await there(vera)).toBe(true);
  expect(shown.isOver).toBe(false);
  expect(shown.changed.has(vera.id)).toBe(true);
  expect(shown.rows[0]!.line).toBe("I wrote this just now.");
  // A story that uses them by now is a change too.
  story("The Harbour", [vera]);
  await remove(shown);
  expect(await there(vera)).toBe(true);
  expect(shown.rows[0]!.uses).toEqual(["the story “The Harbour”"]);
  await remove(shown);
  expect(await there(vera)).toBe(false);
});

test("what was told of somebody deleted still goes to no other service without a question", async () => {
  const vera = somebody("Vera");
  story("The Harbour", [vera]);
  const shown = (await card())!;
  await remove(shown);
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
  await remove(answerOf(talk).clearings[0]!);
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
  await remove(next);
  expect(await store.data.list("character")).toHaveLength(3);
});

test("a draft of somebody who is deleted leaves the conversation, and brings nobody back into a scene", async () => {
  ai.moves = [{ draft: { kind: "scene", name: "The Quay", cast: ["Vera"] }, "draft#2": { kind: "character", name: "Vera", age: 40, line: "Mends nets." } }, "Here."];
  await talk.send("Make a new scene with a net mender");
  const [quay, vera] = answerOf(talk).drafts;
  await talk.drafts.keep(vera!, vera!.fields.find(({ what }) => what === "name")!.id);
  ai.moves = [{ clear_out: { refs: [vera!.ref] } }, "Look."];
  await talk.send("Delete Vera again");
  await remove(answerOf(talk).clearings[0]!);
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
});

/** The person writes this, and Keeper answers with this group. */
async function group(words: string, wanted: object, search = ""): Promise<Clearing | undefined> {
  if (search) {
    ai.moves = [{ search: { words: search } }, "Found."];
    await talk.send(`Find ${search}`);
  }
  ai.moves = [{ clear_out: { group: wanted } }, "Look at the card."];
  await talk.send(words);
  return answerOf(talk).clearings[0];
}
const namesOn = (card: Clearing | undefined) => card?.rows.map(({ name }) => name).sort();

test("a group is looked up here: more than twenty, and the AI hears no name of them", async () => {
  for (let n = 0; n < 30; n++) somebody(`Moth ${n}`, { for_story: true });
  somebody("Vera", { for_story: true });
  const shown = await group("Delete everybody called Moth", { kind: "character", words: "móth" });
  expect(shown!.rows).toHaveLength(30);
  expect(JSON.stringify([ai.asked, ai.results])).not.toMatch(/Moth \d/);
});

test("a group of a scene is who is in it, and one of nowhere is who is in none", async () => {
  const [vera, ivo] = [somebody("Vera", { for_story: true }), somebody("Ivo", { for_story: true })];
  somebody("Stray", { for_story: true });
  scene("The Quay", [vera, ivo]);
  expect(namesOn(await group("Delete who is in no story", { kind: "character", where: "nowhere" }))).toEqual(["Stray"]);
  const ref = await (async () => {
    ai.moves = [{ search: { words: "quay", kind: "scene" } }, "Found."];
    await talk.send("Find the quay");
    return refs().find((one) => one.startsWith("scene"))!;
  })();
  const shown = await group("Delete all people of the quay", { kind: "character", where: ref });
  expect(namesOn(shown)).toEqual(["Ivo", "Vera"]);
  expect(await group("Delete all of the other one", { where: "scene-99" })).toBeUndefined();
});

test("templates that a group sweeps up start apart, and hidden things are in none", async () => {
  somebody("Mine");
  somebody("Made", { for_story: true });
  somebody("Secret", { for_story: true, spoiler: true });
  const shown = await group("Delete all my characters", { kind: "character" });
  const going = (await shown!.toLookThrough())!;
  expect(going.map(({ name, apart }) => [name, !!apart]).sort()).toEqual([["Made", false], ["Mine", true]]);
});

test("a scene on the card names what goes with it", async () => {
  scene("The Quay", [somebody("Vera", { for_story: true }), somebody("Ivo")]);
  const shown = await group("Delete all scenes", { kind: "scene" });
  expect(namesOn(shown)).toEqual(["The Quay"]);
  expect(shown!.along).toEqual(["Vera"]);
});

test("the AI gets the same answer whatever a group holds", async () => {
  const answers: string[] = [];
  for (const words of ["nobody", "vera", "secret"]) {
    if (words === "vera") for (let n = 0; n < 3; n++) somebody("Vera", { for_story: true });
    if (words === "secret") somebody("Secret", { for_story: true, spoiler: true });
    const shown = await group(`Delete all called ${words}`, { kind: "character", words });
    expect(shown!.rows).toHaveLength(words === "vera" ? 3 : 0);
    answers.push(JSON.stringify(ai.results.at(-1)));
  }
  expect(new Set(answers).size).toBe(1);
});

test("a group that is not understood never becomes a larger one", async () => {
  somebody("Vera", { for_story: true });
  somebody("Ivo", { for_story: true });
  scene("The Quay", []);
  const odd = [
    {}, { kind: "", words: " ", where: "", except: [] }, { except: ["character-1"] }, { kind: "characters" }, { kind: ["character"] },
    { kind: "character", words: ["ivo"] }, { kind: "character", where: { ref: "scene-1" } }, { kind: "character", except: "character-1" },
  ];
  for (const wanted of odd) expect(await group("Delete Ivo", wanted, "ivo"), JSON.stringify(wanted)).toBeUndefined();
  expect(namesOn(await group("Delete everything", { kind: "any" }))).toEqual(["Ivo", "The Quay", "Vera"]);
  // Beside single refs, an empty group is one that a small model only filled in.
  for (const wanted of [{}, { kind: "any", words: "", where: "", except: [] }]) {
    ai.moves = [{ search: { words: "ivo" } }, "Found."];
    await talk.send("Find Ivo");
    const [ref] = refs();
    ai.moves = [{ clear_out: { refs: [ref], group: wanted } }, "Look."];
    await talk.send("Delete Ivo");
    expect(namesOn(answerOf(talk).clearings[0])).toEqual(["Ivo"]);
  }
});

test("“delete everything I built” opens one list with all of it, and no instruction says that it cannot", async () => {
  const vera = somebody("Vera", { for_story: true });
  const [quay, fog, ivo] = [scene("The Quay", [vera]), story("Fog", [vera]), somebody("Ivo")];
  const tides: Book = { ...emptyBook(), name: "Tides" };
  store.put("lorebook", tides);
  for (const kind of ["everything", "any"]) {
    ai.moves = [{ clear_out: { group: { kind } } }, "Look at the card."];
    await talk.send("I want you to delete everything I built");
    expect(hasTool()).toBe(true);
    const system = String(ai.asked.at(-1)!.messages[0]!.content);
    expect(system).toContain("clear_out");
    expect(system).not.toMatch(/cannot[^.]*\bdelete\b/i);
    const all = (await answerOf(talk).clearings[0]!.toLookThrough())!;
    expect(all.map(({ name }) => name).sort()).toEqual(["Fog", "Ivo", "Robin", "The Quay", "Tides", "Vera"]);
    // Also what is kept in Yours starts ticked, and stories and scenes lead the list.
    expect(all.some(({ apart }) => apart)).toBe(false);
    expect(all.slice(0, 2).map(({ id }) => id).sort()).toEqual([quay.id, fog.id].sort());
  }
  expect(await there(ivo)).toBe(true);
});

test("more than one list holds says how many are missing, stories first", async () => {
  for (let nth = 0; nth < 205; nth++) somebody(`Guest ${nth}`, { for_story: true });
  scene("The Quay", []);
  const shown = await group("Delete everything", { kind: "everything" });
  expect(shown!.rows).toHaveLength(200);
  expect(shown!.left).toBe(6);
  expect(shown!.rows[0]!.name).toBe("The Quay");
});

test("a short answer goes on with deleting only if the person asked for that just before", async () => {
  somebody("Vera");
  const after = async (...all: string[]) => {
    for (const words of all) {
      ai.moves = ["Shall I delete them?"];
      await talk.send(words);
    }
    return hasTool();
  };
  expect(await after("Can you delete stuff?", "Everything I built")).toBe(true);
  expect(await after("Delete some of them", "No, keep them")).toBe(false);
  expect(await after("Delete some of them", "Thanks")).toBe(false);
  expect(await after("Delete some of them", "I changed my mind about it")).toBe(false);
  // A yes to what only the AI brought up opens nothing.
  expect(await after("Who is Vera?", "Yes")).toBe(false);
  expect(await after("Delete some of them", "Who is Vera? ".repeat(40))).toBe(false);
  // Once there was a card, the next message begins anew.
  await group("Delete everything", { kind: "everything" });
  expect(await after("Yes")).toBe(false);
});

test("what is kept in Yours starts ticked only if the person said themselves that all of it goes", async () => {
  somebody("Vera");
  somebody("Ivo", { for_story: true });
  const isApart = async (words: string) => {
    const shown = await group(words, { kind: "everything" });
    return (await shown!.toLookThrough())!.find(({ name }) => name === "Vera")!.apart ?? false;
  };
  expect(await isApart("Delete Ivo")).toBe(true);
  expect(await isApart("Delete everything")).toBe(false);
  // It counts over both messages, and ends with the next wish.
  ai.moves = ["What exactly?"];
  await talk.send("Can you delete stuff?");
  expect(await isApart("Everything I built")).toBe(false);
  expect(await isApart("Delete Ivo")).toBe(true);
});

test("“everything except Vera” keeps her, also if she belongs to a story that goes", async () => {
  const tides: Book = { ...emptyBook(), name: "Tides", for_story: true };
  store.put("lorebook", tides);
  const { voice } = person("Vera");
  const vera = somebody("Vera", { for_story: true, voice: { ...voice!, books: [tides.id] } });
  story("Fog", [vera, somebody("Ivo", { for_story: true })]);
  ai.moves = [{ search: { words: "vera" } }, "Found."];
  await talk.send("Find Vera");
  const ref = refs().find((one) => one.startsWith("character"))!;
  ai.moves = [{ clear_out: { group: { kind: "story", except: [ref] } } }, "Look."];
  await talk.send("Delete all my stories and everybody except Vera");
  const [shown] = answerOf(talk).clearings;
  expect(shown!.stays).toEqual([vera.id]);
  expect(shown!.along).toEqual(["Ivo"]);
});

test("the app keeps who is named as an exception, also if the AI says nothing of them", async () => {
  const vera = somebody("Vera Lind", { for_story: true });
  story("Fog", [vera]);
  somebody("Ivo");
  for (const words of ["Delete everything except Vera", "Delete everything but Vera", "Get rid of everything, but keep Vera please"]) {
    const shown = await group(words, { kind: "everything" });
    expect(shown!.stays, words).toEqual([vera.id]);
    expect(namesOn(shown), words).toEqual(["Fog", "Ivo", "Robin"]);
    expect(shown!.along, words).toEqual([]);
  }
  expect((await group("Delete everything, Vera too", { kind: "everything" }))!.stays).toEqual([]);
});

test("two scenes with one name are told apart, and the one that stays is named", async () => {
  const vera = somebody("Vera");
  const tom = somebody("Tom");
  const older = scene("The Quay", [vera]);
  const newer = scene("The Quay", [vera, tom]);
  ai.moves = [{ search: { words: "quay" } }, "Found."];
  await talk.send("Delete my old quay");
  const found = JSON.stringify(ai.results);
  expect(found).toContain('with":["Vera"]');
  expect(found).toContain('with":["Vera","Tom"]');

  ai.moves = [{ clear_out: { refs: [refs()[0]] } }, "Look at the card."];
  await talk.send("Delete the old one");
  const card = answerOf(talk).clearings[0]!;
  expect(card.rows.map(({ whom, unsure }) => [whom, unsure])).toEqual([["with Vera", true], ["with Vera and Tom", true]]);
  expect(card.along).toEqual([]);
  expect((await card.toLookThrough())!.every(({ unsure }) => unsure)).toBe(true);
  const going = [{ id: older.id, name: older.name, what: "scene" as const }, { id: vera.id, name: "Vera", what: "character" as const }];
  const look = await planner(store.data, going);
  expect(look.tellApart(older.id, going)).toEqual({ whom: "with Vera", twins: "Another scene with this name stays, with Vera and Tom." });
  expect(look.tellApart(older.id, [...going, { id: newer.id, name: "", what: "scene" }]).twins).toBe("");
  expect(look.usersOf(vera.id, going)).toEqual(["the scene “The Quay” (with Vera and Tom)"]);
});

test("the AI hears who is in a scene only while something is to be deleted, and of nobody it may not know", async () => {
  const vera = somebody("Vera");
  const secret = somebody("Mole", { spoiler: true });
  scene("The Quay", [vera, secret]);
  scene("The Quay by day", [vera]);
  ai.moves = [{ search: { words: "quay" } }, "Found."];
  await talk.send("Find the quay");
  expect(JSON.stringify(ai.results)).not.toContain('"with"');
  ai.moves = [{ search: { words: "quay" } }, "Found."];
  await talk.send("Delete the quay");
  expect(JSON.stringify(ai.results)).toContain('"with":["Vera"]');
  expect(JSON.stringify([ai.results, ai.sent])).not.toContain("Mole");
});

test("the AI hears when a scene was made only while something is to be deleted, and the card says it", async () => {
  const vera = somebody("Vera");
  for (const made of [new Date(2026, 0, 2, 9, 5), new Date(2026, 5, 7, 18, 0)]) {
    const one = scene("The Quay", [vera]);
    const dated: Scene = { ...one, made: made.getTime() };
    store.put("scene", dated);
  }
  ai.moves = [{ search: { words: "quay" } }, "Found."];
  await talk.send("Find the quay");
  expect(JSON.stringify([ai.results, ai.sent])).not.toContain('"made"');
  ai.moves = [{ search: { words: "quay" } }, "Found."];
  await talk.send("Delete my old scene The Quay");
  expect(JSON.stringify(ai.results)).toContain('"made":"2026-01-02 09:05"');
  ai.moves = [{ clear_out: { refs: ["scene-1"] } }, "Look."];
  await talk.send("Delete the old one");
  const { rows } = answerOf(talk).clearings[0]!;
  expect(rows.map(({ whom }) => whom).sort()).toEqual(["with Vera, made on 2 January 2026 at 09:05", "with Vera, made on 7 June 2026 at 18:00"]);
});

test("nothing starts ticked that could be mistaken for another", async () => {
  const [vera, tom] = [somebody("Vera"), somebody("Tom")];
  scene("The Quay", [vera]);
  scene("The Quay", [vera, tom]);
  scene("The Mill", [tom]);
  /** What the AI names, and which of it starts with a tick. */
  const ticked = async (words: string, ...wanted: string[]) => {
    talk.startOver();
    ai.moves = [{ search: { words: "quay mill vera tom" } }, "Found."];
    await talk.send("What do I have?");
    const all = (JSON.parse(JSON.stringify(ai.results[0])) as { found: { ref: string; name: string }[] }).found;
    ai.moves = [{ clear_out: { refs: all.flatMap(({ ref, name }) => (wanted.includes(name) ? [ref] : [])) } }, "Look."];
    await talk.send(words);
    return answerOf(talk).clearings[0]!.rows.flatMap(({ name, unsure }) => (unsure ? [] : [name]));
  };
  expect(await ticked("Delete my old scene The Quay", "The Quay")).toEqual([]);
  expect(await ticked("I have two scenes called The Quay. Delete the old one", "The Quay")).toEqual([]);
  expect(await ticked("Delete Tom and the scene that belongs to him", "Tom", "The Quay", "The Mill")).toEqual(["Tom"]);
  expect(await ticked("Delete Vera", "Vera", "The Mill")).toEqual(["Vera"]);
  expect(await ticked("Delete both scenes called The Quay", "The Quay")).toEqual(["The Quay", "The Quay"]);
  expect(await ticked("Delete Tom and The Mill", "Tom", "The Mill")).toEqual(["The Mill", "Tom"]);

  // An AI that makes a group of it.
  for (const [words, many] of [["Delete my new scene", 0], ["Delete all my scenes", 3]] as const) {
    talk.startOver();
    ai.moves = [{ clear_out: { group: { kind: "scene" } } }, "Look."];
    await talk.send(words);
    const { rows } = answerOf(talk).clearings[0]!;
    expect(rows).toHaveLength(3);
    expect(rows.filter(({ unsure }) => !unsure), words).toHaveLength(many);
  }
});

test("somebody hidden is not named beside a scene, on the card and in the list", async () => {
  const vera = somebody("Vera");
  const strangler = somebody("The Strangler", { spoiler: true });
  const [one] = [scene("Fog", [vera, strangler]), scene("Fog", [vera])];
  ai.moves = [{ search: { words: "fog" } }, "Found."];
  await talk.send("Find Fog");
  expect(talk.whoIn(answerOf(talk).found.find(({ thing }) => thing.id === one.id)!.thing)).toBe("with Vera and somebody hidden");
  ai.moves = [{ clear_out: { refs: ["scene-1"] } }, "Look."];
  await talk.send("Delete my old scene Fog");
  const [shown] = answerOf(talk).clearings;
  expect(shown!.rows.map(({ whom }) => whom).sort()).toEqual(["with Vera", "with Vera and somebody hidden"]);
  expect(JSON.stringify(shown!.rows.map(({ line, size, uses }) => [line, size, uses]))).not.toContain("Strangler");
});
