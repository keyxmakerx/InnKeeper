// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import type { Conflict } from "../data";
import stored from "../data/stored/0.1.0-beta.6-keeper.json";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Field } from "./apply";
import type { Draft } from "./drafts.svelte";
import { type KeptTalk, settleKept, watchKept } from "./kept";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { Things } from "./things";
import { answerOf, modelsOf, person, section, Store, WHOLE } from "./testing";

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
  talk = begin();
});
afterEach(() => {
  vi.restoreAllMocks();
  talk.close();
  ai.stop();
});

/** The page is closed and opened again. */
async function refresh(): Promise<void> {
  await talk.keep();
  talk.close();
  talk = begin();
  await talk.loaded;
}
const records = async () => (await store.list("settings")) as { id: string; content: KeptTalk }[];
const somebody = (name: string, part: Partial<Piece> = {}) => {
  const one = person(name, { summary: `Line of ${name}.`, sections: [section("About", `ALL OF ${name}`)], ...part });
  store.put("character", one);
  return one;
};
function story(name: string, cast: Piece[], readers = [HOME]): SavedRoleplay {
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name, personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers, cast: cast.map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", saved);
  return saved;
}
async function readsStory(name = "The Harbour", readers = [HOME]) {
  const saved = story(name, [somebody("Vera")], readers);
  screen = { name: "write", story: saved.id };
  ai.moves = [{ read: { ref: "story-1" } }, "Snow."];
  const sending = talk.send("What happens here?");
  const timer = setInterval(() => talk.question && talk.reply(true), 2);
  await sending;
  clearInterval(timer);
  return saved;
}
const odile = { kind: "character", name: "Odile", age: 50, line: "Sells bread.", ...WHOLE, sections: [{ title: "Hands", text: "Flour on her sleeves." }, ...WHOLE.sections] };
async function make(): Promise<Draft> {
  ai.moves = [{ draft: odile }, "Here she is."];
  await talk.send("Make me somebody who sells bread");
  return answerOf(talk).drafts[0]!;
}
const fieldOf = (draft: Draft, what: string) => draft.fields.find((one) => one.what === what)!;

test("what was said and drafted is there after a refresh, and opening it sends nothing", async () => {
  const draft = await make();
  await talk.drafts.keep(draft, fieldOf(draft, "name").id);
  talk.drafts.throwAway(draft, fieldOf(draft, "age").id);
  const { length } = ai.asked;
  await refresh();
  expect(talk.said.map(({ text }) => text)).toEqual(["Make me somebody who sells bread", ""]);
  const [again] = answerOf(talk).drafts;
  expect(again!.title).toBe("Odile");
  expect(again!.fields.map(({ what, text }) => [what, text])).toEqual([["line", "Sells bread."], ["section", "Flour on her sleeves."], ...WHOLE.sections.map(({ text }) => ["section", text]), ["examples", WHOLE.examples]]);
  expect(ai.asked).toHaveLength(length);

  // It goes on where it was: the AI knows what became of the draft, and changes it by its ref.
  ai.moves = [{ draft: { ref: "draft-1", line: "Sells bread, and keys." } }, "Done."];
  await talk.send("She sells keys too");
  expect(ai.asked[length]!.messages.at(-1)!.content).toMatch(/draft-1 \(new character “Odile”: Sells bread\.\): kept Name; thrown away Age; not decided/);
  expect(JSON.stringify(ai.asked[length]!.messages)).toContain("somebody who sells bread");
  await talk.drafts.keep(again!, fieldOf(again!, "line").id);
  expect(((await store.get(again!.id)) as { content: Piece }).content).toMatchObject({ name: "Odile", summary: "Sells bread, and keys." });
});

