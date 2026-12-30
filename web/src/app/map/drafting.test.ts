import { FIRST_FLOOR } from "../../engine/map";
// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newPiece } from "../../engine";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { readerOf } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { DRAW_PLACE, onMap } from "../assistant/onmap.svelte";
import { PretendAi } from "../assistant/pretendAi";
import { Talk } from "../assistant/talk.svelte";
import { modelsOf } from "../assistant/testing";
import { storyRecords } from "../characters/story/testing";
import { pretendData } from "../chat/testing";
import { loadVault } from "../data/testing";
import { MapDrafting } from "./drafting.svelte";
import { MapPage } from "./page.svelte";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let closing: (() => void)[] = [];
beforeEach(async () => {
  ai = await PretendAi.start();
});
afterEach(() => {
  for (const close of closing) close();
  closing = [];
  onMap.map = undefined;
  ai.stop();
});

/** The inn's story with its map open. The Silver Mine is hidden. */
async function open({ allowed = true, called = "Silver Mine" } = {}) {
  const { data, store } = pretendData();
  const records = await storyRecords();
  const book = records.find(({ collection }) => collection === "lorebook")!.id;
  const mine = { ...newPiece({ built_in: "place" }, []), name: called, spoiler: true };
  const { id, content } = records.at(-1)!;
  const choice: Choice = ai.choice(HOME);
  const readers: ServiceRef[] = allowed ? [readerOf(choice.target)] : [];
  await store.saveAll([
    ...records,
    { id: mine.id, collection: "lore", parent: book, content: mine },
    { id, collection: "chat", content: { ...(content as SavedRoleplay), readers } },
  ]);
  const page = new MapPage(data, id);
  await page.open();
  const drafting = new MapDrafting(page);
  onMap.map = drafting;
  const talk = new Talk({
    data,
    models: modelsOf([choice]),
    has: () => true,
    screen: () => ({ name: "map", story: id }),
    onsignedout: () => {},
  });
  closing.push(() => talk.close(), () => page.close());
  const names = () => page.ground.spots.map(({ place }) => page.nameOf(place)).sort();
  return { page, drafting, talk, names, data, store, story: id };
}
const asks = (talk: Talk) => vi.waitFor(() => expect(talk.question).not.toBeNull());

test("what somebody says shows as a draft, and only their press puts it on the map", async () => {
  const { page, drafting, talk, names } = await open();
  ai.moves = ["MAP\nadd river from the north to the south\nadd place: Old Mill, north of The Lantern Inn\nadd 3 pines\nEND"];
  await talk.askMap("A river, and a mill by it");
  expect(talk.problem).toBe("");
  // One request, without the long rules or the tools of a conversation.
  expect(ai.asked).toHaveLength(1);
  expect(ai.asked[0]!.tools).toBeUndefined();
  expect(ai.asked[0]!.messages).toHaveLength(2);

  expect(drafting.draft?.asked).toBe("A river, and a mill by it");
  expect(drafting.lines.map(({ label, on }) => [label, on])).toEqual([
    ["Add river from the north to the south", true],
    ["Add place: Old Mill, north of The Lantern Inn", true],
    ["Add 3 pines", true],
  ]);
  const mill = drafting.ground.spots.find(({ place }) => drafting.nameOf(place) === "Old Mill")!;
  expect(drafting.proposed[mill.place]).toBe("new");
  expect(names()).toEqual(["Greywether Pass", "The Lantern Inn"]);
  expect(page.maps.all).toEqual([]);

  drafting.lines = drafting.lines.map((one) => ({ ...one, on: one.id !== "2" }));
  expect(drafting.ground.things).toEqual([]);
  drafting.keep();
  expect(drafting.draft).toBeUndefined();
  expect(names()).toEqual(["Greywether Pass", "Old Mill", "The Lantern Inn"]);
  expect(page.ground.things).toEqual([]);
  expect(page.ground.shapes).toHaveLength(1);
  page.undo();
  expect(names()).toEqual(["Greywether Pass", "The Lantern Inn"]);
});

