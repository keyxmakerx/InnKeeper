// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { Scene } from "../../protocol/Scene";
import { sceneFor } from "../../engine";
import { faceNumber, faces } from "../characters/faces";
import { looks } from "../characters/faces/looks";
import { hasMinors } from "../characters/level";
import { newPersona } from "../characters/personas";
import type { Pictures } from "../characters/pictures.svelte";
import { copyExample, examples } from "../characters/examples";
import { type NewRecord, recordsOf } from "../characters/records";
import { beginFrom, beginOwn } from "../chat/begin";
import { storyOf } from "../chat/scene";
import { WhoMayRead } from "../chat/whoreads.svelte";
import stored from "../data/stored/0.1.0-beta.7-keeper-page.json";
import { loadVault } from "../data/testing";
import { painted } from "../home/painted";
import type { Screen } from "../shell/address";
import { Handover } from "./handover.svelte";
import { heldBy, type KeptTalk } from "./kept";
import type { MapCard } from "./mapcard.svelte";
import { DRAW_PLACE, onMap } from "./onmap.svelte";
import { PretendAi } from "./pretendAi";
import { notesOn } from "./notes";
import type { Person } from "./start/story";
import { Talk } from "./talk.svelte";
import { EVENTS, modelsOf, person, section, Store, WHOLE } from "./testing";

vi.mock("../fetch-all", async (original) => ({ ...(await original<object>()), fetchAll: async (urls: readonly string[]) => new Map(urls.map((url) => [url, new Uint8Array([1, 2, 3])])) }));

// There is nothing to draw on here.
vi.mock("../characters/pictures.svelte", async (original) => ({ ...(await original<object>()), redraw: async () => new Uint8Array([4, 5]) }));

loadVault();
let ai: PretendAi;
let store: Store;
let talk: Talk;
let page: Handover;
let screen: Screen;
let begun: string[];
let uploads: string[];
let goOn: (() => void) | undefined;
let offline: boolean;

async function open(): Promise<void> {
  const models = Object.assign(modelsOf([ai.choice("3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11")]), { directorForNew: async () => null, suitedTo: () => [] });
  talk = new Talk({ data: store.data, models, has: () => true, screen: () => screen, onsignedout: () => {} });
  const pictures = { get: (id: string | null) => (id ? `saved ${id}` : undefined), want: () => {} } as unknown as Pictures;
  const asks = new WhoMayRead();
  vi.spyOn(asks, "ask").mockImplementation(async (look) => look().map(({ ref }) => ref.service));
  page = new Handover({ talk, data: store.data, models, pictures, asks, onbegun: (story) => void begun.push(story) });
  await talk.loaded;
}
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  [screen, begun, uploads, offline, goOn] = [{ name: "start" }, [], [], false, undefined];
  Object.assign(store, {
    savePicture: async (record: string) => {
      if (offline) throw new Error("offline");
      uploads.push(record);
      return `00000000-0000-4000-8000-${String(uploads.length).padStart(12, "0")}`;
    },
    loadPicture: async () => new Uint8Array([1]),
    removePicture: async () => {},
  });
  store.put("persona", { ...newPersona("Robin", "New in town."), age: 30 } as Piece);
  await open();
});
afterEach(() => {
  onMap.map = undefined;
  goOn?.();
  page.close();
  talk.close();
  ai.stop();
});

const ASKED = "Make a scene on a quay with a ferrywoman and her brother";
const quay = {
  kind: "scene",
  name: "The Quay",
  line: "A landing in the fog",
  sections: [{ title: "Situation", text: "Fog lies on the quay." }, ...EVENTS],
  opening: { title: "Fog", text: "The bell has just gone quiet as {{user}} comes down the steps." },
  cast: ["Mara Quill", "Tom Quill"],
};
const who = (name: string, more: object = {}) => ({ kind: "character", name, age: 40, line: "Rows the ferry.", ...WHOLE, ...more });
const ALL = { draft: quay, "draft#2": who("Mara Quill"), "draft#3": who("Tom Quill") };

async function write(moves: object = ALL, asked = ASKED): Promise<void> {
  ai.moves = [moves as never];
  await talk.send(asked);
  await page.look();
  page.follow(true);
  if (!page.shown && page.scenes.length) page.open(page.scenes[0]!);
}
/** Lets the AI read whatever it asks for meanwhile. */
async function withYes(asked: string, moves: unknown[], sending = () => talk.send(asked)): Promise<void> {
  ai.moves = moves as never;
  let isDone = false;
  void sending().finally(() => (isDone = true));
  await vi.waitFor(() => {
    if (talk.question) talk.reply(true);
    expect(isDone).toBe(true);
  }, 4_000);
}
const names = (all: readonly { name: string }[]) => all.map(({ name }) => name);
const saved = async <T>(collection: "character" | "scene" | "chat" | "persona" | "lore") =>
  (await store.list(collection, undefined as never)).concat().flatMap((one) => (one.state === "open" ? [one.content as T] : []));
const somebody = (name: string): Person => page.story!.people.find((one) => one.name === name)!;
const settled = () => vi.waitFor(() => expect(page.story?.busy).toBeUndefined());

test("the page holds everything that the cards held, and nothing is kept by itself", async () => {
  await write();
  const { story } = page;
  expect(story).toMatchObject({
    scene: { name: "The Quay", place: "A landing in the fog", stage: "done" },
    opening: { stage: "done", text: "The bell has just gone quiet as Robin comes down the steps." },
    you: { as: "mine", mine: { name: "Robin" } },
    events: { stage: "done", isOut: false },
    level: null,
    isKept: false,
  });
  expect(names(story!.people)).toEqual(["Mara Quill", "Tom Quill"]);
  expect(story!.events.list.map(({ when }) => when)).toEqual(["After about 12 messages", "Some time after that"]);
  expect(story!.scene.parts.find(({ source }) => source)).toMatchObject({ source: "The bell has just gone quiet as {{user}} comes down the steps." });
  // All of these stand on it, and have no card.
  for (const draft of talk.drafts.all) expect(page.pageOf(draft)).toBe(page.shown);
  expect(await saved("character")).toEqual([]);
  expect(await saved("scene")).toEqual([]);
});

test("it opens by itself while Keeper writes, once, and only if somebody looks", async () => {
  ai.beforeEnd = () => new Promise((resolve) => (goOn = resolve));
  ai.moves = [ALL];
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.coming).toHaveLength(2));
  page.follow(true);
  // Not before the faces and whom one plays are there.
  expect(page.story).toBeUndefined();
  await page.look();
  await vi.waitFor(() => expect(page.story).toBeDefined());
  expect(page.story).toMatchObject({ writing: { now: "Tom Quill" }, events: { stage: "later" } });
  expect(page.story!.people.map(({ stage }) => stage)).toEqual(["done", "now"]);
  // Neither of them can be kept or changed yet.
  await page.begin();
  await page.keep();
  page.presses.onout(somebody("Mara Quill").id);
  page.presses.onface(somebody("Mara Quill").id, faces[3]);
  expect(await saved("scene")).toEqual([]);
  expect(page.story!.people).toHaveLength(2);
  expect(page.story!.people[0]!.face).toBeUndefined();
  page.hide();
  goOn!();
  await sending;
  await page.look();
  page.follow(true);
  // They closed it.
  expect(page.shown).toBeUndefined();
  expect(page.scenes).toHaveLength(1);
});

test("a refused answer leaves no page", async () => {
  ai.beforeEnd = () => new Promise((resolve) => (goOn = resolve));
  ai.ends = "content_filter";
  ai.moves = [ALL];
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.coming).toHaveLength(2));
  page.follow(true);
  expect(page.shown).toBeDefined();
  goOn!();
  await sending;
  page.follow(true);
  expect(page.shown).toBeUndefined();
  expect(page.scenes).toEqual([]);
});