test("all of a draft can be kept after a refresh", async () => {
  await make();
  await refresh();
  const [draft] = answerOf(talk).drafts;
  for (const { id } of draft!.fields) await talk.drafts.keep(draft!, id);
  expect(draft!.problem).toBe("");
  expect(draft!.fields.every(({ state }) => state === "kept")).toBe(true);
  expect(((await store.get(draft!.id)) as { content: Piece }).content).toMatchObject({ name: "Odile", age: 50 });
  await refresh();
  expect(answerOf(talk).drafts).toEqual([]);
  expect(talk.drafts.byRef("draft-1")!.title).toBe("Odile");
});

test("the record holds no text that was decided, no text of what was read, and nobody's permission", async () => {
  await readsStory();
  const draft = await make();
  await talk.drafts.keep(draft, fieldOf(draft, "section").id);
  await talk.keep();
  const { content } = (await records())[0]!;
  const all = JSON.stringify(content);
  expect(Object.keys(content.desk).sort()).toEqual(["gone", "inside", "maps", "published", "refs", "refused", "sources", "texts", "typed"]);
  for (const one of content.desk.sources) expect(Object.keys(one).sort()).toEqual(["collection", "id", "name"]);
  expect(all).not.toMatch(/ALL OF|Flour|Line of/);
  expect(all).not.toContain(HOME.own);
});

test("a story goes on being open to a service that stands in it, and to no other", async () => {
  await readsStory();
  await refresh();
  ai.moves = ["Snow."];
  await talk.send("And then?");
  expect(talk.question).toBeNull();
  await refresh();
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const { length } = ai.asked;
  const going = talk.send("And then?");
  await vi.waitFor(() => expect(talk.question?.things.length).toBeGreaterThan(0));
  talk.reply(false);
  await going;
  expect(ai.asked).toHaveLength(length);
});

test("a yes for a scene does not outlive the page", async () => {
  const quay = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() }), drafted_from_private: true };
  store.put("scene", quay);
  screen = { name: "change", thing: quay.id };
  const read = async (words: string) => {
    let asked = 0;
    const timer = setInterval(() => talk.question && (asked++, talk.reply(true)), 2);
    await talk.send(words);
    clearInterval(timer);
    return asked;
  };
  ai.moves = [{ read: { ref: "scene-1" } }, "Fog."];
  expect(await read("What is this?")).toBe(1);
  ai.moves = ["Fog."];
  expect(await read("And?")).toBe(0);
  await refresh();
  ai.moves = ["Fog."];
  expect(await read("And?")).toBe(1);
});

test("text by somebody else is still from outside, and so is what does not open any more", async () => {
  const gable = somebody("Gable", { creator: "Gull" });
  ai.moves = [{ search: { words: "gable" } }, { read: { ref: "character-1" } }, "Read."];
  const timer = setInterval(() => talk.question && talk.reply(true), 2);
  await talk.send("What about Gable?");
  await refresh();
  expect((await make()).careful).toBe(true);
  talk.startOver();
  const vera = somebody("Vera");
  ai.moves = [{ search: { words: "vera" } }, "Read."];
  await talk.send("What about Vera?");
  expect((await make()).careful).toBe(false);
  await talk.keep();
  store.breaks(vera.id, "damaged");
  await refresh();
  ai.moves = ["Yes."];
  clearInterval(timer);
  const going = talk.send("Go on");
  await vi.waitFor(() => expect(talk.question?.things.map(({ name }) => name)).toContain("Vera"));
  talk.reply(true);
  await going;
  expect((await make()).careful).toBe(true);
  expect(gable.creator).toBe("Gull");
});

test("somebody to be left alone stays so", async () => {
  const saved = await readsStory();
  void saved;
  ai.moves = ["Fine."];
  await talk.send("Don’t read Vera any more");
  await refresh();
  ai.moves = [{ search: { words: "vera" } }, "Nobody."];
  await talk.send("Who sells eels?");
  expect(JSON.stringify(ai.results)).not.toContain("Line of Vera");
});