test("its lines for the map are never shown as its words, and an answer in words is", async () => {
  const { talk, drafting } = await open();
  const shown = vi.spyOn(talk as unknown as { update: (change: (now: object) => object) => void }, "update");
  const texts = () => shown.mock.calls.map(([change]) => JSON.stringify(change({ text: "" })));
  ai.moves = ["MAP\nnonsense\nEND", "MAP\nadd river\nEND"];
  await talk.askMap("A river");
  expect(drafting.lines).toHaveLength(1);
  expect(texts().join()).toContain("Look at the map.");
  expect(texts().join()).not.toMatch(/nonsense|add river/);
  drafting.drop();
  ai.moves = ["Where should it go?"];
  await talk.askMap("A river");
  expect(talk.said.at(-1)!.text).toBe("Where should it go?");
});

test("what Keeper named is marked, until the person gives it a name", async () => {
  const { page, talk, drafting } = await open();
  page.addPlace();
  const suggested = () => page.maps.all.flatMap((map) => map.suggested);
  ai.moves = ["MAP\nadd place: Old Mill, north of The Lantern Inn\nadd place: Chapel\nEND"];
  await talk.askMap("A mill and a chapel");
  drafting.keep();
  expect(suggested()).toEqual(["loose:old mill", "loose:chapel"]);
  // One Undo for all of it.
  page.undo();
  expect(suggested()).toEqual([]);
  ai.moves = ["MAP\nadd place: Old Mill, north of The Lantern Inn\nEND"];
  await talk.askMap("A mill");
  drafting.keep();
  await page.rename("loose:old mill", "Black Mill");
  expect(suggested()).toEqual([]);
  // A new name from Keeper is Keeper's, also for a place of the person.
  ai.moves = ["MAP\nrename Black Mill to Windmill\nEND"];
  await talk.askMap("Call it Windmill");
  drafting.keep();
  expect(suggested()).toEqual(["loose:windmill"]);
});

test("throwing a draft away changes nothing, and gives the words back", async () => {
  const { page, drafting, talk } = await open();
  ai.moves = ["MAP\nremove Greywether Pass\nadd floor above: Loft\nEND"];
  await talk.askMap("Take the pass off");
  const gone = page.ground.spots.find(({ place }) => page.nameOf(place) === "Greywether Pass")!;
  expect(drafting.proposed[gone.place]).toBe("gone");
  // It stays in the drawing, so that one sees what would go.
  expect(drafting.ground.spots.map(({ place }) => place)).toContain(gone.place);
  expect(drafting.floor).not.toBe(page.floor);
  expect(drafting.drop()).toBe("Take the pass off");
  expect(drafting.ground).toEqual(page.ground);
  expect(page.maps.all).toEqual([]);
});

test("the AI never hears of a hidden place, a mark or a note, also while they show", async () => {
  const { page, drafting, talk } = await open();
  page.showHidden = true;
  page.begin();
  page.addMarker("danger");
  const marker = page.ground.markers[0]!.id;
  page.look({ marker }, { note: "WHERE THE GOLD IS" });
  expect(page.ground.spots).toHaveLength(3);
  ai.moves = [
    "MAP\nadd place: Silver Mine\nadd bench\nEND",
    "MAP\nadd place: Silver Mine\nEND",
    { map: {} },
    { map: { changes: "add place: Silver Mine\nremove the Silver Mine" } },
    "Done.",
  ];
  await talk.askMap("Add a mine");
  expect(drafting.lines).toHaveLength(1);
  expect(drafting.leftOut).toEqual([expect.stringContaining("“Silver Mine” is hidden")]);
  drafting.drop();
  await talk.askMap("Add a mine");
  expect(drafting.draft).toBeUndefined();
  expect(drafting.leftOut).toHaveLength(1);
  await talk.send("Add the mine");
  const told = ai.asked.map(({ messages }) =>
    messages.filter(({ role }) => role === "system" || role === "tool" || role === "user").map(({ content }) => content).join("\n"),
  );
  expect(told.join("\n")).not.toMatch(/hidden in this story|GOLD|danger/);
  expect(told.slice(0, 2).join("\n")).not.toContain("Silver Mine");
  // Its own words come back only as something that is not on the map.
  expect(JSON.stringify(ai.results)).not.toContain("Silver Mine\\nadd");
});