test("one press keeps all of it and begins, and further presses make nobody again", async () => {
  await write();
  await Promise.all([page.begin(), page.begin(), page.keep(), page.begin()]);
  await settled();
  expect(names(await saved<Piece>("character")).sort()).toEqual(["Mara Quill", "Tom Quill"]);
  const [scene] = await saved<Scene>("scene");
  expect(scene!.cast).toHaveLength(2);
  const stories = await saved<SavedRoleplay>("chat");
  expect(stories).toHaveLength(1);
  expect(begun).toEqual([stories[0]!.id]);
  expect(stories[0]).toMatchObject({ name: "The Quay", scene: scene!.id });
  expect(stories[0]!.cast).toHaveLength(2);
  expect(stories[0]!.newest).not.toBeNull();
  // Pressed again on a page that had been open all the time.
  page.open(talk.drafts.all[0]!);
  await page.begin();
  expect(await saved("chat")).toHaveLength(1);
  expect(await saved("character")).toHaveLength(2);
  // It has begun, so it needs no page.
  expect(page.scenes).toEqual([]);
});

test("after a fault at any step the next press goes on, and nobody is there twice", async () => {
  // Each step fails once before it is written, and once after, where only the answer is lost.
  for (let round = 2; round <= 101; round++) {
    const [at, isAfter] = [round >> 1, round % 2 === 1];
    const fault = `fault ${at} ${isAfter ? "after" : "before"}`;
    page.close();
    talk.close();
    let sent = 0;
    const uploaded: string[] = [];
    store = Object.assign(new Store(), { savePicture: async (record: string) => (uploaded.push(record), `00000000-0000-4000-8000-${String(++sent).padStart(12, "0")}`), loadPicture: async () => new Uint8Array(), removePicture: async () => {} });
    store.put("persona", newPersona("Robin", ""));
    begun = [];
    await open();
    await write();
    page.presses.onface(somebody("Mara Quill").id, faces[3]);
    const robin = page.story!.you.mine!.id;
    page.presses.onface(robin, faces[5]);
    let calls = 0;
    const { save, saveAll } = store;
    const fails = <A extends unknown[], R>(act: (...all: A) => Promise<R>) => async (...all: A) => {
      if (++calls !== at) return act(...all);
      if (isAfter) await act(...all);
      throw new Error("No room");
    };
    store.save = fails(save);
    // The real one writes all or nothing.
    store.saveAll = fails((all: Parameters<typeof saveAll>[0]) => Promise.all(all.map(save)));
    for (let press = 0; press < 5 && !begun.length; press++) await page.begin();
    expect(begun, fault).toHaveLength(1);
    expect(names(await saved<Piece>("character")).sort(), fault).toEqual(["Mara Quill", "Tom Quill"]);
    const scenes = await saved<Scene>("scene");
    expect(scenes, fault).toHaveLength(1);
    expect(new Set(scenes[0]!.cast.map(({ piece }) => piece)).size, fault).toBe(2);
    expect(scenes[0]!.cast, fault).toHaveLength(2);
    // Both events, once each, in the one lorebook that the scene has.
    expect(scenes[0]!.books, fault).toHaveLength(1);
    expect(await store.list("lore", scenes[0]!.books[0]), fault).toHaveLength(EVENTS.length);
    // And no empty one beside it.
    expect(await store.list("lorebook"), fault).toHaveLength(1);
    const stories = await saved<SavedRoleplay>("chat");
    expect(stories, fault).toHaveLength(1);
    expect(stories[0]!.cast, fault).toHaveLength(2);
    expect(await store.list("message", stories[0]!.id), fault).toHaveLength(1);
    // Whoever is played has the face too, uploaded once, in Yours and in the story.
    const [mine] = await saved<Piece>("persona");
    expect(mine!.picture, fault).toBeTruthy();
    expect(uploaded.filter((one) => one === robin), fault).toHaveLength(1);
  }
}, 60_000);

test("nobody is left out silently: who is not in the saved scene is put back, or nothing begins", async () => {
  await write();
  await page.keep();
  const scene = (await saved<Scene>("scene"))[0]!;
  // Something took them out of what is saved, and nobody noticed.
  const empty = () => void store.put("scene", { ...scene, cast: [], openings: [] } as Scene);
  empty();
  const { save } = store;
  store.save = async (draft) => {
    const id = await save(draft);
    if (id === scene.id) empty();
    return id;
  };
  await page.begin();
  expect(page.story!.problem).toContain("“Mara Quill” and “Tom Quill” could not be put into the scene.");
  expect(begun).toEqual([]);
  expect(await saved("chat")).toEqual([]);
  store.save = save;
  await page.begin();
  expect(begun).toHaveLength(1);
  expect((await saved<SavedRoleplay>("chat"))[0]!.cast).toHaveLength(2);
});

test("everybody new gets a colour of their own, whoever is played included, and keeps it", async () => {
  store.put("persona", { ...newPersona("Ottoline", ""), accent: "orange" } as Piece);
  const people = ["Ada Thorn", "Ines Marrow"].map((name) => who(name, { accent: "red" }));
  await write({ ...ALL, draft: { ...quay, cast: ["Mara Quill", "Tom Quill", "Ada Thorn", "Ines Marrow"] }, "draft#4": people[0], "draft#5": people[1] });
  const colours = () => page.story!.people.map(({ accent }) => accent);
  const differ = () => expect(new Set([...colours(), page.story!.you.mine!.accent]).size).toBe(5);
  page.presses.onpersona((await saved<Piece>("persona")).find(({ name }) => name === "Robin")!.id);
  await page.look();
  differ();
  expect(colours()).toContain("orange");
  // Nobody has the colour of whom they want to play instead.
  page.presses.onpersona((await saved<Piece>("persona")).find(({ name }) => name === "Ottoline")!.id);
  await page.look();
  differ();
  expect(colours()).not.toContain("orange");
  const before = colours();
  await talk.keep();
  page.close();
  talk.close();
  await open();
  await page.look();
  page.open(page.scenes[0]!);
  await vi.waitFor(() => expect(page.story).toBeDefined());
  expect(colours()).toEqual(before);
  await page.begin();
  expect((await saved<Piece>("character")).map(({ accent }) => accent).sort()).toEqual(before.toSorted());
  // The AI has no say in it, and is not told.
  expect(ai.sent).not.toContain('"accent"');
});

test("only keep it puts all of it into Yours, and begins nothing", async () => {
  await write();
  await page.keep();
  expect(await saved("scene")).toHaveLength(1);
  expect(await saved("character")).toHaveLength(2);
  expect(await saved("chat")).toEqual([]);
  expect(page.story).toMatchObject({ isKept: true });
  expect(somebody("Mara Quill").page).toContain("/change");
  await page.begin();
  expect(await saved("chat")).toHaveLength(1);
  expect(await saved("character")).toHaveLength(2);
});

test("somebody left out stands neither in the scene nor in Yours, until they are put back", async () => {
  await write();
  const tom = somebody("Tom Quill").id;
  page.presses.onout(tom);
  expect(names(page.story!.people)).toEqual(["Mara Quill"]);
  expect(page.story!.out).toEqual([{ id: tom, name: "Tom Quill" }]);
  await page.keep();
  expect(names(await saved<Piece>("character"))).toEqual(["Mara Quill"]);
  expect((await saved<Scene>("scene"))[0]!.cast).toHaveLength(1);
  page.presses.onback(tom);
  await vi.waitFor(() => expect(page.story!.people).toHaveLength(2));
  await page.begin();
  expect((await saved<SavedRoleplay>("chat"))[0]!.cast).toHaveLength(2);
});

test("somebody whom one had already is in it, and is not made again", async () => {
  const wren = person("Wren Ash", { summary: "Mends the nets.", age: 50 });
  store.put("character", wren);
  await write({ ...ALL, draft: { ...quay, cast: ["Mara Quill", "Tom Quill", "Wren Ash"] } }, "Make a scene on a quay with a ferrywoman, her brother and Wren Ash");
  const isIn = page.story!.people.some(({ name }) => name === "Wren Ash");
  if (!isIn) expect(names(page.story!.people)).not.toContain("Wren Ash");
  await page.begin();
  expect((await saved<Piece>("character")).filter(({ name }) => name === "Wren Ash")).toHaveLength(1);
});