test("“Start over” deletes it, and on another device too", async () => {
  await make();
  await talk.keep();
  const other = begin();
  await other.loaded;
  expect(other.said).toHaveLength(2);
  talk.startOver();
  await vi.waitFor(async () => expect(await records()).toEqual([]));
  await vi.waitFor(() => expect(other.said).toEqual([]));
  other.close();
  await refresh();
  expect(talk.said).toEqual([]);
});

test("what is newer counts, also in a page that is open", async () => {
  await make();
  await talk.keep();
  const other = begin();
  await other.loaded;
  ai.moves = ["Yes."];
  await other.send("Go on");
  await other.keep();
  await vi.waitFor(() => expect(talk.said).toHaveLength(4));
  expect(await records()).toHaveLength(1);
  other.close();
});

test("closing the page or locking deletes nothing", async () => {
  await make();
  await talk.keep();
  talk.close();
  expect(await records()).toHaveLength(1);
  talk = begin();
  await talk.loaded;
  expect(talk.said).toHaveLength(2);
});

test("whatever was deleted takes the conversation about it along", async () => {
  const saved = await readsStory();
  await talk.keep();
  expect(await records()).toHaveLength(1);
  await store.remove(saved.id);
  await vi.waitFor(async () => expect(await records()).toEqual([]));
  expect(talk.notKept).toBe("deleted");
  // What is on the screen stays, and is not written down again.
  ai.moves = ["Yes."];
  const going = talk.send("Go on");
  const timer = setInterval(() => talk.question && talk.reply(true), 2);
  await going;
  clearInterval(timer);
  await talk.keep();
  expect(await records()).toEqual([]);
  expect(talk.said.length).toBeGreaterThan(2);
  talk.startOver();
  await make();
  await talk.keep();
  expect(await records()).toHaveLength(1);
});

test("the same while no conversation is open, or on a device that heard of it later", async () => {
  const saved = await readsStory();
  await talk.keep();
  const [before] = await records();
  talk.close();
  const stop = watchKept(store.data, () => false);
  store.put("character", { ...somebody("Ivo"), name: "Ivo Marsh" } as Piece);
  await store.remove(saved.id);
  await vi.waitFor(async () => expect(await records()).toEqual([]));
  stop();
  store.put("settings", { ...before!.content, id: before!.id } as unknown as { id: string });
  talk = begin();
  await talk.loaded;
  expect(talk.said).toEqual([]);
  expect(await records()).toEqual([]);
});

/** Others play in this story from now on. */
const share = ({ id }: SavedRoleplay) =>
  vi.spyOn(Things.prototype, "isShared").mockImplementation((one) => one.id === id);

test("a conversation about a story that others joined goes, before the next save and when it is opened", async () => {
  for (const isOpen of [true, false]) {
    talk.startOver();
    const saved = await readsStory();
    await talk.keep();
    expect(await records()).toHaveLength(1);
    if (!isOpen) talk.close();
    share(saved);
    if (isOpen) {
      ai.moves = ["Yes."];
      const going = talk.send("Go on");
      const timer = setInterval(() => talk.question && talk.reply(false), 2);
      await going;
      clearInterval(timer);
      await talk.keep();
      expect(talk.notKept).toBe("shared");
    } else {
      talk = begin();
      await talk.loaded;
      expect(talk.said).toEqual([]);
    }
    expect(await records()).toEqual([]);
    vi.restoreAllMocks();
  }
});

test("after “Start over” elsewhere a page at work never writes it down again", async () => {
  await make();
  await talk.keep();
  const other = begin();
  await other.loaded;
  ai.moves = ["Yes."];
  ai.meanwhile = async () => {
    other.startOver();
    await vi.waitFor(async () => expect(await records()).toEqual([]));
  };
  await talk.send("Go on");
  ai.meanwhile = async () => {};
  await talk.keep();
  talk.keepSoon();
  await new Promise((wake) => setTimeout(wake, 400));
  expect(await records()).toEqual([]);
  expect(talk.said).toHaveLength(4);
  other.close();
  talk.startOver();
  await make();
  await talk.keep();
  expect(await records()).toHaveLength(1);
});