test("the AI gets the same answer for a hidden name as for a free one", async () => {
  const hidden = await open();
  const free = await open({ called: "Something Else" });
  for (const text of [
    "add 2 rooms: Silver Mine, Silver Mine",
    "add 2 rooms: Silver Mine, Silver Mine\nadd bench in Silver Mine\nadd bench",
    "add place: Silver Mine\nrename Silver Mine to Old Mine",
    "rename Greywether Pass to Silver Mine",
  ]) {
    expect(hidden.drafting.propose(text, "", false), text).toEqual(free.drafting.propose(text, "", false));
    expect(JSON.stringify(hidden.drafting.lines)).not.toMatch(/silver/i);
    hidden.drafting.drop();
    free.drafting.drop();
  }
  const told = hidden.drafting.propose("add 2 rooms: Silver Mine, Silver Mine", "", false);
  expect(told).toEqual({ shown: 0, problems: ["This cannot be done: add 2 rooms: Silver Mine, Silver Mine"] });
  expect(hidden.drafting.leftOut).toEqual([expect.stringContaining("“Silver Mine” is hidden")]);
});

test("a service that may not read the story gets nothing before a press", async () => {
  const { drafting, talk } = await open({ allowed: false });
  let sending = talk.askMap("A river");
  await asks(talk);
  expect(ai.asked).toHaveLength(0);
  talk.reply(false);
  await sending;
  expect(ai.asked).toHaveLength(0);
  expect(talk.problem).toContain("may not read this map");
  expect(drafting.draft).toBeUndefined();

  ai.moves = ["MAP\nadd river\nEND"];
  sending = talk.askMap("A river");
  await asks(talk);
  talk.reply(true);
  await sending;
  expect(drafting.lines).toHaveLength(1);
});

test("an AI without credit gives the words back, and the map stays", async () => {
  const { drafting, talk, names } = await open();
  const before = names();
  ai.moves = [{ status: 402, body: "{}" }, "MAP\nadd river\nEND"];
  expect(await talk.askMap("A river")).toBe("A river");
  expect(talk.problem).toContain("wants to be paid");
  expect(talk.said).toEqual([]);
  expect([drafting.draft, names()]).toEqual([undefined, before]);
  // Paid again, or another one was picked.
  expect(await talk.askMap("A river")).toBeUndefined();
  expect(drafting.lines).toHaveLength(1);
});

/** The story as the host's, with one player who has not agreed to any service. */
function shared(story: string) {
  const people = [{ player: "p1", gone: false, agreed: { services: [] } }];
  const content = { id: "shared", role: "host", chat: story, described: [], wanted: [], people };
  return { id: "shared", collection: "together" as const, content };
}

test("the map of a shared story goes out only after everybody in it agreed", async () => {
  const { store, story, drafting, talk } = await open();
  // The host's own yes to this service is in the story.
  await store.saveAll([shared(story)]);
  const sending = talk.askMap("A river");
  await asks(talk);
  talk.reply(true);
  await sending;
  expect(ai.asked).toHaveLength(0);
  expect(talk.problem).toContain("has to agree first");
  expect(drafting.draft).toBeUndefined();
});

test("somebody who joins during the first answer is asked before a second request", async () => {
  const { store, story, drafting, talk } = await open();
  ai.moves = ["MAP\nadd dragon\nEND", "MAP\nadd river\nEND"];
  ai.meanwhile = async () => void (await store.saveAll([shared(story)]));
  const sending = talk.askMap("A river");
  await asks(talk);
  talk.reply(true);
  await sending;
  expect(ai.asked).toHaveLength(1);
  expect(talk.problem).toContain("has to agree first");
  expect(drafting.draft).toBeUndefined();
});

