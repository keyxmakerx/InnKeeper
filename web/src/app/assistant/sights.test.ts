// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newPiece, openScene } from "../../engine";
import { firstMap } from "../../engine/map";
import type { Piece } from "../../protocol/Piece";
import type { StoryMap } from "../../protocol/StoryMap";
import { besideCast } from "../chat/begin";
import { playInn } from "../chat/testing";
import { emptyBook } from "../characters/records";
import { loadVault } from "../data/testing";
import { MapPage } from "../map/page.svelte";
import type { Screen } from "../shell/address";
import { saidOfAll } from "./missing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { Things } from "./things";
import { answerOf, modelsOf } from "./testing";

loadVault();

let ai: PretendAi;
let talk: Talk;
beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const place = (name: string, more: Partial<Piece> = {}): Piece => ({ ...newPiece({ built_in: "place" }, []), name, ...more });

/** The inn story, in which everybody goes to one place after another. */
async function inn(stamps: string[], lore: Piece[] = [], said = "Snow falls.") {
  const played = await playInn();
  const { story, data, store, who } = played;
  const all = [who.Marta.character, who.Osric.character, story.saved!.playing];
  const book = story.saved!.books[0]!;
  for (const one of lore) await store.saveAll([{ id: one.id, collection: "lore", parent: book, content: one }]);
  const goTo = async (name: string, known = all) => {
    const message = { ...story.message({ from: "narrator", name: "", text: said, present: { known } }), stamp: { stamp: { time: "Day 1", place: name }, by_hand: false } };
    await story.save([message], (now) => ({ ...now, newest: message.id }));
  };
  for (const name of stamps) await goTo(name);
  const [service] = story.saved!.readers;
  if (!service || !("own" in service)) throw new Error("no service");
  let screen: Screen = { name: "play", story: story.id };
  talk = new Talk({ data, models: modelsOf([ai.choice(service.own)]), has: () => true, screen: () => screen, onsignedout: () => {} });
  const names = async () => {
    await talk.lookAround();
    return talk.undescribed.map(({ name }) => name);
  };
  const map = () => held<StoryMap>(store, firstMap(story.id));
  return { ...played, all, book, goTo, names, map, show: (to: Screen) => (screen = to) };
}
/** What is stored there now. */
const held = <T>(store: { items: ReadonlyMap<string, object> }, id: string) => (store.items.get(id) as { content: T } | undefined)?.content;
const fill = async (answer = true) => {
  let isOver = false;
  const filling = talk.fillIn(talk.undescribed.slice(0, 3)).finally(() => (isOver = true));
  while (!isOver) {
    if (talk.question) talk.reply(answer);
    await new Promise((done) => setTimeout(done, 5));
  }
  await filling;
};
const describes = (name: string, more = {}) => ({ draft: { kind: "place", name, line: "Grey stones under grey sky.", sections: [{ title: "Description", text: "Wind smells of salt." }], ...more } });

test("places with only a name are found without an AI, the newest first and where somebody is before that", async () => {
  const { names, goTo } = await inn(["Old Harbour", "Chandlery"]);
  expect(await names()).toEqual(["Chandlery", "Old Harbour"]);
  await goTo("Old Harbour");
  expect(await names()).toEqual(["Old Harbour", "Chandlery"]);
  expect(saidOfAll(talk.undescribed)).toBe("Old Harbour and Chandlery have no description yet.");
  expect(ai.asked).toHaveLength(0);
});