test("a conversation kept by an older version, without how strongly a Personality shows, opens and can be kept", async () => {
  await make();
  await talk.keep();
  talk.close();
  const { id, content } = (await records())[0]!;
  const personality = content.drafts[0]!.fields.find(({ title }) => title === "Personality")!;
  expect(personality).toHaveProperty("shows");
  delete (personality as { shows?: unknown }).shows;
  store.put("settings", { ...content, id } as unknown as { id: string });
  talk = begin();
  await talk.loaded;
  const [draft] = answerOf(talk).drafts;
  await talk.drafts.keepAll(draft!);
  expect(draft!.problem).toBe("");
  const { sections } = ((await store.get(draft!.id)) as { content: Piece }).content;
  // As that version would have saved it.
  expect(sections.find(({ title }) => title === "Personality")).toMatchObject({ text: personality.text, shows: "hint" });
});

test("a draft still knows what it was written from, and joins nothing by itself if that is missing", async () => {
  for (const missing of [false, true]) {
    talk.startOver();
    const harbour = story("The Harbour", []);
    screen = { name: "write", story: harbour.id };
    await make();
    await talk.keep();
    talk.close();
    const { id, content } = (await records())[0]!;
    if (missing) delete (content.drafts[0] as { told?: unknown }).told;
    store.put("settings", { ...content, id } as unknown as { id: string });
    talk = begin();
    await talk.loaded;
    const [draft] = answerOf(talk).drafts;
    await talk.drafts.keep(draft!, fieldOf(draft!, "name").id);
    const { cast } = ((await store.get(harbour.id)) as { content: SavedRoleplay }).content;
    expect(cast.map(({ piece }) => piece)).toEqual(missing ? [] : [draft!.id]);
    // Another of that name would be asked about.
    await store.remove(draft!.id);
  }
  // One that was written from a closed story stays out as before.
  talk.startOver();
  await readsStory("The Attic");
  const harbour = story("The Harbour", [], [HOME, AWAY]);
  screen = { name: "write", story: harbour.id };
  await make();
  await refresh();
  const [draft] = answerOf(talk).drafts;
  await talk.drafts.keep(draft!, fieldOf(draft!, "name").id);
  expect(((await store.get(harbour.id)) as { content: SavedRoleplay }).content.cast).toEqual([]);
  expect(draft!.apartFrom?.knew).toContain("The Attic");
});

test("a name that the person typed on a card is not told after a refresh either", async () => {
  const draft = await make();
  talk.drafts.change(draft, fieldOf(draft, "name").id, "Wilhelmina");
  await talk.drafts.keep(draft, fieldOf(draft, "name").id);
  await refresh();
  expect(answerOf(talk).drafts[0]!.title).toBe("Wilhelmina");
  const { length } = ai.asked;
  ai.moves = ["Yes."];
  const timer = setInterval(() => talk.question && talk.reply(true), 2);
  await talk.send("Go on");
  clearInterval(timer);
  expect(JSON.stringify(ai.asked.slice(length))).toContain("Odile");
  expect(JSON.stringify(ai.asked.slice(length))).not.toContain("Wilhelmina");
});

test("two devices are settled without a question: the newer one, and deleted before changed", async () => {
  const join = vi.fn(async () => true);
  const pick = vi.fn(async () => undefined);
  const data = { join, pick } as unknown as Parameters<typeof settleKept>[0];
  const item = (at: number) => ({ id: "a", collection: "settings", parent: null, synced: true, state: "open", content: { about: "keeper", at } });
  const between = (mine?: object, theirs?: object) => settleKept(data, { id: "a", mine, theirs } as unknown as Conflict);
  expect(await between(item(1), item(2))).toBe(true);
  expect(join).toHaveBeenLastCalledWith(expect.anything(), { about: "keeper", at: 2 });
  expect(await between(item(3), item(2))).toBe(true);
  expect(join).toHaveBeenLastCalledWith(expect.anything(), { about: "keeper", at: 3 });
  expect(await between(undefined, item(2))).toBe(true);
  expect(pick).toHaveBeenLastCalledWith("a", "mine", undefined, false);
  expect(await between(item(2), undefined)).toBe(true);
  expect(pick).toHaveBeenLastCalledWith("a", "theirs", undefined, false);
  expect(await between({ ...item(1), content: { about: "taste" } }, { ...item(1), content: { about: "taste" } })).toBe(false);
});

