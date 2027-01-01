// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Book } from "../../protocol/Book";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import type { ServiceRef } from "../../protocol/ServiceRef";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Draft } from "./drafts.svelte";
import { comesIn } from "./joining";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";

loadVault();

const HOME = { own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" };
const AWAY = { own: "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02" };
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  screen = { name: "start" };
  talk = new Talk({
    data: store.data,
    models: modelsOf([ai.choice(HOME.own), ai.choice(AWAY.own, "Far Away")]),
    has: () => true,
    screen: () => screen,
    onsignedout: () => {},
  });
});
afterEach(() => {
  talk.close();
  ai.stop();
});

function story(name: string, part: Partial<SavedRoleplay> = {}): SavedRoleplay {
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name, personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [HOME] as ServiceRef[], cast: [], ...part,
  }));
  store.put("chat", saved);
  return saved;
}
function scene(name: string): Scene {
  const one = openScene({ id: crypto.randomUUID(), name, narrator: besideCast() });
  store.put("scene", one);
  return one;
}
const saved = async <T>({ id }: { id: string }) => ((await store.get(id)) as { content: T }).content;
const cast = async (story: SavedRoleplay) => (await saved<SavedRoleplay>(story)).cast.map(({ piece, place }) => [piece, place]);
const odile = { kind: "character", name: "Odile", age: 50, line: "Sells bread." };
async function make(words = "Make me somebody who sells bread", ...first: object[]): Promise<Draft> {
  ai.moves = [...first, { draft: { ...odile, name: words.includes("walks") ? "Berta" : "Odile" } }, "Here."] as typeof ai.moves;
  const sent = talk.send(words);
  await vi.waitFor(() => {
    if (talk.question) talk.reply(true);
    expect(answerOf(talk).drafts).toHaveLength(1);
  }, 4000);
  await sent;
  return answerOf(talk).drafts[0]!;
}
const keep = (draft: Draft, what = "name") => talk.drafts.keep(draft, draft.fields.find((one) => one.what === what)!.id);

test("whoever is kept is in the open story at once, and one press takes them out again", async () => {
  const harbour = story("The Harbour");
  screen = { name: "write", story: harbour.id };
  const draft = await make();
  await keep(draft);
  expect(await cast(harbour)).toEqual([[draft.id, "stage"]]);
  expect(draft.joined).toMatchObject({ name: "The Harbour" });
  expect((await saved<Piece>(draft)).for_story).toBe(true);

  await talk.drafts.takeOut(draft);
  expect(await cast(harbour)).toEqual([]);
  expect(draft.joined).toBeUndefined();
  expect((await saved<Piece>(draft)).for_story).toBe(false);
  // The person decided, so another part brings nobody back.
  await keep(draft, "line");
  expect(await cast(harbour)).toEqual([]);
  await talk.drafts.putInto(draft, draft.goes!);
  expect(await cast(harbour)).toHaveLength(1);
});

test("in a story that goes on they are nearby, or on stage if the person says so", async () => {
  const harbour = story("The Harbour", { newest: crypto.randomUUID() });
  screen = { name: "play", story: harbour.id };
  const first = await make();
  await keep(first);
  expect(await cast(harbour)).toEqual([[first.id, "nearby"]]);
  talk.startOver();
  const second = await make("Make me a baker who walks in");
  await keep(second);
  expect(await cast(harbour)).toEqual([[first.id, "nearby"], [second.id, "stage"]]);
  expect(comesIn("Make me a baker")).toBe(false);
});

test("they are in the open scene, and may be kept for other stories too", async () => {
  const quay = scene("The Quay");
  screen = { name: "change", thing: quay.id };
  const draft = await make();
  await keep(draft);
  expect((await saved<Scene>(quay)).cast.map(({ piece }) => piece)).toEqual([draft.id]);
  expect((await saved<Piece>(draft)).for_story).toBe(true);
  await talk.drafts.keepInYours(draft);
  await keep(draft, "line");
  expect((await saved<Piece>(draft)).for_story).toBe(false);
  expect((await saved<Scene>(quay)).cast).toHaveLength(1);
});

test("whoever is drafted with a scene goes there, and not into the open story", async () => {
  const harbour = story("The Harbour");
  screen = { name: "write", story: harbour.id };
  ai.moves = [{ draft: { kind: "scene", name: "The Quay", cast: ["Odile"] }, "draft#2": odile }, "Here."];
  await talk.send("Make me a new scene with a baker");
  const [quay, draft] = answerOf(talk).drafts;
  await keep(draft!);
  expect((await saved<Piece>(draft!)).for_story ?? false).toBe(false);
  await keep(quay!);
  expect((await saved<Scene>(quay!)).cast.map(({ piece }) => piece)).toEqual([draft!.id]);
  expect(await cast(harbour)).toEqual([]);
  expect(draft!.joined).toMatchObject({ name: "The Quay", what: "scene" });
  expect((await saved<Piece>(draft!)).for_story).toBe(true);
});