test("no AI hears of the map while nobody knows what a change of the person's own says", async () => {
  const { store, page, story, drafting, talk } = await open();
  const id = crypto.randomUUID();
  const breaks = async () => {
    store.items.set(id, { id, collection: "own", parent: story, synced: true, state: "damaged" });
    await page.story.open();
  };
  // Even if it stops opening only during the first answer.
  ai.moves = ["MAP\nadd dragon\nEND", "MAP\nadd river\nEND"];
  ai.meanwhile = breaks;
  await talk.askMap("A river");
  expect(ai.asked).toHaveLength(1);
  expect(talk.problem).toContain("does not open");

  await talk.askMap("A river");
  expect(ai.asked).toHaveLength(1);
  expect(talk.problem).toContain("does not open");
  expect(drafting.draft).toBeUndefined();

  ai.moves = [{ map: {} }, "I cannot see it."];
  await talk.send("What is on the map?");
  expect(ai.results[0]).toHaveProperty("problem", "The map cannot be read now. Go on without it.");
  expect(JSON.stringify(ai.asked.slice(1))).not.toContain("Greywether Pass");
});

test("in a conversation it reads the map before it changes it, with a tool", async () => {
  const { drafting, talk } = await open();
  ai.moves = [
    { map: { changes: "add river" } },
    { map: { changes: "add river\nadd dragon\nmove the moon beside The Lantern Inn" } },
    "I drew a river.",
  ];
  await talk.send("Draw a river");
  expect(ai.asked[1]!.messages.at(-1)!.content).toContain("Nothing is drafted");
  expect(ai.asked[1]!.messages.at(-1)!.content).toContain("Greywether Pass");
  expect(ai.results[0]).toHaveProperty("problems", ["Not on the map: dragon", "Not on the map: the moon"]);
  expect(drafting.lines.map(({ label, on }) => [label, on])).toEqual([["Add river", true]]);
});

test("after it read text by others, the person ticks each change", async () => {
  const { drafting, talk } = await open();
  ai.moves = [{ search: { words: "Lantern", kind: "story" } }, "It is this one."];
  await talk.send("Which story is this?");
  const ref = /story-\d+/.exec(ai.sent)![0];
  ai.moves = [{ read: { ref } }, { map: {} }, { map: { changes: "remove The Lantern Inn" } }, "Done."];
  const sending = talk.send("Read it, then tidy the map");
  await vi.waitFor(() => {
    if (talk.question) talk.reply(true);
    expect(talk.busy).toBe(false);
  });
  await sending;
  expect(drafting.lines.map(({ on }) => on)).toEqual([false]);
});

test("a question comes as words, and what cannot be read is asked for once more", async () => {
  const { drafting, talk } = await open();
  ai.moves = ["Which side should it be on?"];
  await talk.askMap("A wood");
  expect(talk.said.at(-1)!.text).toBe("Which side should it be on?");
  expect(drafting.leftOut).toEqual([]);

  ai.moves = ["MAP\nadd dragon\nEND", "MAP\nadd wood, in the west\nEND"];
  await talk.askMap("A wood");
  expect(ai.asked).toHaveLength(3);
  expect(drafting.lines).toHaveLength(1);

  drafting.drop();
  ai.moves = ["MAP\nadd dragon\nEND", "MAP\nadd dragon\nEND"];
  await talk.askMap("A dragon");
  expect(ai.asked).toHaveLength(5);
  expect(talk.problem).toContain("Say it differently");
  expect(drafting.draft).toBeUndefined();
});

test("the tool is there only while a map is open", async () => {
  const { talk } = await open();
  const tools = () => JSON.stringify(ai.asked.at(-1)!.tools);
  await talk.send("Hello");
  expect(tools()).toContain('"name":"map"');
  onMap.map = undefined;
  await talk.send("Hello");
  expect(tools()).not.toContain('"name":"map"');
});

test("the AI hears what the story says of its place, with the map", async () => {
  const { talk, drafting } = await open();
  ai.moves = ["MAP\nadd 2 rooms: Kitchen, Taproom\nEND"];
  await talk.askMap("Draw the place of this story");
  const [rules, asked] = ai.asked[0]!.messages;
  expect(rules!.content).toContain("the word PLAN");
  expect(asked!.content).toMatch(/^What the story says of its place:\n[^]+\n\nThe map now:/);
  // It is the map's own story, so all of the draft can still be kept at once.
  expect(drafting.lines.every(({ on }) => on)).toBe(true);
});