/** Whom the questions were about, each with a yes. */
async function asked(words: string, ...moves: typeof ai.moves): Promise<string[]> {
  ai.moves = moves;
  const names: string[] = [];
  const timer = setInterval(() => {
    if (!talk.question) return;
    names.push(...talk.question.things.map(({ name }) => name), ...(talk.question.circles ?? []).map(({ place }) => place.name));
    talk.reply(true);
  }, 2);
  await talk.send(words);
  clearInterval(timer);
  return names;
}

test("a story that was only named in a list is not let in by a refresh", async () => {
  const harbour = story("The Harbour", [somebody("Vera")]);
  somebody("Gable", { creator: "Gull" });
  await asked("Find the Harbour and Gable", { search: { words: "harbour" } }, { search: { words: "gable" } }, "Found.");
  await asked("Read Gable", { read: { ref: "character-2" } }, "Read.");
  await refresh();
  // Words of somebody else may lead there, so the person is asked.
  expect(await asked("Go on", { read: { ref: "story-1" } }, "Read.")).toContain(harbour.name);
  await refresh();
  expect(await asked("Go on", { read: { ref: "story-1" } }, "Read.")).toEqual([]);
});

test("a story of which only the name stands on a card takes the conversation along too", async () => {
  const harbour = story("The Harbour", []);
  screen = { name: "write", story: harbour.id };
  const draft = await make();
  await talk.drafts.keep(draft, fieldOf(draft, "name").id);
  await talk.keep();
  expect((await records())[0]!.content.desk.sources).toEqual([]);
  expect(JSON.stringify(await records())).toContain("The Harbour");
  talk.close();
  const stop = watchKept(store.data, () => false);
  await store.remove(harbour.id);
  await vi.waitFor(async () => expect(await records()).toEqual([]));
  stop();
});

test("why somebody stayed out of a story is still said after a refresh", async () => {
  story("The Attic", [somebody("Ines")]);
  const harbour = story("The Harbour", [], [HOME, AWAY]);
  screen = { name: "write", story: harbour.id };
  await asked("Find Ines", { search: { words: "ines" } }, "Found.");
  const draft = await make();
  await talk.drafts.keep(draft, fieldOf(draft, "name").id);
  await refresh();
  expect(talk.drafts.byRef("draft-1")!.apartFrom?.knew).toEqual(["Ines"]);
});

test("lore whose lorebook was deleted meanwhile gets a new one", async () => {
  const harbour = story("The Harbour", []);
  screen = { name: "write", story: harbour.id };
  const rule = (name: string) => ({ draft: { kind: "rule", name, sections: [{ title: "Rule", text: "None at night." }] } });
  await asked("Make a rule", rule("No lamps"), "Here.");
  const [first] = answerOf(talk).drafts;
  await talk.drafts.keep(first!, first!.fields[0]!.id);
  await asked("Make another rule", rule("No boats"), "Here.");
  const [second] = answerOf(talk).drafts;
  expect(second!.book).toBe(first!.book);
  await store.remove(first!.book!);
  await talk.drafts.keep(second!, second!.fields[0]!.id);
  expect(await store.get((await store.get(second!.id))!.parent!)).toBeDefined();
});

