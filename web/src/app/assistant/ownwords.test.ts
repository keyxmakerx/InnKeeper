// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import stored from "../data/stored/0.1.0-beta.7-keeper-levels.json";
import { loadVault } from "../data/testing";
import { readLevels, saveLevel } from "../levels/levels.svelte";
import type { Screen } from "../shell/address";
import { TOPICS } from "./help";
import { type KeptTalk, watchKept } from "./kept";
import { asksFor } from "./ownwords";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, Store } from "./testing";

loadVault();

const HOME = { own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" };
const AWAY = { own: "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02" };
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
let models: ReturnType<typeof modelsOf>;
const begin = () => new Talk({ data: store.data, models, has: () => true, screen: () => screen, onsignedout: () => {} });
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  screen = { name: "start" };
  models = modelsOf([ai.choice(HOME.own), ai.choice(AWAY.own, "Far Away")]);
  await saveLevel(store.data, "sfw", "WALKS by the sea.");
  await saveLevel(store.data, "nsfw", "SLOW evenings.");
  talk = begin();
});
afterEach(() => {
  vi.restoreAllMocks();
  talk.close();
  ai.stop();
});

const asks = () => vi.waitFor(() => expect(talk.question).not.toBeNull());
/** Says yes or no to each question, and gives how many there were. */
async function says(words: string, yes = true): Promise<number> {
  let count = 0;
  const sending = talk.send(words);
  const timer = setInterval(() => {
    if (!talk.question) return;
    count++;
    talk.reply(yes);
  }, 2);
  await sending;
  clearInterval(timer);
  return count;
}
const offered = () => ((ai.asked.at(-1)!.tools ?? []) as { function: { name: string } }[]).some((one) => one.function.name === "own_words");
const levels = () => readLevels(store.data);
const drafted = () => answerOf(talk).drafts[0]!;
function scene(part: Partial<ReturnType<typeof openScene>> = {}) {
  const one = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() }), ...part };
  store.put("scene", one);
  screen = { name: "change", thing: one.id } as Screen;
  return one;
}
function story(note: { text: string; below: number } | null = null) {
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "The Harbour", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [HOME], cast: [], note,
  }));
  store.put("chat", saved);
  screen = { name: "write", story: saved.id };
  return saved;
}

test("only the person's own words about such a text ask for it", () => {
  const asked = (words: string, isNew = false) => {
    const { levels, note, any } = asksFor(words, isNew);
    return [levels.join("+"), note, any];
  };
  expect(asked("In all my NSFW stories I want slow evenings")).toEqual(["nsfw", false, true]);
  expect(asked("What did I write for SFW?")).toEqual(["sfw", false, true]);
  expect(asked("Change the text for Edge and NSFW")).toEqual(["nsfw+edge", false, true]);
  expect(asked("What stands in the box for the levels?")).toEqual(["", false, true]);
  expect(asked("Add an author's note to this scene")).toEqual(["", true, true]);
  expect(asked("Write a note for the harbour scene: nobody hurries")).toEqual(["", true, true]);
  for (const words of ["What is NSFW?", "Is this scene SFW?", "Vera lives on the edge of the woods, write that in the text", "Who is Vera?"]) {
    expect(asked(words), words).toEqual(["", false, false]);
  }
  expect(asked("Make a new NSFW scene with a box in every room", true)).toEqual(["", false, false]);
});

test("no AI is offered or told such a text before the person asks for it", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, "Hm."];
  expect(await says("Tell me about an NSFW story")).toBe(0);
  expect(offered()).toBe(false);
  expect(JSON.stringify(ai.results)).toContain("did not ask");
  expect(ai.sent).not.toMatch(/SLOW|WALKS/);
});