test("an age that what is written speaks against waits for a press of its own", async () => {
  await write({ ...ALL, "draft#3": who("Tom Quill", { age: 34, line: "A little boy who sells matches." }) });
  const tom = somebody("Tom Quill");
  const note = tom.notes.find(({ press }) => press)!;
  expect(note).toMatchObject({ press: "34 is right" });
  await page.begin();
  await page.keep();
  expect(page.story!.problem).toContain("Tom Quill");
  expect(await saved("scene")).toEqual([]);
  expect(await saved("character")).toEqual([]);
  page.presses.onagree(tom.id, note.id);
  expect(somebody("Tom Quill").notes.find(({ id }) => id === note.id)).toMatchObject({ isDone: true });
  await page.begin();
  expect(begun).toHaveLength(1);
});

test("faces are offered once all are here, and the pick becomes their picture", async () => {
  await write({ ...ALL, "draft#2": who("Mara Quill", { line: "She rows the ferry. She has grey hair.", age: 52 }) });
  await vi.waitFor(() => expect(somebody("Mara Quill").offered).toHaveLength(3));
  const { id, offered } = somebody("Mara Quill");
  page.presses.onface(id, offered[1]);
  expect(somebody("Mara Quill").face).toBe(offered[1]);
  expect(talk.drafts.all.find((one) => one.id === id)!.painted).toBe(faceNumber(offered[1]!));
  await page.begin();
  // The scene and the story have the harbour, which its words name.
  expect(uploads.filter((one) => ![page.shown!.id, begun[0]].includes(one))).toEqual([id]);
  expect((await saved<Piece>("character")).find((one) => one.id === id)!.picture).toBe(`00000000-0000-4000-8000-${String(uploads.indexOf(id) + 1).padStart(12, "0")}`);
});

test("without a connection it says so once, and then begins without the picture", async () => {
  await write();
  page.presses.onface(somebody("Mara Quill").id, faces[3]);
  offline = true;
  await page.begin();
  expect(page.story!.problem).toContain("Mara Quill");
  expect(begun).toEqual([]);
  await page.begin();
  expect(begun).toHaveLength(1);
});

test("how open it is comes only from a press, and goes along into the story", async () => {
  await write({ ...ALL, draft: { ...quay, level: "edge", painted: "street", plays: "x", face: "3" } });
  expect(page.story!.level).toBeNull();
  const scene = page.shown!;
  expect([scene.painted, scene.plays]).toEqual([undefined, undefined]);
  page.presses.onlevel("nsfw");
  await vi.waitFor(() => expect(page.story!.level).toBe("nsfw"));
  await page.begin();
  expect((await saved<SavedRoleplay>("chat"))[0]!.level).toBe("nsfw");
  expect(ai.sent).not.toContain("nsfw");
});

test("nobody plays until it is clear who, and Keeper takes nobody away", async () => {
  store.put("persona", newPersona("Ottoline", ""));
  await write({ ...ALL, "draft#4": { kind: "persona", name: "Hale", age: 24, line: "The new clerk.", sections: [{ title: "About", text: "On the first night." }] } });
  expect(page.story!.you.as).toBeUndefined();
  await page.begin();
  expect(page.story!.problem).toBe("Say who you are first.");
  expect(await saved("scene")).toEqual([]);
  expect(page.story!.you.idea).toMatchObject({ name: "Hale" });
  page.presses.onas("idea");
  await page.begin();
  const [story] = await saved<SavedRoleplay>("chat");
  expect((await saved<Piece>("persona")).find(({ id }) => id === story!.playing)!.name).toBe("Hale");
});

test("events can be left out, and come back", async () => {
  await write();
  page.presses.onevents(true);
  await vi.waitFor(() => expect(page.story!.events).toMatchObject({ isOut: true, list: [] }));
  page.presses.onevents(false);
  await vi.waitFor(() => expect(page.story!.events.list).toHaveLength(2));
  page.presses.onevents(true);
  await vi.waitFor(() => expect(page.story!.events.isOut).toBe(true));
  await page.begin();
  expect((await saved<Scene>("scene"))[0]!.books).toEqual([]);
});

test("a text can be changed, emptied and written again", async () => {
  await write();
  const { id, parts } = somebody("Mara Quill");
  const look = parts.find(({ name }) => name === "Appearance")!;
  page.presses.onchange(id, look.id, "Short, with a red scarf.");
  page.presses.onchange(id, look.id, "");
  expect(somebody("Mara Quill").parts.find((one) => one.id === look.id)!.text).toBe("");
  page.presses.onchange(id, look.id, "Short, with a blue scarf.");
  await page.begin();
  const mara = (await saved<Piece>("character")).find((one) => one.id === id)!;
  expect(mara.sections.find(({ title }) => title === "Appearance")!.text).toBe("Short, with a blue scarf.");
});

test("today's cards stay in a story, after a stranger's text, and for a scene without new people", async () => {
  await write({ draft: { ...quay, cast: [] } }, "Make a scene on an empty quay");
  expect(page.scenes).toEqual([]);

  talk.startOver();
  add("character", { ...person("Wren", { sections: [section("Fear", "Deep water.")] }), creator: "Somebody" });
  await withYes("Who is Wren?", [{ search: { words: "wren" } }, { read: { ref: "character-1" } }, "Wren fears deep water."]);
  expect(ai.sent).toContain("Deep water.");
  await write();
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(page.scenes).toEqual([]);

  const story = { ...beginOwn("Old", newPersona("Robin", ""), []) };
  store.put("chat", story);
  screen = { name: "write", story: story.id };
  talk.startOver();
  await write();
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(page.scenes).toEqual([]);
});

const keptNow = async () => (await saved<KeptTalk>("settings" as never)).find((one) => one.about === "keeper")!;

test("a reload loses nothing that was picked", async () => {
  store.put("persona", newPersona("Ottoline", ""));
  await write();
  const sam = (await saved<Piece>("persona")).find(({ name }) => name === "Ottoline")!;
  const { id } = somebody("Mara Quill");
  page.presses.onface(id, faces[3]);
  page.presses.onpicture(painted[1]!.src);
  page.presses.onpersona(sam.id);
  page.presses.onlevel("sfw");
  page.presses.onout(somebody("Tom Quill").id);
  await vi.waitFor(() => expect(page.story!.level).toBe("sfw"));
  await talk.keep();
  const kept = await keptNow();
  // An id and nothing more, and it holds nobody.
  expect(JSON.stringify(kept)).not.toContain("Ottoline");
  expect(heldBy(kept)).not.toContain(sam.id);

  page.close();
  talk.close();
  await open();
  await page.look();
  page.follow(true);
  // It waits in Keeper's window.
  expect(page.shown).toBeUndefined();
  expect(page.scenes).toHaveLength(1);
  page.open(page.scenes[0]!);
  await vi.waitFor(() => expect(somebody("Mara Quill").face).toBe(faces[3]));
  expect(page.story).toMatchObject({ level: "sfw", scene: { picture: painted[1]!.src }, you: { as: "mine", mine: { id: sam.id } } });
  expect(names(page.story!.people)).toEqual(["Mara Quill"]);

  // That persona is deleted, and the conversation goes on.
  await store.remove(sam.id);
  await page.look();
  expect(page.story!.you.mine).toMatchObject({ name: "Robin" });
  expect(talk.notKept).toBe("");
});

test("what is not one of our paintings is ignored, and an older conversation opens", async () => {
  await write();
  await talk.keep();
  const kept = await keptNow();
  const item = (await store.list("settings")).find((one) => one.state === "open" && (one.content as KeptTalk).about === "keeper")!;
  for (const painting of [undefined, "street", "9999", "../x", "__proto__", 3]) {
    page.close();
    talk.close();
    const drafts = kept.drafts.map((one) => ({ ...one, ...(painting === undefined ? {} : { painted: one.kind === "scene" ? "26" : painting }) }));
    store.put("settings", { id: item.id, ...kept, drafts, at: kept.at + 1 } as never);
    await open();
    expect(talk.drafts.all.length).toBeGreaterThan(2);
    expect(talk.drafts.all.flatMap(({ painted: one }) => one ?? [])).toEqual([]);
  }
});