test("a long conversation still fits into one record, in any script", async () => {
  await asked("Don't read Ines please", "Fine.");
  for (let n = 0; n < 8; n++) await asked("ж".repeat(30_000), "Да.");
  await talk.keep();
  const [kept] = await records();
  expect(kept!.content.said.length).toBeGreaterThan(2);
  expect(new TextEncoder().encode(JSON.stringify(kept!.content)).length).toBeLessThan(700_000);
  // What they want left alone is not forgotten with the rest.
  expect(kept!.content.desk.typed[0]).toBe("Don't read Ines please");
});

/** Says yes to whatever is asked, and gives the names in each question. */
async function askedAbout(words: string, ...moves: typeof ai.moves): Promise<string[][]> {
  ai.moves = moves;
  const seen: string[][] = [];
  const timer = setInterval(() => {
    if (!talk.question) return;
    seen.push(talk.question.things.map(({ name }) => name));
    talk.reply(true);
  }, 2);
  await talk.send(words);
  clearInterval(timer);
  return seen;
}

test("a story of which it knew the name is asked about after a refresh as before it", async () => {
  somebody("Gable", { creator: "Gull" });
  for (const isOpened of [false, true]) {
    talk.startOver();
    const name = isOpened ? "The Mill" : "The Harbour";
    story(name, [somebody("Vera")]);
    await askedAbout("What about Gable?", { search: { words: "gable" } }, { read: { ref: "character-1" } }, "Read.");
    await askedAbout(`Find ${name}`, { search: { words: name } }, "There.");
    if (isOpened) expect(await askedAbout("Read it", { read: { ref: "story-2" } }, "Read.")).toHaveLength(1);
    // Twice, because what was let in once has to be kept again.
    await refresh();
    await askedAbout("Go on", "Yes.");
    await refresh();
    expect(await askedAbout("Read it", { read: { ref: "story-2" } }, "Read.")).toHaveLength(isOpened ? 0 : 1);
    expect(JSON.stringify(ai.results)).toContain("Line of Vera");
  }
});

test("a new device deletes nothing that is only on its way, and nothing while it is offline", async () => {
  const saved = await readsStory();
  await talk.keep();
  talk.close();
  const [before] = await records();
  const here = ((await store.get(saved.id)) as { content: SavedRoleplay }).content;
  await store.remove(saved.id);
  store.put("settings", { ...before!.content, id: before!.id } as unknown as { id: string });
  const sync = vi.spyOn(store, "sync").mockRejectedValue(new Error("offline"));
  talk = begin();
  await talk.loaded;
  expect(talk.said).toEqual([]);
  expect(await records()).toHaveLength(1);
  talk.close();
  sync.mockImplementation(async () => store.put("chat", here));
  talk = begin();
  await talk.loaded;
  expect(talk.said).toHaveLength(2);
  expect(await records()).toHaveLength(1);
});

test("a story that a draft only goes into takes the conversation along too", async () => {
  const saved = story("The Harbour", []);
  screen = { name: "write", story: saved.id };
  await make();
  await talk.keep();
  const [before] = await records();
  expect(before!.content.drafts[0]!.goes?.name).toBe("The Harbour");
  talk.close();
  const stop = watchKept(store.data, () => false);
  await store.remove(saved.id);
  await vi.waitFor(async () => expect(await records()).toEqual([]));
  stop();
});

test("lore for a new scene still goes with it after the page was opened anew", async () => {
  ai.moves = [
    {
      draft: { kind: "scene", name: "The Hut", sections: [{ title: "Situation", text: "Snow up to the door." }] },
      "draft#2": { kind: "place", name: "The Pass", words: ["pass"], sections: [{ title: "Description", text: "Closed until spring." }] },
    },
    "Here it is.",
  ];
  await talk.send("Make a scene in a hut, and the pass");
  await talk.drafts.keepAll(answerOf(talk).drafts[1]!);
  await refresh();
  const [scene, place] = talk.drafts.all as unknown as [Draft, Draft];
  await talk.drafts.keepAll(scene);
  const kept = (await store.get(scene.id)) as { content: { books: string[] } };
  expect(kept.content.books).toEqual([place.book]);
  expect(place.book).toBeTruthy();

  // Thrown away, it takes nothing along, also after that.
  ai.moves = [{ draft: { kind: "scene", name: "The Mill", sections: [{ title: "Situation", text: "Dry." }] }, "draft#2": { kind: "place", name: "The Weir", sections: [{ title: "Description", text: "Broken." }] } }, "Here."];
  await talk.send("Make a new scene at a mill, and the weir");
  const mill = talk.drafts.all.at(-2)!;
  for (const { id } of mill.fields) talk.drafts.throwAway(mill, id);
  await refresh();
  expect(talk.sceneFor(talk.drafts.all.at(-1)!)).toBeUndefined();
});