test("only the level that is meant is told, after a question, and a draft of it changes that one alone", async () => {
  ai.moves = [{ own_words: { of: "sfw" }, "own_words#2": { of: "nsfw" } }, "This stands there."];
  const sending = talk.send("Please make what I wrote for NSFW a bit warmer");
  await asks();
  expect(talk.question).toMatchObject({ newReader: true, onlyNames: false });
  expect(ai.sent).not.toContain("SLOW");
  talk.reply(true);
  await sending;
  expect(ai.results[0]).toHaveProperty("problem");
  expect(ai.results[1]).toMatchObject({ text: "SLOW evenings." });
  expect(ai.sent).not.toContain("WALKS");

  ai.moves = [{ own_words: { of: "nsfw", text: "SLOW evenings, and a warm room." } }, "Here it is."];
  // A short answer goes on with it, and nothing asks twice.
  expect(await says("Yes, warmer")).toBe(0);
  const draft = drafted();
  expect(draft.fields).toMatchObject([{ what: "level", before: "SLOW evenings.", text: "SLOW evenings, and a warm room." }]);
  expect(await levels()).toMatchObject({ nsfw: "SLOW evenings." });
  // Typed on its page in the meantime.
  await saveLevel(store.data, "sfw", "Long WALKS.");
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  expect(await levels()).toEqual({ sfw: "Long WALKS.", nsfw: "SLOW evenings, and a warm room.", edge: "" });
  await talk.drafts.undo(draft, draft.fields[0]!.id);
  expect(await levels()).toMatchObject({ nsfw: "SLOW evenings." });

  // What changed since is shown, and nothing is written over.
  await saveLevel(store.data, "nsfw", "Something else.");
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toContain("changed since");
  expect(await levels()).toMatchObject({ nsfw: "Something else." });
});

test("after a no nothing is told, and nothing of it is hinted at", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, "Well."];
  expect(await says("What did I write for NSFW?", false)).toBe(1);
  expect(ai.results[0]!.problem).toContain("may not read");
  expect(ai.sent).not.toContain("SLOW");
});

test("if no level was named, the AI has to ask, and a press on a level answers it", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, { offer: { answers: ["SFW", "NSFW", "Whatever stands there"] } }, "Which one?"];
  expect(await says("Show me the text for my levels")).toBe(0);
  expect(ai.sent).toContain("Ask which");
  ai.moves = [{ own_words: { of: "nsfw" } }, "Hm."];
  await talk.press("Whatever stands there");
  expect(ai.sent).not.toContain("SLOW");
  ai.moves = [{ own_words: { of: "nsfw" } }, "This."];
  const pressing = talk.press("NSFW");
  await asks();
  talk.reply(true);
  await pressing;
  expect(ai.sent).toContain("SLOW");
  expect(ai.sent).not.toContain("WALKS");
});

test("a text is never written over unseen, and never cut", async () => {
  ai.moves = [{ own_words: { of: "nsfw", text: "All new." } }, { own_words: { of: "nsfw", text: "x".repeat(2_001) } }, "Oh."];
  await says("From now on I want rain in all my NSFW stories");
  expect(JSON.stringify(ai.asked)).toContain("This stands there now");
  expect(ai.results[0]!.problem).toContain("2001 letters");
  expect(answerOf(talk).drafts).toHaveLength(0);
});

test("another service is asked about before it gets the conversation, also after the page was closed", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, { own_words: { of: "nsfw", text: "WARM rooms." } }, "Here."];
  await says("Change the text for NSFW: warm rooms");
  await talk.keep();
  talk.close();
  talk = begin();
  await talk.loaded;
  expect(talk.said.length).toBeGreaterThan(0);
  const [again] = talk.drafts.all;
  expect(again!.fields).toMatchObject([{ what: "level", text: "WARM rooms." }]);
  models.setKeeper({ service: AWAY, model: "small" });
  const before = ai.asked.length;
  expect(await says("Thank you, that was all for the moment, I think", false)).toBe(1);
  expect(ai.asked).toHaveLength(before);
  await talk.drafts.keepAll(again!);
  expect(await levels()).toMatchObject({ nsfw: "WARM rooms." });
});