test("where somebody is heading counts at once, and lore that no message named, but no secret way", async () => {
  const { names, story, who, all, store, book } = await inn([]);
  const cove = place("Seal Cove");
  await store.saveAll([{ id: cove.id, collection: "lore", parent: book, content: cove }]);
  await story.save([], (now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const heads = (whose: string, now: string, secret: boolean) => ({ whose, line: "heading" as const, now, secret, by_hand: true });
  const changes = [heads(who.Osric.character, "Salt House", false), heads(who.Marta.character, "Hollow Tree", true)];
  const message = { ...story.message({ from: "narrator", name: "", text: "Snow falls.", present: { known: all } }), ledger: { read: 0, changes } };
  await story.save([message], (now) => ({ ...now, newest: message.id }));
  expect((await names()).sort()).toEqual(["Salt House", "Seal Cove"]);
});

test("nothing hidden is named, nor what has any text or is somewhere the person never was", async () => {
  const note = place("Chandlery");
  note.sections = note.sections.map((one) => (one.reader === "narrator" ? { ...one, text: "The thief sleeps here." } : one));
  const lore = [place("Silver Mine", { spoiler: true }), note, place("Salt House", { left_empty: ["profile"] }), place("Ropewalk")];
  const { names, goTo, all } = await inn(["Silver Mine", "Chandlery", "Salt House", "Ropewalk"], lore);
  await goTo("Smugglers' Cave", [all[1]!]);
  expect(await names()).toEqual(["Ropewalk"]);
});

test("a press drafts a page for each, and “Keep” puts it where the name was", async () => {
  const ropewalk = place("Ropewalk");
  const { story, names, map, store, data, book } = await inn(["Ropewalk", "Old Harbour"], [ropewalk], "Gulls scream.");
  const page = new MapPage(data, story.id);
  await page.open();
  page.begin();
  page.move({ place: "loose:old harbour" }, [1000, 1200]);
  await page.maps.flush();
  page.close();
  expect(await names()).toEqual(["Old Harbour", "Ropewalk"]);
  const secret = { title: "Secrets", text: "A tunnel.", reader: "narrator" };
  ai.moves = [describes("old harbour", { sections: [{ title: "Looks", text: "Wind smells of salt." }, secret] }), describes("Nowhere"), describes("Ropewalk"), "Done."];
  await fill();
  expect(ai.sent).toContain("Gulls scream.");
  expect(ai.sent).toContain("Places without a page: “Old Harbour”");
  const [draft, other, ...more] = answerOf(talk).drafts;
  expect(more).toEqual([]);
  // One with a page gets its text in this story alone.
  expect(other).toMatchObject({ id: ropewalk.id, only: { id: story.id } });
  expect(other!.fields.map(({ what }) => what)).toEqual(["line", "section"]);
  expect(draft!.fields.map(({ what, title, text }) => [what, title, text])).toEqual([
    ["name", "", "Old Harbour"],
    ["line", "", "Grey stones under grey sky."],
    ["section", "Description", "Wind smells of salt."],
  ]);
  // Both wait on a card now.
  expect(talk.undescribed).toEqual([]);
  await talk.drafts.keepAll(draft!);
  expect(draft!.problem).toBe("");
  const saved = store.items.get(draft!.id)!;
  expect(saved).toMatchObject({ collection: "lore", parent: book, content: { name: "Old Harbour", drafted_from_private: true, spoiler: false } });
  expect(held<Piece>(store, draft!.id)!.usage.words.any).toEqual(["Old Harbour"]);
  expect(map()!.spots).toContainEqual(expect.objectContaining({ place: `piece:${draft!.id}`, at: [1000, 1200] }));
  expect(map()!.spots.map(({ place }) => place)).not.toContain("loose:old harbour");
  await talk.drafts.keepAll(other!);
  expect(held<Piece>(store, ropewalk.id)!.summary).toBe("");
  await expect.poll(async () => talk.sights.map!.undescribed()).toEqual([]);
});

test("“Undo” on the card takes back the texts of a place, and says that the place stays", async () => {
  const { names, store } = await inn(["Old Harbour"]);
  await names();
  ai.moves = [describes("Old Harbour"), "Done."];
  await fill();
  const [draft] = answerOf(talk).drafts;
  await talk.drafts.keepAll(draft!);
  const undo = (what: string) => talk.drafts.undo(draft!, draft!.fields.find((one) => one.what === what)!.id);
  await undo("line");
  await undo("section");
  expect(draft!.problem).toBe("");
  await undo("name");
  expect(draft!.problem).toMatch(/^The name stays, and so does the place on the map\./);
  const page = held<Piece>(store, draft!.id)!;
  expect([page.name, page.summary, ...page.sections.map(({ text }) => text)]).toEqual(["Old Harbour", "", "", ""]);
});

test("a story that the AI may not read is asked about first, and a no sends nothing", async () => {
  const { names, story } = await inn(["Old Harbour"]);
  await story.save([], (now) => ({ ...now, readers: [] }));
  await names();
  await fill(false);
  expect(ai.asked).toHaveLength(0);
  expect(talk.undescribed.map(({ name }) => name)).toEqual(["Old Harbour"]);
});

test("“Leave empty” is remembered for a name and for a page, and “Undo” takes it back", async () => {
  const ropewalk = place("Ropewalk");
  const { names, map, store, story } = await inn(["Ropewalk", "Old Harbour"], [ropewalk]);
  const before = JSON.stringify(held(store, story.id));
  await names();
  await talk.leaveEmpty(talk.undescribed, "here");
  expect(talk.problem).toBe("");
  expect(map()!.plain_left).toEqual(["loose:old harbour"]);
  expect(held<Piece>(store, ropewalk.id)!.left_empty).toEqual(["profile"]);
  expect(JSON.stringify(held(store, story.id))).toBe(before);
  await expect.poll(names).toEqual([]);
  await talk.undoEmpty();
  expect(map()).not.toHaveProperty("plain_left");
  expect(held<Piece>(store, ropewalk.id)).not.toHaveProperty("left_empty");
  await expect.poll(names).toEqual(["Old Harbour", "Ropewalk"]);
  expect(ai.asked).toHaveLength(0);
});

test("a name that the story took back is forgotten with the next change of the map", async () => {
  const { names, map, story, goTo, data } = await inn(["Old Harbour"]);
  await names();
  await talk.leaveEmpty(talk.undescribed);
  expect(map()!.plain_left).toEqual(["loose:old harbour"]);
  // The message that named it is written again, and names another place.
  await story.save([], (now) => ({ ...now, newest: null }));
  await goTo("Chandlery");
  await expect.poll(names).toEqual(["Chandlery"]);
  const page = new MapPage(data, story.id);
  await page.open();
  page.begin();
  page.addPlace();
  page.finish();
  await page.maps.flush();
  page.close();
  expect(map()).not.toHaveProperty("plain_left");
});

test("a scene's map has such places too, and their page goes into its lorebook", async () => {
  const { store, show, names } = await inn([]);
  const book = emptyBook();
  const quay = place("Quay");
  const scene = { ...openScene({ id: crypto.randomUUID(), name: "The Bay", narrator: besideCast() }), books: [book.id] };
  await store.saveAll([
    { id: book.id, collection: "lorebook", parent: null, content: book },
    { id: quay.id, collection: "lore", parent: book.id, content: quay },
    { id: scene.id, collection: "scene", parent: null, content: scene },
    { id: firstMap(scene.id), collection: "map", parent: scene.id, content: { id: firstMap(scene.id), name: "", spots: [{ place: "loose:lighthouse", at: [1000, 1000], floor: "00000000-0000-0000-0000-000000000000" }], thought_of: ["loose:lighthouse"] } },
  ]);
  show({ name: "sceneMap", scene: scene.id });
  await expect.poll(async () => (await names()).sort()).toEqual(["Lighthouse", "Quay"]);
  ai.moves = [describes("Lighthouse"), describes("Quay"), "Done."];
  await fill();
  const [draft] = answerOf(talk).drafts;
  await talk.drafts.keepAll(draft!);
  expect(draft!.problem).toBe("");
  expect(store.items.get(draft!.id)).toMatchObject({ collection: "lore", parent: book.id, content: { name: "Lighthouse" } });
  expect(held<StoryMap>(store, firstMap(scene.id))!.spots.map(({ place }) => place)).toContain(`piece:${draft!.id}`);
});

test("a page that is open asks only for itself", async () => {
  const { names, show, story, who } = await inn(["Old Harbour"]);
  show({ name: "write", story: story.id, piece: who.Marta.character });
  expect(await names()).toEqual([]);
  show({ name: "write", story: story.id });
  expect(await names()).toEqual(["Old Harbour"]);
});

test("where others play, a place is described without what was played", async () => {
  const { names, show, story } = await inn(["Old Harbour"], [], "Gulls scream.");
  const shared = vi.spyOn(Things.prototype, "isShared").mockImplementation(({ id }) => id === story.id);
  try {
    expect(await names()).toEqual([]);
    show({ name: "map", story: story.id });
    expect(await names()).toEqual(["Old Harbour"]);
    ai.moves = [describes("Old Harbour"), "Done."];
    await fill();
    expect(ai.sent).toContain("Places without a page: “Old Harbour”");
    expect(ai.sent).not.toContain("Gulls scream.");
    expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["Old Harbour"]);
  } finally {
    shared.mockRestore();
  }
});

test.each([
  ["all of it is the person's own", {}, false],
  ["another place is by somebody else", { creator: "Somebody" }, true],
])("what is drafted for a place says who may have written what it comes from: %s", async (_, more, byOthers) => {
  const ropewalk = place("Ropewalk");
  const { names, store, story, data } = await inn(["Ropewalk", "Old Harbour"], [ropewalk, place("Mill", { summary: "It turns.", ...more })]);
  // As if the person had written the whole story themselves.
  for (const [id, { collection, parent, content }] of [...store.items] as [string, { collection: "lore"; parent: string | null; content: Piece }][]) {
    if (content.creator === "InnKeeper") await store.saveAll([{ id, collection, parent, content: { ...content, creator: "" } }]);
  }
  expect((await names()).sort()).toEqual(["Old Harbour", "Ropewalk"]);
  ai.moves = [describes("Old Harbour"), describes("Ropewalk"), "Done."];
  await fill();
  expect(talk.hasOnlyOwn).toBe(!byOthers);
  const [draft, other] = answerOf(talk).drafts;
  const marks = { drafted_from_private: true, drafted_from_outside: byOthers };
  await talk.drafts.keepAll(draft!);
  expect(held(store, draft!.id)).toMatchObject(marks);
  // This one's text stays in the story, in its own version of the place.
  await talk.drafts.keepAll(other!);
  const own = (await data.list<{ now: { piece: Piece } }>("own", story.id)).flatMap((one) => (one.state === "open" ? [one.content.now.piece] : []));
  expect(own).toMatchObject([{ name: "Ropewalk", ...marks }]);
});