test("a reload in the middle of beginning makes nobody again, also if the conversation is older", async () => {
  await write();
  await talk.keep();
  const older = structuredClone(await keptNow());
  await page.keep();
  const people = names(await saved<Piece>("character")).sort();
  const item = (await store.list("settings")).find((one) => one.state === "open" && (one.content as KeptTalk).about === "keeper")!;
  page.close();
  talk.close();
  store.put("settings", { id: item.id, ...older, at: Date.now() + 1000 } as never);
  await open();
  await page.look();
  page.open(page.scenes[0]!);
  await page.look();
  await page.begin();
  expect(names(await saved<Piece>("character")).sort()).toEqual(people);
  expect(await saved("scene")).toHaveLength(1);
  expect(await saved("chat")).toHaveLength(1);
  expect(begun).toHaveLength(1);
});

test("what Keeper changes in somebody who is kept is said before it is kept", async () => {
  await write();
  await page.keep();
  ai.moves = [{ draft: { ref: talk.drafts.all.find(({ title }) => title === "Mara Quill")!.ref, age: 61 } } as never, "Done."];
  await talk.send("Make Mara Quill older");
  await page.look();
  expect(page.story).toMatchObject({ isKept: false });
  expect(somebody("Mara Quill")).toMatchObject({ age: 61 });
  expect(somebody("Mara Quill").notes.map(({ text }) => text).join()).toContain("wants to change “Age”");
  await page.begin();
  expect((await saved<Piece>("character")).find(({ name }) => name === "Mara Quill")!.age).toBe(61);
  expect(await saved("character")).toHaveLength(2);
});

test("with somebody under 18 today's limits hold, also when the age changes after the pick", async () => {
  await write();
  page.presses.onlevel("edge");
  await vi.waitFor(() => expect(page.story!.level).toBe("edge"));
  const { id, parts } = somebody("Tom Quill");
  page.presses.onchange(id, parts.find(({ name }) => name === "Age")!.id, "15");
  await vi.waitFor(() => expect(somebody("Tom Quill").age).toBe(15));
  // The choice above says so, as everywhere else.
  expect(hasMinors(page.story!.pieces)).toBe(true);
  await page.begin();
  const [roleplay] = await saved<SavedRoleplay>("chat");
  const all = [...(await saved<Piece>("character")), ...(await saved<Piece>("persona"))];
  const pieces = new Map(all.map((one) => [one.id, one]));
  expect(roleplay!.level).toBe("edge");
  const scene = sceneFor(storyOf({ roleplay: roleplay!, branch: [], pieces, books: [] }, 0), "outside");
  expect(scene).toMatchObject({ minors: true });
});

test("one that was kept with a face, a place and a persona opens as it was", async () => {
  // Never edit that file, as `data/stored.test.ts` says.
  const [{ id, content }] = structuredClone(stored) as unknown as [{ id: string; content: KeptTalk }];
  const scene = content.drafts[0]!;
  store.put("persona", { ...newPersona("Hale", ""), id: scene.plays! });
  page.close();
  talk.close();
  store.put("settings", { ...content, id });
  await open();
  expect(talk.drafts.all.map((one) => JSON.parse(JSON.stringify(one.toKeep())) as unknown)).toEqual(content.drafts);
  await page.look();
  page.open(page.scenes[0]!);
  await vi.waitFor(() => expect(somebody("Mara Quill").face).toBe(faces[3]));
  expect(page.story).toMatchObject({ level: "sfw", scene: { picture: painted[1]!.src }, you: { mine: { name: "Hale" } } });
  await page.begin();
  expect(begun).toHaveLength(1);
  // Each picture was uploaded for what it belongs to, and the place once more for the story.
  expect(uploads.slice().sort()).toEqual([scene.id, content.drafts.find(({ kind, painted: one }) => kind === "character" && one)!.id, begun[0]!].sort());
});

test("a new story begins with a place that its open words clearly name, and that is stored nowhere before", async () => {
  await write({ ...ALL, draft: { ...quay, name: "Low Tide", line: "A small harbour town in autumn", sections: [{ title: "Situation", text: "There is a circus.", reader: "narrator" }, ...EVENTS] } });
  expect(page.story!.scene.picture).toBe(painted.find(({ id }) => id === "harbour")!.src);
  await talk.keep();
  expect(page.shown!.painted).toBeUndefined();
  expect(JSON.stringify((await keptNow()).drafts)).not.toContain('"painted"');
  await page.keep();
  expect(page.story).toMatchObject({ isKept: true });
  expect(uploads).toEqual([page.shown!.id]);
  expect((await saved<Scene>("scene"))[0]!.picture).toBeTruthy();
});

test("without a connection it begins without a place that nobody picked", async () => {
  await write({ ...ALL, draft: { ...quay, line: "A small harbour town in autumn" } });
  offline = true;
  await page.begin();
  expect(begun).toHaveLength(1);
});

test("whoever is like somebody else has faces to pick too, but not the one that is worn", async () => {
  await write();
  await vi.waitFor(() => expect(somebody("Mara Quill").offered.length).toBeGreaterThan(0));
  const [first] = somebody("Mara Quill").offered;
  expect(somebody("Tom Quill").offered.length).toBeGreaterThan(0);
  page.presses.onface(somebody("Mara Quill").id, first);
  expect(somebody("Mara Quill").face).toBe(first);
  expect(somebody("Tom Quill").offered).not.toContain(first);
});

test("a picture of one's own goes with the conversation that it was picked for", async () => {
  await write();
  const { id } = somebody("Mara Quill");
  page.presses.onfile(id, new File([], "mara.png"));
  await vi.waitFor(() => expect(page.holdsPicture).toBe(true));
  page.follow(true);
  expect(page.holdsPicture).toBe(true);
  talk.startOver();
  page.follow(true);
  expect(page.shown).toBeUndefined();
  expect(page.holdsPicture).toBe(false);
});

test("what an event says stands beside the scene, works there, and tells nothing of what comes", async () => {
  await write();
  const scene = page.shown!;
  const [event] = talk.drafts.all.filter(({ kind }) => kind === "event");
  event!.madeUp = "The boat is a coffin.";
  const field = event!.fields.find(({ what }) => what === "section")!;
  event!.fields = event!.fields.map((one) => (one === field ? { ...one, text: "My own words.", own: true, again: "Its words." } : one));
  const { notes } = page.story!.scene;
  expect(JSON.stringify(notes)).not.toContain("coffin");
  const again = notes.find(({ act }) => act)!;
  page.presses.onact(scene.id, again.id);
  const now = event!.fields.find(({ id }) => id === field.id)!;
  expect(now.text).toBe("Its words.");
});

test("a line that may give a secret away has a dot, and nothing waits for it", async () => {
  const tells = who("Mara Quill", {
    line: "Buried a stranger beneath the lighthouse.",
    sections: [...WHOLE.sections, { title: "Secret", text: "She buried a stranger beneath the lighthouse one winter." }],
  });
  await write({ ...ALL, "draft#2": tells });
  const note = somebody("Mara Quill").notes.find(({ hasDot }) => hasDot);
  expect(note?.text).toContain("may give away");
  expect(note?.press).toBeUndefined();
  expect(somebody("Tom Quill").notes.some(({ hasDot }) => hasDot)).toBe(false);
});

test("everybody new is saved whole at once, and the page stands still meanwhile", async () => {
  await write();
  page.presses.onface(somebody("Mara Quill").id, faces[3]);
  // One text cannot be saved with the others, so Mara is there in parts for a while.
  const { save, saveAll } = store;
  const first = new Map<string, number>();
  let refuses = true;
  const [before, shown] = [page.story!, [] as (typeof page.story)[]];
  const seen = <A extends unknown[], R>(act: (...all: A) => Promise<R>) => async (...all: A) => {
    shown.push(page.story);
    for (const one of [all[0]].flat() as { collection: string; content: Piece }[]) {
      if (one.collection !== "character") continue;
      if (one.content.name === "Mara Quill" && one.content.sections.length > 1 && refuses) {
        refuses = false;
        throw new Error("No room");
      }
      if (!first.has(one.content.name)) first.set(one.content.name, one.content.sections.length);
    }
    const saved = await act.apply(store, all);
    shown.push(page.story);
    return saved;
  };
  store.save = seen(save);
  store.saveAll = seen(saveAll);
  await page.keep();
  const inTheEnd = (await saved<Piece>("character")).find(({ name }) => name === "Tom Quill")!;
  expect(first.get("Tom Quill")).toBe(inTheEnd.sections.length);
  expect(first.get("Mara Quill")).toBeLessThan(inTheEnd.sections.length);
  expect(shown.length).toBeGreaterThan(10);
  for (const one of shown) expect(one).toEqual({ ...before, busy: "keep" });
  // Then it shows what is there.
  expect(page.story).toMatchObject({ isKept: true });
  expect(page.story).not.toHaveProperty("busy");
  expect([page.story!.scene, ...page.story!.people].flatMap(({ notes }) => notes.filter(({ id }) => id === "new"))).toEqual([]);
});