test("a conversation about an empty text goes on after the page was closed", async () => {
  // Nobody has written any, so there is no record yet.
  talk.close();
  await store.remove(await store.idFor("levels"));
  talk = begin();
  ai.moves = [{ own_words: { of: "edge", text: "Old houses." } }, "Here."];
  await says("I want old houses in all my Edge stories");
  expect(drafted().fields).toMatchObject([{ before: "", text: "Old houses." }]);
  await talk.keep();
  talk.close();
  talk = begin();
  await talk.loaded;
  expect(talk.drafts.all).toHaveLength(1);
});

test("one that beta 6 kept opens as it was", async () => {
  // Never edit that file, as `data/stored.test.ts` says.
  const [{ id, content }] = structuredClone(stored) as unknown as [{ id: string; content: KeptTalk }];
  const [level, scene, tomas] = content.drafts;
  await saveLevel(store.data, "sfw", "Slow and cosy, with dry humour.");
  const { idFor } = store;
  store.idFor = async (what) => (what === "level sfw" ? level!.id : idFor(what));
  talk.close();
  store.put("settings", { ...content, id } as { id: string });
  talk = begin();
  await talk.loaded;
  expect(talk.drafts.all.map((one) => JSON.parse(JSON.stringify(one.toKeep())) as unknown)).toEqual(content.drafts);
  for (const { ref } of content.drafts) await talk.drafts.keepAll(talk.drafts.byRef(ref)!);
  expect((await levels()).sfw).toBe("Slow and cosy, with dry humour and long walks.");
  expect((await store.get(scene!.id)) as unknown).toMatchObject({ content: { note: { text: "It is always night." } } });
  expect((await store.get(tomas!.id)) as unknown).toMatchObject({ content: { nicknames: ["Sparky", "Little Fox"] } });
});

const kept = async () => (await store.list("settings")).filter((one) => (one as unknown as { content: { about: string } }).content.about === "keeper");

test("such a draft is neither read nor changed with the tools for everything else", async () => {
  ai.moves = [{ own_words: { of: "nsfw", text: "SLOW evenings, and a warm room." } }, { own_words: { of: "nsfw", text: "SLOW evenings, and a warm room." } }, "Here."];
  await says("Make my text for NSFW warmer");
  const draft = drafted();
  const before = JSON.stringify(draft.toKeep());
  ai.moves = [{ read: { ref: draft.ref } }, { draft: { ref: draft.ref, name: "Warm", line: "Cosy." } }, "Hm."];
  await says("And now?");
  const told = ai.asked.at(-1)!.messages.flatMap(({ role, content }) => (role === "tool" ? [content] : [])).slice(-2);
  for (const one of told) expect(one).toContain("only with own_words");
  expect(JSON.stringify(draft.toKeep())).toBe(before);
});

test("whoever empties a text deletes it, so a conversation that holds it goes too", async () => {
  for (const isOpen of [true, false]) {
    await saveLevel(store.data, "nsfw", "SLOW evenings.");
    talk.startOver();
    ai.moves = [{ own_words: { of: "nsfw" } }, "This."];
    await says("What did I write for NSFW?");
    await talk.keep();
    expect(await kept()).toHaveLength(1);
    // Another text says nothing about this one.
    await saveLevel(store.data, "sfw", "");
    await talk.keep();
    expect(await kept()).toHaveLength(1);
    if (!isOpen) talk.close();
    const stop = watchKept(store.data, () => isOpen);
    await saveLevel(store.data, "nsfw", "");
    await vi.waitFor(async () => expect(await kept()).toEqual([]));
    stop();
    if (isOpen) {
      ai.moves = ["Yes."];
      await talk.send("Are you there?");
      await talk.keep();
      expect(await kept()).toEqual([]);
    }
    if (!isOpen) talk = begin();
    await talk.loaded;
    expect(talk.said.length > 0).toBe(isOpen);
  }
});

test("a text that Keeper wrote and the person emptied later is gone from it too, also on the next visit", async () => {
  ai.moves = [{ own_words: { of: "edge", text: "Old houses." } }, "Here."];
  await says("I want old houses in all my Edge stories");
  await talk.drafts.keepAll(drafted());
  await talk.keep();
  expect(await kept()).toHaveLength(1);
  talk.close();
  await saveLevel(store.data, "edge", "");
  talk = begin();
  await talk.loaded;
  expect(talk.said).toEqual([]);
  expect(await kept()).toEqual([]);
});