test("a story whose AI may not read what Keeper knew gets nobody without a press", async () => {
  const harbour = story("The Harbour", { readers: [HOME, AWAY] });
  const secret = person("Ines", { summary: "Hides letters." });
  store.put("character", secret);
  story("The Attic", { cast: [{ piece: secret.id, place: "stage" }] as SavedRoleplay["cast"] });
  screen = { name: "write", story: harbour.id };
  const draft = await make("Make me somebody like Ines", { search: { words: "Ines" } });
  expect(draft.told.has(secret.id)).toBe(true);
  await keep(draft);
  expect(await cast(harbour)).toEqual([]);
  expect(draft.apartFrom).toEqual({ isShared: false, knew: ["Ines"] });
  expect((await saved<Piece>(draft)).for_story ?? false).toBe(false);
  await talk.drafts.putInto(draft, draft.goes!);
  expect(await cast(harbour)).toHaveLength(1);
  expect(draft.apartFrom).toBeUndefined();

  // New lore stays out of its lorebooks for the same reason.
  ai.moves = [{ draft: { kind: "rule", name: "No lamps", sections: [{ title: "Rule", text: "None at night." }] } }, "Here."];
  await talk.send("And a rule for the quay");
  const rule = answerOf(talk).drafts[0]!;
  await keep(rule);
  expect((await saved<SavedRoleplay>(harbour)).books).toEqual([]);
  const { parent } = (await store.get(rule.id))!;
  expect((await saved<Book>({ id: parent! })).for_story ?? false).toBe(false);
});

test("where others play, nobody joins by themselves", async () => {
  const harbour = story("The Harbour");
  screen = { name: "write", story: harbour.id };
  const draft = await make();
  vi.spyOn(talk["things" as keyof Talk] as unknown as { isShared(): boolean }, "isShared").mockReturnValue(true);
  await keep(draft);
  expect(await cast(harbour)).toEqual([]);
  expect(draft.apartFrom).toEqual({ isShared: true, knew: [] });
});

test("the lorebook of new lore in a story is made for that story", async () => {
  const harbour = story("The Harbour");
  screen = { name: "write", story: harbour.id };
  ai.moves = [{ draft: { kind: "rule", name: "No lamps", sections: [{ title: "Rule", text: "None at night." }] } }, "Here."];
  await talk.send("Make a rule for the quay");
  await keep(answerOf(talk).drafts[0]!);
  const [book] = (await saved<SavedRoleplay>(harbour)).books;
  expect((await saved<Book>({ id: book! })).for_story).toBe(true);
});

test("whoever has joined is changed further by the same card", async () => {
  // No service was ever allowed to read this story.
  const harbour = story("The Harbour", { readers: [] });
  screen = { name: "write", story: harbour.id };
  const draft = await make();
  const kept = keep(draft);
  ai.moves = [{ draft: { ref: draft.ref, sections: [{ title: "Appearance", text: "A scar." }] } }, "A scar."];
  await talk.send("Give her a scar");
  await kept;
  expect(draft.fields.map(({ title, text }) => [title, text])).toContainEqual(["Appearance", "A scar."]);
  expect(talk.question).toBeNull();

  // What the person made of them is asked about, and another service may not even hear the draft.
  ai.moves = [{ read: { ref: draft.ref } }, "Here."];
  const reading = talk.send("Read her again");
  await vi.waitFor(() => expect(talk.question).not.toBeNull());
  talk.reply(false);
  await reading;
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const { length } = ai.asked;
  const away = talk.send("Go on");
  await vi.waitFor(() => expect(talk.question?.things.map(({ name }) => name)).toEqual(["Odile"]));
  expect(ai.asked).toHaveLength(length);
  talk.reply(false);
  await away;
});

/** A story that no service was allowed to read, with somebody whom the first service drafted. */
async function joined(change?: (draft: Draft) => unknown): Promise<Draft> {
  const harbour = story("The Harbour", { readers: [] });
  screen = { name: "write", story: harbour.id };
  const draft = await make();
  await change?.(draft);
  await keep(draft);
  await vi.waitFor(() => expect(draft.joined?.id).toBe(harbour.id));
  return draft;
}
/** Sends this, says yes to whatever is asked, and returns whom that was about. */
async function asked(words: string, ...moves: typeof ai.moves): Promise<string[]> {
  ai.moves = moves;
  const names: string[] = [];
  const timer = setInterval(() => {
    if (!talk.question) return;
    names.push(...talk.question.things.map(({ name }) => name));
    talk.reply(true);
  }, 2);
  await talk.send(words);
  clearInterval(timer);
  return names;
}