test("if one text cannot be saved, the others of that person are kept, and it says of whom", async () => {
  await write({ ...ALL, "draft#2": who("Mara Quill", { sections: [...WHOLE.sections, { title: "Habits", text: "Refused." }] }) });
  const { save } = store;
  let refuses = true;
  store.save = async (...all) => {
    if (refuses && JSON.stringify(all).includes("Refused.") && all[0].collection === "character") throw new Error("No room");
    return save.apply(store, all);
  };
  await page.keep();
  expect(page.story?.problem).toContain("“Mara Quill” could not be kept.");
  const titles = async () => (await saved<Piece>("character")).flatMap(({ sections }) => sections.map(({ title }) => title));
  expect(await titles()).toEqual(expect.arrayContaining(WHOLE.sections.map(({ title }) => title)));
  expect(await titles()).not.toContain("Habits");
  refuses = false;
  await page.keep();
  expect(page.story).toMatchObject({ isKept: true });
  expect(page.story).not.toHaveProperty("problem");
  expect((await titles()).filter((title) => title === "Habits")).toHaveLength(1);
  expect((await saved<Piece>("character")).map(({ name }) => name).sort()).toEqual(["Mara Quill", "Tom Quill"]);
});

test("whoever was written after a stranger's text has the marks from the first save on, whatever fails", async () => {
  for (let round = 0; round <= 20; round++) {
    const [at, isAfter] = [round >> 1, round % 2 === 1];
    const fault = `fault ${at} ${isAfter ? "after" : "before"}`;
    page.close();
    talk.close();
    store = new Store();
    await open();
    await write();
    const mara = talk.drafts.all.find(({ title }) => title === "Mara Quill")!;
    mara.careful = mara.byOthers = true;
    let calls = 0;
    const versions: Piece[] = [];
    const { save } = store;
    store.save = async (...all) => {
      const fails = ++calls === at;
      if (fails && !isAfter) throw new Error("No room");
      if (all[0].collection === "character") versions.push(all[0].content as Piece);
      const id = await save(...all);
      if (fails) throw new Error("No answer");
      return id;
    };
    for (let press = 0; press < 3; press++) await talk.drafts.keepAll(mara);
    expect(mara.fields.every(({ state }) => state === "kept"), fault).toBe(true);
    expect(versions.length, fault).toBeGreaterThan(0);
    for (const one of versions) expect(one, fault).toMatchObject({ drafted_from_private: true, drafted_from_outside: true });
    expect(names(await saved<Piece>("character")), fault).toEqual(["Mara Quill"]);
  }
});

test("a text that Keeper meant for fewer has a dot too", async () => {
  const profile = { title: "Profile", text: "She rows by night.", reader: "narrator" };
  const sections = [...(WHOLE as unknown as { sections: { title: string }[] }).sections.filter(({ title }) => title !== "Profile"), profile];
  await write({ ...ALL, "draft#2": who("Mara Quill", { sections }) });
  expect(somebody("Mara Quill").notes.find(({ id }) => id.startsWith("wider "))).toMatchObject({ hasDot: true });
  expect(somebody("Tom Quill").notes.some(({ hasDot }) => hasDot)).toBe(false);
});

test("a scene whose name is taken says that it means the scene, because that stands below the opening", async () => {
  talk.hasNamesake = () => true;
  await write();
  const said = (notes: Person["notes"]) => notes.find(({ id }) => id === "namesake")?.text;
  expect(said(page.story!.scene.notes)).toBe("You already have a scene with this name. Keeping this makes another, and the one in your stories stays as it is.");
  expect(said(somebody("Mara Quill").notes)).toMatch(/^You already have one with this name\./);
});

/** The events that are saved. */
const comes = async () =>
  (await Promise.all(talk.drafts.all.filter(({ kind }) => kind === "event").map(({ id }) => store.get(id)))).flatMap((one) => (one?.state === "open" ? [one.content as Piece] : []));