test("while the texts are still on their way to a new device, nothing is thrown away", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, "This."];
  await says("What did I write for NSFW?");
  await talk.keep();
  const id = await store.idFor("levels");
  const record = (await store.get(id)) as unknown as { content: { id: string } };
  talk.close();
  // As if only the conversation had come by now.
  await store.remove(id);
  const stop = watchKept(store.data, () => false);
  store.put("settings", (await kept())[0] ? ((await kept())[0] as unknown as { content: { id: string } }).content : { id: "" });
  await new Promise((done) => setTimeout(done, 20));
  expect(await kept()).toHaveLength(1);
  store.put("settings", record.content);
  stop();
  talk = begin();
  await talk.loaded;
  expect(talk.said.length).toBeGreaterThan(0);
});

test("whoever is drafted after such a text was told is marked as private", async () => {
  ai.moves = [{ own_words: { of: "nsfw" } }, "This."];
  await says("What did I write for NSFW?");
  ai.moves = [{ draft: { kind: "place", name: "The Mill", sections: [{ title: "Description", text: "A mill." }] } }, "There."];
  await says("Make me a new place, an old mill by the river");
  const mill = drafted();
  expect(mill.marked).toBe(true);
  await talk.drafts.keepAll(mill);
  const [book] = await store.list("lorebook");
  expect((await store.list("lore", book!.id))[0]).toMatchObject({ content: { drafted_from_private: true } });
});

test("a story gets its note from a draft, and what else is set stays", async () => {
  const saved = story({ text: "It rains.", below: 7 });
  ai.moves = [{ own_words: { of: "note" } }, { own_words: { of: "note", text: "It snows." } }, "Here."];
  expect(await says("Change the author's note: it snows")).toBe(0);
  const draft = drafted();
  expect(draft.fields).toMatchObject([{ what: "note", before: "It rains.", text: "It snows." }]);
  await talk.drafts.keepAll(draft);
  const now = async () => ((await store.get(saved.id)) as unknown as { content: { note: unknown } }).content.note;
  expect(await now()).toEqual({ text: "It snows.", below: 7 });
  await talk.drafts.undo(draft, draft.fields[0]!.id);
  expect(await now()).toEqual({ text: "It rains.", below: 7 });
});

test("a story that this service may not read keeps its note to itself", async () => {
  const saved = story({ text: "It RAINS.", below: 4 });
  store.put("chat", { ...saved, readers: [] } as { id: string });
  ai.moves = [{ own_words: { of: "note" } }, "Hm."];
  expect(await says("What is the author's note here?", false)).toBe(1);
  expect(ai.sent).not.toContain("RAINS");
});

test("a scene gets one, whether it is there or only drafted", async () => {
  const quay = scene();
  ai.moves = [{ own_words: { of: "note", text: "Nobody hurries." } }, "Here."];
  await says("Write a note for this scene: nobody hurries");
  await talk.drafts.keepAll(drafted());
  expect((await store.get(quay.id)) as unknown).toMatchObject({ content: { note: { text: "Nobody hurries.", below: 4 } } });
  // Taken back, none is left.
  await talk.drafts.undo(drafted(), drafted().fields[0]!.id);
  expect(((await store.get(quay.id)) as unknown as { content: { note: unknown } }).content.note).toBeNull();

  ai.moves = [{ draft: { kind: "scene", name: "The Mill", sections: [{ title: "Situation", text: "A mill." }] } }, { own_words: { of: "note", ref: "draft-2", text: "It is always night." } }, "Here."];
  await says("Make me a new scene in a mill, with an author's note that it is always night");
  const mill = talk.drafts.byRef("draft-2")!;
  await talk.drafts.keepAll(mill);
  expect((await store.get(mill.id)) as unknown).toMatchObject({ content: { name: "The Mill", note: { text: "It is always night." } } });
});

test("the help says where such texts stand", () => {
  expect(TOPICS.levels).toContain("Every AI that writes");
});