test("the service that wrote all of a draft goes on, and is asked about once another wrote on it too", async () => {
  const draft = await joined();
  expect(await asked("Go on", "Yes.")).toEqual([]);
  const home = talk.choice!.ref;
  talk.use({ service: AWAY, model: home.model });
  expect(await asked("Give her a scar", { draft: { ref: draft.ref, sections: [{ title: "Appearance", text: "A scar." }] } }, "Here.")).toContain("Odile");
  talk.use(home);
  expect(await asked("Go on", "Yes.")).toContain("Odile");
});

test("what was read of them since is asked about as anything else is", async () => {
  for (const reads of [false, true]) {
    talk.startOver();
    const draft = await joined();
    const harbour = { id: draft.joined!.id };
    const readers = async (now: ServiceRef[]) => {
      const held = await saved<SavedRoleplay>(harbour);
      held.readers = now;
      store.put("chat", held);
    };
    await readers([HOME]);
    if (reads) expect(await asked("Read her again", { read: { ref: draft.ref } }, "Here.")).toEqual([]);
    await readers([]);
    expect(await asked("Go on", "Yes.")).toEqual(reads ? ["Odile"] : []);
  }
});

test("a name that the person changed on the card is not told", async () => {
  const draft = await joined((one) => talk.drafts.change(one, one.fields.find(({ what }) => what === "name")!.id, "Wilhelmina"));
  expect((await saved<Piece>(draft)).name).toBe("Wilhelmina");
  const { length } = ai.asked;
  expect(await asked("Go on", "Yes.")).toEqual([]);
  expect(JSON.stringify(ai.asked.slice(length))).toContain("Odile");
  expect(JSON.stringify(ai.asked.slice(length))).not.toContain("Wilhelmina");
});

test("what a draft was written from is asked about by itself", async () => {
  const osric = person("Osric", { sections: [] });
  store.put("character", osric);
  const mill = story("The Mill", { cast: [{ piece: osric.id, place: "stage" }] as SavedRoleplay["cast"] });
  screen = { name: "write", story: mill.id };
  expect(await asked("Read Osric", { search: { words: "osric" } }, { read: { ref: "character-1" } }, "He.")).toEqual([]);
  const draft = await make("Make me his sister who sells bread");
  await keep(draft);
  const held = await saved<SavedRoleplay>(mill);
  held.readers = [];
  store.put("chat", held);
  // Nothing of her, whom this service drafted, but of him, of whom it had read there.
  expect(await asked("Go on", "Yes.")).toEqual(["Osric", "Robin"]);
});

const rule = { kind: "rule", name: "No lamps", sections: [{ title: "Rule", text: "None at night." }] };
function lorebook(name: string): string {
  const id = crypto.randomUUID();
  store.put("lorebook", { id, name, summary: "", picture: null, tags: [], creator: "", look_back: null, kept: {} } as { id: string });
  return id;
}
async function readBy(one: SavedRoleplay, ...readers: ServiceRef[]): Promise<void> {
  const now: SavedRoleplay = { ...(await saved<SavedRoleplay>(one)), readers };
  store.put("chat", now);
}
/** Somebody whom only the first service may read. */
function ines(): void {
  const secret = person("Ines", { summary: "Hides letters." });
  store.put("character", secret);
  story("The Attic", { cast: [{ piece: secret.id, place: "stage" }] as SavedRoleplay["cast"] });
}

test("an AI that names the lorebook of a story does not bring lore in there either", async () => {
  ines();
  const quay = lorebook("Quay rules");
  const harbour = story("The Harbour", { readers: [HOME, AWAY], books: [quay] });
  for (const open of [{ name: "write", story: harbour.id }, { name: "start" }] as Screen[]) {
    talk.startOver();
    screen = open;
    await asked("Look at Ines and Quay", { search: { words: "Ines" } }, { search: { words: "Quay", kind: "lorebook" } }, "Here.");
    const book = /lorebook-\d+/.exec(JSON.stringify(ai.asked.at(-1)))![0];
    await asked("Make a rule for that", { draft: { ...rule, book } }, "Here.");
    const draft = answerOf(talk).drafts[0]!;
    await asked("Stricter", { draft: { ref: draft.ref, line: "Not one.", book } }, "Here.");
    expect(draft.book).toBeNull();
    expect(draft.apartFrom?.knew).toEqual(["Ines"]);
    await keep(draft);
    expect((await store.get(draft.id))!.parent).not.toBe(quay);
    expect((await saved<SavedRoleplay>(harbour)).books).toEqual([quay]);
  }
});