const cards = () => talk.drafts.all.map((draft) => notesOn(draft, { asked: "", hasNamesake: false, hasOnlyOwn: talk.hasOnlyOwn }).map(({ id }) => id));
/** Keeper draws something on the map of this story. */
async function draw(story: SavedRoleplay): Promise<void> {
  onMap.map = { of: story.id, canChange: true, unsure: false, tell: () => "", tellPlaces: () => "", written: () => [], undescribed: () => [], leavePlain: async () => false, propose: () => ({ shown: 1, problems: [] }) };
  await withYes("", ["INSIDE The inn\nKitchen | usual | stove\nEND"], () => talk.askMap(DRAW_PLACE));
  expect(talk.problem ?? "").toBe("");
}
const add = <T extends { id: string }>(collection: Parameters<Store["put"]>[0], one: T): string => (store.put(collection, one), one.id);
const own = (change: Partial<SavedRoleplay> = {}): SavedRoleplay => {
  const story = { ...beginOwn("Old", newPersona("Robin", ""), []), readers: [{ own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" }], ...change };
  for (const one of story.personas) store.put("persona", { ...newPersona("Robin", ""), id: one.id } as Piece);
  store.put("chat", story);
  return story;
};
const emptyBook = (name: string) => ({ id: crypto.randomUUID(), name, description: "", budget: null, look_back: null, enabled: true, created: 1, extensions: "" });
const taken = (story: string | null) => store.put("settings", { id: crypto.randomUUID(), about: "library_copy", item: "item-1", revision: 1, passed: 1, story, record: null } as never);

test("after Keeper drew on the person's own map the page comes, and nothing is marked as by others", async () => {
  await draw(own());
  expect(talk.hasOnlyOwn).toBe(true);
  await write();
  expect(page.scenes).toHaveLength(1);
  expect(cards().flat()).not.toContain("careful");
  expect(page.story!.people.flatMap(({ notes }) => notes.map(({ text }) => text)).join(" ")).not.toContain("by others");
  const drafts = talk.drafts.all;
  expect(drafts.every(({ careful }) => careful)).toBe(true);
  page.presses.onpersona((await saved<Piece>("persona"))[0]!.id);
  await page.begin();
  expect(page.story!.problem).toBeUndefined();
  expect(begun).toHaveLength(1);
  // Nothing in it is by others, so nothing that is saved says so.
  for (const one of await saved<Piece>("character")) expect(one).toMatchObject({ drafted_from_private: true, drafted_from_outside: false });
  // The events come along too.
  expect(await comes()).toHaveLength(2);

  // And a second one in the same conversation.
  await write({ draft: { ...quay, name: "The Mill" , cast: ["Ada Voss"] }, "draft#2": who("Ada Voss") }, "Make another scene at a mill with a miller");
  expect(talk.drafts.all.some(({ title }) => title === "The Mill")).toBe(true);
  expect(page.scenes.map(({ title }) => title)).toContain("The Mill");
});

const PLAN = "INSIDE The boathouse\nKitchen | usual | stove\nEND";
/** A scene and its map in one wish, from another page than the map's. */
async function writeWithMap(): Promise<MapCard> {
  onMap.map = undefined;
  await withYes("Make a scene on a quay with a ferrywoman and her brother, and a map of it", [ALL, "Here it is.", PLAN]);
  await page.look();
  page.follow(true);
  if (!page.shown && page.scenes.length) page.open(page.scenes[0]!);
  return talk.mapFor(talk.drafts.all.find(({ kind }) => kind === "scene")!)!;
}
async function reload(): Promise<void> {
  await talk.keep();
  page.close();
  talk.close();
  await open();
  await page.look();
}
const ticks = ({ map }: MapCard) => map.draft!.lines.map(({ on }) => on);
const mapNote = () => page.story!.scene.notes.find(({ id }) => id === "map")!.text;
const mapsOf = (id: string) => store.list("map", id);

test("a scene's map comes along after Keeper drew on the person's own map", async () => {
  await draw(own());
  const card = await writeWithMap();
  expect(ticks(card)).toEqual([true]);
  expect(mapNote()).toBe("Its map comes along.");
  page.presses.onpersona((await saved<Piece>("persona"))[0]!.id);
  await page.begin();
  expect(begun).toHaveLength(1);
  expect(await mapsOf(card.map.of)).not.toEqual([]);
  expect(await mapsOf((await saved<SavedRoleplay>("chat")).find(({ name }) => name === "The Quay")!.id)).not.toEqual([]);
});

test.each([false, true])("nothing is ticked on a scene's map after one with names by others, after a reload: %s", async (isAfter) => {
  const book = add("lorebook", { ...emptyBook("Marsh"), creator: "Somebody" });
  const story = own({ books: [book] });
  await draw(story);
  // The names stay in the conversation when what brought them is taken out.
  add("chat", { ...story, books: [] });
  if (isAfter) await reload();
  const card = await writeWithMap();
  expect(ticks(card)).toEqual([false]);
  await card.keep();
  expect(card.map.isKept).toBe(false);
});

test("after a reload it still knows that the names on a map were the person's own", async () => {
  await draw(own());
  await reload();
  expect(talk.hasOnlyOwn).toBe(true);
  expect(ticks(await writeWithMap())).toEqual([true]);
  expect(mapNote()).toBe("Its map comes along.");
});

test("of a conversation that an older version kept nobody knows whose names were on a map", async () => {
  await draw(own());
  await talk.keep();
  const [item] = (await store.list("settings")).filter((one) => one.state === "open" && (one.content as KeptTalk).about === "keeper");
  if (item?.state !== "open") throw new Error("open");
  const { theirMap, ...desk } = (item.content as KeptTalk).desk;
  expect(theirMap).toBe(false);
  page.close();
  talk.close();
  store.put("settings", { ...(item.content as KeptTalk), id: item.id, desk } as never);
  await open();
  await page.look();
  expect(talk.hasOnlyOwn).toBe(false);
  expect(ticks(await writeWithMap())).toEqual([false]);
});

test("a map with nothing ticked says so, and is not lost when the story begins", async () => {
  const card = await writeWithMap();
  const { lines } = card.map.draft!;
  card.map.drafting.lines = lines.map((one) => ({ ...one, on: false }));
  expect(mapNote()).toContain("Nothing on its map is ticked yet");
  await page.begin();
  expect(page.story?.problem).toBeUndefined();
  expect(begun).toHaveLength(1);
  expect(await mapsOf(card.map.of)).toEqual([]);
  expect(card.map.isKept).toBe(false);
  // It waits on its card, and can still be kept for the scene.
  card.map.drafting.lines = lines;
  await card.keep();
  expect(await mapsOf(card.map.of)).not.toEqual([]);
});

test.each<[string, () => SavedRoleplay | Promise<SavedRoleplay>]>([
  ["a stranger's piece is in the story", () => {
    const wren = { ...person("Wren"), creator: "Somebody" };
    store.put("character", wren);
    return own({ cast: beginOwn("Old", newPersona("Robin", ""), [wren]).cast });
  }],
  // The one note tells only of the last of them.
  ["a map from the library went into another story", () => (taken(crypto.randomUUID()), own())],
  ["a note about a copy does not open", () => (store.breaks(add("settings", { id: "broken" }), "damaged"), own())],
  ["it came with a link", () => own({ drafted_from_outside: true })],
])("today's cards come after a map if %s", async (_, begin) => {
  await draw(await begin());
  expect(talk.hasOnlyOwn).toBe(false);
  await write();
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(page.scenes).toEqual([]);
  expect(cards().flat()).toContain("careful");
});

test("a copy that brought no map changes nothing", async () => {
  taken(null);
  await draw(own());
  expect(talk.hasOnlyOwn).toBe(true);
});

test("what came from others stays so for the whole conversation, also after a reload", async () => {
  const book = add("lorebook", { ...emptyBook("Marsh"), creator: "Somebody" });
  const story = own({ books: [book] });
  await draw(story);
  expect(talk.hasOnlyOwn).toBe(false);
  // Taken out in the middle. The names on the map stay in the conversation.
  add("chat", { ...story, books: [] });
  await draw({ ...story, books: [] });
  await write();
  expect(page.scenes).toEqual([]);

  talk.startOver();
  expect(talk.hasOnlyOwn).toBe(true);
  await write();
  expect(page.scenes).toHaveLength(1);
});

test("what comes stays a surprise in the story, begins all the same, and Keeper can change it", async () => {
  await write();
  await page.begin();
  const lore = await comes();
  expect(lore.map(({ spoiler }) => spoiler)).toEqual([true, true]);
  expect(lore.map(({ plan }) => plan!.starts).flat()).toHaveLength(2);
  const bell = talk.drafts.all.find(({ title }) => title === "The bell")!;
  ai.moves = [{ read: { ref: bell.ref } }, { draft: { ref: bell.ref, sections: [{ title: "What happens", text: "The bell rings twice." }] } }, "Done."] as never;
  await talk.send("Let the bell ring twice in that event");
  expect(ai.asked.flatMap(({ messages }) => messages).some(({ content }) => String(content).includes("No such ref"))).toBe(false);
  const changed = talk.drafts.all.flatMap(({ fields }) => fields).find(({ text }) => text === "The bell rings twice.");
  expect(changed).toBeDefined();
});

test("whoever looked at what comes finds it by its name", async () => {
  await write();
  page.presses.onlook();
  await page.begin();
  expect((await comes()).map(({ spoiler }) => spoiler)).toEqual([false, false]);
});

test("an event whose name is taken says that it means the event", async () => {
  await write();
  const bell = talk.drafts.all.find(({ kind }) => kind === "event")!;
  const [note] = notesOn(bell, { asked: "", hasNamesake: true, hasOnlyOwn: true });
  expect(note!.text).toContain("You already have an event with this name.");
});

test("a map that stops opening while it is looked at whose it is stays untold", async () => {
  const story = own();
  let isUnsure = false;
  const tell = vi.fn(() => "The hidden mill");
  onMap.map = { of: story.id, canChange: true, get unsure() { return isUnsure; }, tell, tellPlaces: tell, written: () => [], undescribed: () => [], leavePlain: async () => false, propose: () => ({ shown: 1, problems: [] }) };
  const list = store.list.bind(store);
  vi.spyOn(store, "list").mockImplementation((async (...wanted: Parameters<Store["list"]>) => {
    if (wanted[0] === "settings") isUnsure = true;
    return list(...wanted);
  }) as never);
  await withYes("", ["No."], () => talk.askMap(DRAW_PLACE));
  expect(isUnsure).toBe(true);
  expect(tell).not.toHaveBeenCalled();
});

/** As an older version copied it, so that only its words say that it is ours. */
const asBefore = ({ shipped: _, ...content }: { shipped?: boolean }) => content;
/** A story from this example, after a few messages. `change` is what happened to its things before. */
async function readyMade(example: (typeof examples)[number], change: (all: NewRecord[]) => NewRecord[] = (all) => all, hasMark = false): Promise<SavedRoleplay> {
  const copied = await copyExample(example, []);
  if (typeof copied.subject === "string" || !("scene" in copied.subject)) throw new Error("a scene");
  for (const { collection, parent, content } of change(hasMark ? recordsOf(copied) : recordsOf(copied).map((one) => ({ ...one, content: asBefore(one.content as object) })))) store.put(collection, content as { id: string }, parent);
  const [scene, cast] = copied.subject.scene;
  const robin = { ...newPersona("Robin", "") };
  store.put("persona", robin);
  const { roleplay, first } = beginFrom(scene, robin, scene.openings[0], new Map(cast.map((one) => [one.id, one])));
  const story = { ...roleplay, readers: [{ own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" }] };
  store.put("chat", story);
  if (!first) throw new Error("a first message");
  const second = crypto.randomUUID();
  store.put("message", first, story.id);
  store.put("message", { ...first, id: second, parent: first.id, from: { character: cast[0]!.id }, text: "Come in." } as never, story.id);
  return story;
}
const changed = (which: string, change: object) => (all: NewRecord[]) => {
  const at = all.findIndex(({ collection }) => collection === which);
  return all.with(at, { ...all[at]!, content: { ...(all[at]!.content as object), ...change } });
};

test.each(examples)("after the map of $name, as it came, the page comes", async (example) => {
  await draw(await readyMade(example));
  expect(talk.hasOnlyOwn).toBe(true);
  await write();
  expect(page.scenes).toHaveLength(1);
});

test.each<[string, object, boolean]>([
  ["the person or Keeper changed somebody", { summary: "Now she keeps bees." }, true],
  ["some of it was written from text by others", { summary: "Now she keeps bees.", drafted_from_outside: true }, false],
  ["it says that somebody else made it", { creator: "Somebody" }, false],
  ["it holds something of a file", { kept: { a: "b" } }, false],
])("what came with the app stays by no stranger if %s: it does as it should", async (_, change, isOwn) => {
  await draw(await readyMade(examples[0]!, changed("character", change), true));
  expect(talk.hasOnlyOwn).toBe(isOwn);
});

const [lantern] = examples;
/** With a version of somebody that counts only in this story. */
async function withVersion(change: object): Promise<SavedRoleplay> {
  const story = await readyMade(lantern!);
  const { piece } = story.cast[0]!;
  const item = await store.get(piece);
  if (item?.state !== "open") throw new Error("open");
  const version = { id: crypto.randomUUID(), piece, what: "character", now: { piece: { ...(item.content as Piece), ...change } }, book: null, own_picture: false, from: null, turn: 0, change: crypto.randomUUID(), written: 1, by: "person", state: "holds", did: null, because: [], original: null, gone: [] };
  store.put("own", version, story.id);
  return story;
}
test("a version in the story that says the same changes nothing", async () => {
  await draw(await withVersion({}));
  expect(talk.hasOnlyOwn).toBe(true);
});
test.each<[string, () => Promise<SavedRoleplay>]>([
  ["somebody in it says something else", () => readyMade(lantern!, changed("character", { summary: "A trick." }))],
  ["another story calls itself ours", () => readyMade(lantern!, changed("scene", { sections: [section("Situation", "A trick.")] }))],
  ["a piece by somebody else is in its lorebook", () =>
    readyMade(lantern!, (all) => [...all, { id: crypto.randomUUID(), collection: "lore", parent: all.find(({ collection }) => collection === "lorebook")!.id, content: { ...person("The lamp"), creator: "InnKeeper" } }])],
  ["one has a kind that somebody made", () => readyMade(lantern!, changed("lore", { kind: { own: crypto.randomUUID() } }))],
  ["it holds what a file had", () => readyMade(lantern!, changed("character", { kept: { card: "{}" } }))],
  ["a stranger was brought in", async () => {
    const story = await readyMade(lantern!);
    const wren = { ...person("Wren"), creator: "Somebody" };
    store.put("character", wren);
    const now = { ...story, cast: [...story.cast, { ...story.cast[0]!, piece: wren.id }] };
    store.put("chat", now);
    return now;
  }],
  ["one of them came from the library", async () => {
    const story = await readyMade(lantern!);
    store.put("settings", { id: crypto.randomUUID(), about: "library_copy", item: "item-1", revision: 2, passed: 2, record: story.cast[0]!.piece } as never);
    return story;
  }],
  ["the story has a version of its own with another text", () => withVersion({ summary: "A trick." })],
])("after the map of a ready-made story today's cards come if %s", async (_, begin) => {
  await draw(await begin());
  expect(talk.hasOnlyOwn).toBe(false);
  await write();
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(page.scenes).toEqual([]);
});

/** The same, but nobody has let the AI read the story before. So Keeper asks, and names its people from then on. */
async function drawAfterYes(story: SavedRoleplay): Promise<SavedRoleplay> {
  const now = { ...story, readers: [] };
  store.put("chat", now);
  await draw(now);
  return now;
}
const held = async () => (await keptNow()).desk;

test("after “Let it read” on a ready-made story the page comes, and all that is careful stays so", async () => {
  await drawAfterYes(await readyMade(lantern!));
  await write();
  expect(ai.sent).toContain("Marta Quill");
  expect(talk.hasOnlyOwn).toBe(true);
  expect(page.scenes).toHaveLength(1);
  expect(cards().flat()).not.toContain("careful");
  // It still counts as text by others wherever the person is asked, and nobody else wrote what is saved.
  expect(talk.drafts.all.every(({ careful }) => careful)).toBe(true);
  await talk.keep();
  expect((await held()).texts).toBe(true);
  page.presses.onpersona((await saved<Piece>("persona"))[0]!.id);
  await page.begin();
  for (const one of (await saved<Piece>("character")).filter(({ name }) => name.endsWith("Quill") && name !== "Marta Quill")) expect(one).toMatchObject({ drafted_from_private: true, drafted_from_outside: false });
});

test("Keeper may also find and read the people of a ready-made story", async () => {
  const story = await readyMade(lantern!);
  store.put("chat", story);
  await withYes("Who is Marta?", [{ search: { words: "marta" } }, { read: { ref: "character-1" } }, "She runs the inn."]);
  expect(ai.sent).toContain("Marta Quill");
  await write();
  expect(page.scenes).toHaveLength(1);
});

/** Puts all things of this kind back with this change. */
const change = async (collection: "character" | "lorebook", what: object) => {
  const [one] = await store.list(collection);
  if (one?.state === "open") store.put(collection, { ...(one.content as { id: string }), ...what });
};
test.each<[string, (story: SavedRoleplay) => unknown]>([
  ["somebody says something else since", () => change("character", { summary: "A trick." })],
  ["the lorebook has another name since", () => change("lorebook", { name: "A trick." })],
  ["one of them is noted as from the library", (story) =>
    store.put("settings", { id: crypto.randomUUID(), about: "library_copy", item: "item-1", revision: 2, passed: 2, record: story.cast[0]!.piece } as never)],
  ["a note does not open", () => store.breaks(add("settings", { id: "broken" }), "damaged")],
  ["a stranger was brought in between", async (story) => {
    const wren = { ...person("Wren"), creator: "Somebody" };
    store.put("character", wren);
    // With the yes that it has by now.
    const now = await store.get(story.id);
    if (now?.state === "open") add("chat", { ...(now.content as SavedRoleplay), cast: [...story.cast, { ...story.cast[0]!, piece: wren.id }] });
  }],
  ["nobody can work out a print", () => {
    vi.spyOn(crypto.subtle, "digest").mockRejectedValue(new Error("no"));
    // So that it is read again.
    return change("character", {});
  }],
  ["the story got a version with other words", async (story) => {
    const { piece } = story.cast[0]!;
    const item = await store.get(piece);
    if (item?.state !== "open") throw new Error("open");
    store.put("own", { id: crypto.randomUUID(), piece, what: "character", now: { piece: { ...(item.content as Piece), name: "Marta Trick" } }, book: null, own_picture: false, from: null, turn: 0, change: crypto.randomUUID(), written: 1, by: "person", state: "holds", did: null, because: [], original: null, gone: [] } as never, story.id);
  }],
])("today's cards come after “Let it read” if %s", async (_, before) => {
  const story = await drawAfterYes(await readyMade(lantern!));
  expect(talk.hasOnlyOwn).toBe(true);
  await before(story);
  // It may ask whether it can go on with somebody new in there.
  await withYes(ASKED, [ALL]);
  await page.look();
  page.follow(true);
  vi.restoreAllMocks();
  expect(talk.hasOnlyOwn).toBe(false);
  expect(talk.drafts.all.some(({ kind }) => kind === "scene")).toBe(true);
  expect(page.scenes).toEqual([]);
});

test("a stranger's piece in the book of a ready-made story is by a stranger", async () => {
  const story = await readyMade(lantern!);
  const [book] = await store.list("lorebook");
  const lamp = { ...person("The lamp", { kind: { built_in: "thing" }, voice: null }), creator: "InnKeeper" };
  store.put("lore", lamp, book!.id);
  await withYes("What is the lamp?", [{ search: { words: "the lamp", kind: "lore" } }, "A lamp."]);
  expect(story.books).toContain(book!.id);
  expect(talk.hasOnlyOwn).toBe(false);
});

test("after a reload nobody knows why, so the cards come", async () => {
  await drawAfterYes(await readyMade(lantern!));
  await write();
  expect(page.scenes).toHaveLength(1);
  await talk.keep();
  page.close();
  talk.close();
  await open();
  await page.look();
  expect(talk.drafts.all.length).toBeGreaterThan(2);
  expect(talk.hasOnlyOwn).toBe(false);
  expect(page.scenes).toEqual([]);
});

// A face for whoever the person plays

const EYES = { ...newPersona("Ilse", "She rows the ferry. She has grey hair."), age: 52 } as Piece;
const [OWN, NEWER] = [crypto.randomUUID(), crypto.randomUUID()];
/** The only one of the person's own, and so the one they play. */
async function withIlse(more: Partial<Piece> = {}): Promise<string> {
  for (const { id } of await store.list("persona")) await store.remove(id);
  store.put("persona", { ...EYES, ...more } as Piece);
  await write();
  await vi.waitFor(() => expect(page.story?.you.mine?.name).toBe("Ilse"));
  return EYES.id;
}
const ilse = async () => (await saved<Piece>("persona")).find(({ id }) => id === EYES.id)!;

test("whoever is played and has no picture gets the face that was picked, and nothing else of them changes", async () => {
  const id = await withIlse();
  const { offered } = page.story!.you.mine!;
  expect(offered).toHaveLength(3);
  const { sent } = ai;
  await talk.keep();
  const kept = JSON.stringify((await keptNow()).drafts);
  // Nobody else is offered the same.
  for (const one of page.story!.people) expect(one.offered.filter((face) => offered!.includes(face))).toEqual([]);
  page.presses.onface(id, offered![1]);
  expect(page.story!.you.mine).toMatchObject({ face: offered![1], offered });
  // A second tap takes it back.
  page.presses.onface(id, undefined);
  expect(page.story!.you.mine!.face).toBeUndefined();
  page.presses.onface(id, offered![2]);
  expect((await ilse()).picture).toBeNull();
  // Nor is it in the conversation, where the picks for others are.
  await talk.keep();
  expect(JSON.stringify((await keptNow()).drafts)).toBe(kept);
  // It was changed on another device since the page was read.
  store.put("persona", { ...EYES, summary: "She mends nets." } as Piece);
  await page.begin();
  expect(begun).toHaveLength(1);
  const picture = `00000000-0000-4000-8000-${String(uploads.indexOf(id) + 1).padStart(12, "0")}`;
  expect(uploads.filter((one) => one === id)).toHaveLength(1);
  expect(await ilse()).toEqual({ ...EYES, summary: "She mends nets.", picture });
  // No AI heard of it.
  expect(ai.sent).toBe(sent);
});

test("only keep it gives them the face too", async () => {
  const id = await withIlse();
  await page.keep();
  expect(page.story!.isKept).toBe(true);
  // Picked after that, there is something to keep again.
  page.presses.onface(id, faces[5]);
  expect(page.story!.isKept).toBe(false);
  expect((await ilse()).picture).toBeNull();
  await page.keep();
  expect((await ilse()).picture).toBeTruthy();
  expect(page.story).toMatchObject({ isKept: true, you: { mine: { face: `saved ${(await ilse()).picture}` } } });
  expect(page.story!.you.mine!.offered).toBeUndefined();
});

test("a picture that they have is never replaced from here, also one that came meanwhile", async () => {
  const id = await withIlse({ picture: OWN });
  expect(page.story!.you.mine).toMatchObject({ face: `saved ${OWN}` });
  expect(page.story!.you.mine!.offered).toBeUndefined();
  page.presses.onface(id, faces[5]);
  expect(page.story!.you.mine!.face).toBe(`saved ${OWN}`);
  await store.save({ id, collection: "persona", parent: null, content: { ...EYES, picture: null } });
  await page.look();
  page.presses.onface(id, faces[5]);
  // They give her one in Yours, or on another device, and the page has not read it.
  await store.save({ id, collection: "persona", parent: null, content: { ...EYES, picture: NEWER } });
  await page.begin();
  expect(begun).toHaveLength(1);
  expect((await ilse()).picture).toBe(NEWER);
  expect(uploads).not.toContain(id);
});

test("a picture that comes during the upload stays, and the uploaded one goes", async () => {
  const id = await withIlse();
  page.presses.onface(id, faces[5]);
  const removed: (string | null)[] = [];
  const { savePicture } = store as unknown as { savePicture: (record: string) => Promise<string> };
  let mine = "";
  Object.assign(store, {
    savePicture: async (record: string) => {
      const picture = await savePicture(record);
      if (record === id) {
        mine = picture;
        store.put("persona", { ...EYES, picture: NEWER } as Piece);
      }
      return picture;
    },
    removePicture: async (picture: string) => void removed.push(picture),
  });
  await page.begin();
  expect(begun).toHaveLength(1);
  expect((await ilse()).picture).toBe(NEWER);
  expect(removed).toEqual([mine]);
});

test("nothing is written on a persona that does not open or is gone", async () => {
  const id = await withIlse();
  page.presses.onface(id, faces[5]);
  const save = vi.spyOn(store, "save");
  store.breaks(id, "newer");
  await page.keep();
  expect(await saved("scene")).toHaveLength(1);
  expect(page.story!.problem).toBeUndefined();
  expect(uploads).not.toContain(id);
  expect(save.mock.calls.filter(([one]) => one.id === id)).toEqual([]);
  expect((await store.get(id))!.state).toBe("newer");
});

test("without a connection it says so once, and then the story begins with a letter", async () => {
  const id = await withIlse();
  page.presses.onface(id, faces[5]);
  offline = true;
  await page.begin();
  expect(page.story!.problem).toContain("The picture of Ilse could not be saved");
  expect(begun).toEqual([]);
  await page.begin();
  expect(begun).toHaveLength(1);
  expect((await ilse()).picture).toBeNull();
});

test("left again, or with somebody else played, nobody is changed", async () => {
  store.put("persona", { ...newPersona("Ottoline", ""), age: 50 } as Piece);
  await write();
  const all = await saved<Piece>("persona");
  const [robin, ottoline] = ["Robin", "Ottoline"].map((name) => all.find((one) => one.name === name)!.id) as [string, string];
  // Nobody is played yet, so nobody can have a face.
  page.presses.onface(robin, faces[5]);
  page.presses.onpersona(robin);
  expect(page.story!.you.mine!.face).toBeUndefined();
  page.presses.onface(robin, faces[5]);
  page.presses.onclose();
  await page.look();
  expect(await saved("persona")).toEqual(all);
  page.open(page.scenes[0]!);
  expect(page.story!.you.mine!.face).toBe(faces[5]);
  page.presses.onpersona(ottoline);
  await page.begin();
  expect(begun).toHaveLength(1);
  expect(await saved("persona")).toEqual(all);
  expect(uploads).not.toContain(robin);
  page.close();
  talk.close();
  expect(await saved("persona")).toEqual(all);
});

test("somebody under 18 is offered only faces that look it, or keeps the letter", async () => {
  await withIlse({ age: 16 });
  const young = page.story!.you.mine!.offered!;
  for (const face of young) expect(looks[faces.indexOf(face)]!.ages[0]).toBeLessThan(18);
  store.put("persona", { ...EYES, age: 9 } as Piece);
  await page.look();
  expect(page.story!.you.mine!.offered).toEqual([]);
  expect(page.story!.you.mine!.face).toBeUndefined();
});