const PLAN = "INSIDE Lantern Inn\nFLOOR Ground floor\nTaproom | large | barrels, a harp\nKitchen | usual | fire\nFLOOR Upper floor\nBlue room | small | chest\nEND";

test("a place is drawn from a plan, in the house that it is about", async () => {
  const { talk, drafting, page, names } = await open();
  const before = { map: page.ground.map, names: names() };
  const saved = page.maps.all.length;
  ai.moves = [PLAN];
  await talk.askMap(DRAW_PLACE);
  const [rules, asked] = ai.asked[0]!.messages;
  expect(rules!.content).toContain("AROUND IT");
  expect(asked!.content).toMatch(/\n\nPlaces that the story knows already:\n- /);
  expect(asked!.content).not.toContain("Silver Mine");
  expect(drafting.leftOut).toEqual(["The map has no picture for: harp."]);
  expect(page.ground.map).not.toBe(before.map);
  const inside = drafting.ground.inside!;
  expect(page.nameOf(inside)).toBe("The Lantern Inn");
  expect(drafting.ground.floors).toHaveLength(2);
  // Where one is, and not on the new floor.
  expect(drafting.floor).toBe(FIRST_FLOOR);
  expect(drafting.ground.shapes.filter(({ ground }) => ground === "room").length).toBeGreaterThan(2);
  // Thrown away, it leads back to where one was.
  expect(drafting.drop()).toBe(DRAW_PLACE);
  expect([page.ground.map, names()]).toEqual([before.map, before.names]);
  expect(page.maps.all).toHaveLength(saved);

  ai.moves = [PLAN];
  await talk.askMap(DRAW_PLACE);
  drafting.keep();
  expect(page.problem).toBeUndefined();
  expect(page.ground.inside).toBe(inside);
  expect(names()).toEqual(expect.arrayContaining(["Blue room", "Kitchen", "Taproom"]));

  // Drawn a second time, there is nothing to add.
  const things = page.ground.things.length;
  ai.moves = [PLAN];
  await talk.askMap(DRAW_PLACE);
  expect(drafting.draft).toBeUndefined();
  expect(talk.said.at(-1)!.text).toBe("All of that is on the map already.");
  expect(page.ground.things).toHaveLength(things);
  page.begin();
  page.undo();
  expect(page.mapIn(inside)).toBeUndefined();
  // And one looks at the map outside again, not at a blank one.
  expect([page.ground.map, names()]).toEqual([before.map, before.names]);
});

test("whoever asks for the whole place in other words gets a plan as well", async () => {
  const { talk, drafting } = await open();
  ai.moves = ["PLAN", "I would rather not.", PLAN];
  await talk.askMap("Make me a map of all of it");
  expect(ai.asked).toHaveLength(3);
  expect(ai.asked[1]!.messages[0]!.content).toContain("AROUND IT");
  expect(ai.asked[1]!.messages).toHaveLength(2);
  expect(drafting.lines.length).toBeGreaterThan(3);
});

test("a village is drawn on the map around the house that is looked at", async () => {
  const { talk, drafting, page } = await open();
  const around = page.ground.map;
  ai.moves = [PLAN];
  await talk.askMap(DRAW_PLACE);
  drafting.keep();
  expect(page.ground.map).not.toBe(around);
  ai.moves = ["OUTSIDE snow\nOld mill | north | windmill\nFrost lake | east | lake\nEND"];
  await talk.askMap(DRAW_PLACE);
  expect(page.ground.map).toBe(around);
  expect(drafting.ground.spots.map(({ place }) => drafting.nameOf(place))).toContain("Old mill");
});

test("the tool gives the form of a plan for a whole place", async () => {
  const { talk } = await open();
  ai.moves = [{ map: { whole: true } }, "There."];
  await talk.send("Draw the inn");
  const told = JSON.stringify(ai.asked[1]!.messages.at(-1));
  expect(told).toContain("AROUND IT");
  expect(told).not.toContain("add road from");
});