test("lore looks again who reads the story when it is kept, unless the person picked its lorebook", async () => {
  ines();
  const quay = lorebook("Quay rules");
  const harbour = story("The Harbour", { books: [quay] });
  screen = { name: "write", story: harbour.id };
  for (const picks of [false, true]) {
    talk.startOver();
    await readBy(harbour, HOME);
    await asked("Look at Ines", { search: { words: "Ines" } }, "Here.");
    await asked("Make a rule for that", { draft: rule }, "Here.");
    const draft = answerOf(talk).drafts[0]!;
    expect(draft.book).toBe(quay);
    if (picks) draft.pickBook(quay);
    await readBy(harbour, HOME, AWAY);
    await keep(draft);
    expect((await store.get(draft.id))!.parent === quay).toBe(picks);
  }
});

test("lore for the open story leaves a lorebook that a story with other readers uses", async () => {
  const both = lorebook("Quay rules");
  const harbour = story("The Harbour", { books: [both] });
  story("The Mill", { readers: [AWAY], books: [both] });
  screen = { name: "write", story: harbour.id };
  await asked("Look at this story", { read: { ref: "story-1" } }, "Here.");
  await asked("Make a rule for it", { draft: rule }, "Here.");
  const draft = answerOf(talk).drafts[0]!;
  await keep(draft);
  const { books } = await saved<SavedRoleplay>(harbour);
  expect(books).toHaveLength(2);
  expect((await store.get(draft.id))!.parent).toBe(books[1]);
});

test("what the person changed by hand is not told by what does not fit there", async () => {
  const draft = await joined();
  const locked = { ...section("The letter from Ada", "**Shy**: Blushes."), locked: true };
  store.put("character", { ...(await saved<Piece>(draft)), age: 15, sections: [locked, { ...section("Personality", "Wilhelmina's own."), locked: true }] } as Piece);
  const { length } = ai.asked;
  const change = { ref: draft.ref, age: 40, traits: [{ name: "Shy", off: true }], sections: [{ title: "Personality", text: "Loud." }, { title: "Appearance", text: "Tall." }] };
  ai.moves = [{ draft: change }, "Here."];
  await talk.send("Change her");
  expect(talk.question).toBeNull();
  expect(JSON.stringify(ai.results)).toContain("Not all of it fits");
  expect(JSON.stringify(ai.asked.slice(length))).not.toMatch(/letter from Ada|which is locked|so it stays as it is|This is a child/);
  expect(draft.fields.map(({ title }) => title)).toContain("Appearance");
});

test("a part for somebody who is in a story already says what an AI there may not read", async () => {
  ines();
  const harbour = story("The Harbour", { readers: [HOME, AWAY] });
  screen = { name: "write", story: harbour.id };
  await asked("Make me somebody who sells bread", { draft: odile }, "Here.");
  const draft = answerOf(talk).drafts[0]!;
  await keep(draft);
  await vi.waitFor(() => expect(draft.joined?.id).toBe(harbour.id));
  await asked("Give her a scar", { draft: { ref: draft.ref, sections: [{ title: "Appearance", text: "A scar." }] } }, "Here.");
  expect(draft.readBy).toBeUndefined();
  await asked("Look at Ines", { search: { words: "Ines" } }, "Here.");
  await asked("Odile knows about it", { draft: { ref: draft.ref, sections: [{ title: "Secrets", text: "Knows of the letters." }] } }, "Here.");
  expect(draft.readBy).toEqual({ story: "The Harbour", knew: ["Ines"] });
  expect(ai.sent).not.toContain("may not read that");
});

test("a page that shows who is in a story hears of each change that is saved", () => {
  const { changes } = talk;
  store.put("message", { id: crypto.randomUUID() });
  expect(talk.changes).toBe(changes);
  scene("The Quay");
  expect(talk.changes).toBe(changes + 1);
});

test.each([true, false])("nothing tells what stands beside the texts of somebody it may not read now, there or not: %s", async (isThere) => {
  const draft = await joined();
  const now = await saved<Piece>(draft);
  const outfits = isThere ? [{ id: crypto.randomUUID(), name: "Uniform", pieces: [{ name: "Coat", state: "worn" }] }] : [];
  store.put("character", { ...now, importance: isThere ? "critical" : "standard", voice: { ...now.voice!, ledger: { lines: [], outfits } } } as Piece);
  const { length } = ai.asked;
  ai.moves = [{ more_of_them: { ref: draft.ref, outfits: [{ name: "Uniform", remove: true }], importance: "critical" } }, "Here."];
  await talk.send("Change her");
  expect(JSON.stringify(ai.results)).toContain("Not all of it fits");
  ai.moves = ["Yes."];
  await talk.send("And now?");
  // The list of drafts goes along with each message.
  const system = ai.asked.slice(length).map(({ messages }) => JSON.stringify(messages.filter(({ role }) => role !== "assistant" && role !== "tool")));
  expect(system.join()).not.toMatch(/Outfit: Uniform|How important/);
});