test("one that beta 6 kept opens as it was, with the scene that its lore goes with", async () => {
  // Never edit that file, as `data/stored.test.ts` says.
  const [{ id, content }] = structuredClone(stored) as unknown as [{ id: string; content: KeptTalk }];
  talk.close();
  store.put("settings", { ...content, id });
  talk = begin();
  await talk.loaded;
  const [scene, lore] = [talk.drafts.byRef("draft-1")!, talk.drafts.byRef("draft-2")!];
  expect(lore).toMatchObject({ forScene: scene.id, madeUp: "Nobody has crossed it in winter." });
  expect(talk.drafts.all.map((one) => JSON.parse(JSON.stringify(one.toKeep())) as unknown)).toEqual(content.drafts);
  await talk.drafts.keepAll(lore);
  await talk.drafts.keepAll(scene);
  expect(await store.get(scene.id)).toMatchObject({ content: { books: [lore.book] } });
});

test("what a newer InnKeeper kept and this one does not know is left out, and the rest opens", async () => {
  const [{ id, content }] = structuredClone(stored) as unknown as [{ id: string; content: KeptTalk }];
  const [scene, lore] = content.drafts;
  const strange = { ...scene!.fields[0]!, id: crypto.randomUUID(), what: "tune" } as unknown as Field;
  const drafts = [
    { ...scene!, fields: [...scene!.fields, strange], decided: [{ what: "tune", title: "", state: "kept" }] },
    lore!,
    { ...lore!, ref: "draft-3", id: crypto.randomUUID(), collection: "band" },
    { ...lore!, ref: "draft-4", id: crypto.randomUUID(), kind: "song" },
    { ...lore!, ref: "draft-5", id: crypto.randomUUID(), fields: [strange] },
  ] as unknown as KeptTalk["drafts"];
  const said = content.said.map((one) => (one.drafts.length ? { ...one, drafts: drafts.map(({ ref }) => ref) } : one));
  talk.close();
  store.put("settings", { ...content, drafts, said, made: 5, id } as { id: string });
  talk = begin();
  await talk.loaded;
  expect(talk.said).toHaveLength(content.said.length);
  expect(talk.drafts.all.map((one) => JSON.parse(JSON.stringify(one.toKeep())) as unknown)).toEqual(content.drafts);
  await talk.drafts.keepAll(talk.drafts.byRef("draft-1")!);
  expect(talk.drafts.byRef("draft-1")!.problem).toBe("");
  // No ref comes twice.
  expect((await make()).ref).toBe("draft-6");
});

test("one that was kept while the answer got lost does not take the place of what is open", async () => {
  ai.moves = [{ draft: { kind: "character", name: "Odile", line: "Rows.", age: 40, ...WHOLE } }, "Here she is."];
  await talk.send("Make Odile, who rows");
  const [draft] = talk.drafts.all;
  const { save } = store;
  store.save = async (one) => {
    await save(one);
    throw new Error("offline");
  };
  await talk.keep();
  store.save = save;
  // Something else changes, and it looks at what is kept.
  store.put("settings", { id: crypto.randomUUID() });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(talk.drafts.all[0]).toBe(draft);
  await talk.keep();
  expect((await records()).filter(({ content }) => content.about === "keeper")).toHaveLength(1);
});
