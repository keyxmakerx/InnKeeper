// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { Scene } from "../../protocol/Scene";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Draft } from "./drafts.svelte";
import { asksForEvents, eventsIn, isSpokenOf, strangersIn, wantsNoEvents } from "./events";
import { readDrafts } from "./plain";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, section, Store, WHOLE } from "./testing";

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
const begin = () => new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
beforeEach(async () => {
  screen = { name: "start" };
  ai = await PretendAi.start();
  store = new Store();
  talk = begin();
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const SITUATION = { title: "Situation", text: "Fog lies on the quay, and {{user}} waits for the ferry." };
const quay = (more: object = {}) => ({ kind: "scene", name: "The Quay", sections: [SITUATION, ...EVENTS], cast: ["Mara Quill"], ...more });
const mara = (more: object = {}) => ({ kind: "character", name: "Mara Quill", age: 40, line: "Rows the ferry.", ...WHOLE, ...more });
const sceneOf = () => answerOf(talk).drafts.find(({ kind }) => kind === "scene")!;
const piece = async ({ id }: Draft) => ((await store.get(id)) as { content: Piece } | undefined)?.content;
const scene = async ({ id }: Draft) => ((await store.get(id)) as { content: Scene }).content;
/** What was saved, whichever lorebook it is in. */
const lore = async () => (await Promise.all(talk.drafts.all.filter(({ collection }) => collection === "lore").map(piece))).filter(Boolean);
const toolAnswers = () => ai.asked.flatMap(({ messages }) => messages).flatMap(({ role, content }) => (role === "tool" ? [content] : [])).join("\n");

test("a new scene comes with two events, the second after the first, and the app says when", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  expect(ai.asked).toHaveLength(1);
  const draft = sceneOf();
  // They stand on its card, and have none of their own. Nothing of them is in the scene.
  expect(answerOf(talk).drafts.map(({ kind }) => kind).toSorted()).toEqual(["character", "scene"]);
  expect(draft.fields.map(({ title, what }) => title || what)).toEqual(["name", "Situation"]);
  const [bell, boat] = talk.drafts.eventsOn(draft) as [Draft, Draft];
  expect([bell.title, boat.title]).toEqual(["The bell", "The boat"]);
  expect(bell.fields.map(({ reader }) => reader)).toEqual([undefined, "narrator"]);
  expect(await lore()).toEqual([]);

  await talk.drafts.keepAll(draft);
  expect((await piece(bell))!.plan).toMatchObject({ starts: [{ after_messages: { messages: 12 } }], lasts: 14 });
  expect((await piece(boat))!.plan).toMatchObject({ starts: [{ after_event: { event: bell.id, outcome: null } }], lasts: 14 });
  expect((await piece(boat))!.sections).toMatchObject([{ title: "What happens", text: EVENTS[1]!.text, reader: "narrator" }]);
  expect((await scene(draft)).books).toEqual([bell.book]);
  expect(boat.book).toBe(bell.book);
  expect(JSON.stringify(await scene(draft))).not.toContain("bell");
});

test("they can be left out before and after the scene is kept, and come back", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const draft = sceneOf();
  const [bell, boat] = talk.drafts.eventsOn(draft) as [Draft, Draft];
  await talk.drafts.leaveOutEvents(draft);
  await talk.drafts.keepAll(draft);
  expect(await lore()).toEqual([]);

  await talk.drafts.bringEvents(draft);
  expect(await lore()).toHaveLength(2);
  expect((await piece(boat))!.plan!.starts).toEqual([{ after_event: { event: bell.id, outcome: null } }]);
  await talk.drafts.leaveOutEvents(draft);
  expect(await lore()).toEqual([]);
  expect(await store.list("lorebook")).toEqual([]);
  expect((await scene(draft)).books).toEqual([]);
  expect([draft, bell, boat].map(({ problem }) => problem)).toEqual(["", "", ""]);
});

test("if the first one goes alone, the second does not wait for it", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const draft = sceneOf();
  const [bell, boat] = talk.drafts.eventsOn(draft) as [Draft, Draft];
  await talk.drafts.keepAll(draft);
  for (const { id } of bell.fields.toReversed()) await talk.drafts.undo(bell, id);
  expect(await piece(bell)).toBeUndefined();
  expect((await piece(boat))!.plan!.starts).toEqual([{ after_messages: { messages: 12 } }]);
  // What the person changed about it stays with it.
  const now = (await piece(boat))!;
  await store.save({ id: boat.id, collection: "lore", content: { ...now, plan: { ...now.plan!, lasts: 5 } } });
  for (const { id } of boat.fields.toReversed()) await talk.drafts.undo(boat, id);
  expect((await piece(boat))!.plan!.lasts).toBe(5);
});

test("kept the other way round, the second still waits for the first", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const [bell, boat] = talk.drafts.eventsOn(sceneOf()) as [Draft, Draft];
  expect([bell, boat].map((one) => talk.drafts.waitsFor(one))).toEqual(["messages", "event"]);
  await talk.drafts.keepAll(boat);
  expect((await piece(boat))!.plan!.starts).toEqual([{ after_messages: { messages: 12 } }]);
  expect(talk.drafts.waitsFor(boat)).toBe("messages");
  await talk.drafts.keepAll(bell);
  expect((await piece(boat))!.plan!.starts).toEqual([{ after_event: { event: bell.id, outcome: null } }]);
  expect(talk.drafts.waitsFor(boat)).toBe("event");
});

test("a scene without them is asked for them once, and not if the person wants none", async () => {
  ai.moves = [{ draft: quay({ sections: [SITUATION] }), "draft#2": mara() }, { draft: { ref: "draft-1", sections: EVENTS } }, "Here."];
  await talk.send("Make a scene on a quay with a ferrywoman");
  expect(ai.asked.at(-1)!.messages.at(-1)!.content).toContain("“The Quay”, ref draft-1, again with only two sections, titled");
  expect(talk.drafts.eventsOn(sceneOf())).toHaveLength(2);
  expect(ai.asked).toHaveLength(2);

  talk.startOver();
  ai.asked.length = 0;
  ai.moves = [{ draft: quay({ sections: [SITUATION] }), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman, without events");
  expect(ai.asked).toHaveLength(1);
  expect(talk.drafts.all).toHaveLength(2);
});

test("an AI that never writes them is asked twice at most", async () => {
  const again = (line: string) => ({ draft: { ref: "draft-1", line } });
  ai.moves = [{ draft: quay({ sections: [SITUATION] }), "draft#2": mara() }, ...["Fog.", "Mist.", "Rain.", "Snow.", "Hail.", "Wind."].map(again), "Here."];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const asks = ai.asked.at(-1)!.messages.filter(({ content }) => content?.includes("again with only two sections"));
  expect(asks).toHaveLength(2);
  expect(ai.asked.length).toBeLessThanOrEqual(4);
});

test("the second may be written before the first", async () => {
  ai.moves = [{ draft: quay({ sections: [SITUATION, ...EVENTS.toReversed()] }), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  expect(ai.asked).toHaveLength(1);
  expect(talk.drafts.eventsOn(sceneOf()).map(({ title }) => title)).toEqual(["The bell", "The boat"]);
});

test("asked for after the scene was kept, they wait for a press", async () => {
  ai.moves = [{ draft: quay({ sections: [SITUATION] }), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman, without events");
  const draft = sceneOf();
  await talk.drafts.keepAll(draft);
  ai.moves = [{ draft: { ref: draft.ref, sections: EVENTS } }, "Here."];
  await talk.send("Now add events to it");
  expect(talk.drafts.eventsOn(draft)).toHaveLength(2);
  expect(await lore()).toEqual([]);
  await talk.drafts.bringEvents(draft);
  expect(await lore()).toHaveLength(2);
});

test("written again they are the same two, and the person's own words stay", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const draft = sceneOf();
  const [bell] = talk.drafts.eventsOn(draft) as [Draft];
  talk.drafts.change(bell, bell.fields[1]!.id, "MINE");
  ai.moves = [{ draft: { ref: draft.ref, sections: [{ title: "Event 1", text: "A gull lands." }, { title: "Event 2: The boat", text: "The boat sinks." }] } }, "Here."];
  await talk.send("Make it sadder");
  expect(talk.drafts.eventsOn(draft).map((one) => one.fields[1]!.text)).toEqual(["MINE", "The boat sinks."]);
  expect(ai.sent).not.toContain("MINE");
});

test("a scene that is there gets events only if the person asks", async () => {
  const there = { ...((await import("../../engine")).openScene({ id: crypto.randomUUID(), name: "The Inn", narrator: { style: "voices_everyone", instructions: "" } })) };
  store.put("scene", there);
  screen = { name: "change", thing: there.id } as unknown as Screen;
  const change = { ref: "scene-1", sections: [{ title: "Situation", text: "A cold inn." }, ...EVENTS] };
  ai.moves = [{ read: { ref: "scene-1" } }, { draft: change }, "Here."];
  await talk.send("Make this place colder");
  expect(toolAnswers()).toContain("did not ask for any");
  expect(talk.drafts.all.map(({ collection }) => collection)).toEqual(["scene"]);

  ai.moves = [{ draft: { ref: "scene-1", sections: [EVENTS[0]] } }, "Here."];
  await talk.send("Add an event to it");
  const event = answerOf(talk).drafts.find(({ kind }) => kind === "event")!;
  expect(event.title).toBe("The bell");
  expect(await lore()).toEqual([]);
  await talk.drafts.keepAll(event);
  expect((await piece(event))!.plan!.starts).toEqual([{ after_messages: { messages: 12 } }]);
  expect((await scene(event.forScene ? ({ id: event.forScene } as Draft) : event)).books).toEqual([event.book]);
});

test("after a stranger's text they are not kept with the scene", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const draft = sceneOf();
  const [bell] = talk.drafts.eventsOn(draft) as [Draft];
  for (const one of talk.drafts.all) one.careful = one.byOthers = true;
  await talk.drafts.keepAll(draft);
  expect(await piece(bell)).toBeUndefined();
  await talk.drafts.keepAll(bell);
  expect((await piece(bell))!.drafted_from_outside).toBe(true);
});

test("whom an event brings in is asked about once, unless a character reads of them", async () => {
  const falk = [{ title: "Event 1: Early", text: "Officer Marrit Sool comes on board and asks for the papers." }, EVENTS[1]!];
  ai.moves = [{ draft: quay({ sections: [SITUATION, ...falk] }), "draft#2": mara() }, "Here."];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const last = ai.asked.at(-1)!.messages.at(-1)!.content;
  expect(last).toContain("bring in Officer Marrit Sool");
  expect(ai.asked).toHaveLength(2);

  talk.startOver();
  ai.asked.length = 0;
  ai.moves = [{ draft: quay({ sections: [SITUATION, ...falk] }), "draft#2": mara({ sections: [...WHOLE.sections.slice(1), { title: "Profile", text: "Owes Marrit Sool money." }] }) }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  expect(ai.asked).toHaveLength(1);
});

test("of whom the AI knows only the name, it is asked the same whatever stands there", async () => {
  const asked = async (text: string) => {
    talk.startOver();
    for (const one of await store.list("character")) await store.remove(one.id);
    store.put("character", person("Wren", { sections: [section("Past", text, "character")] }));
    store.put("character", person("Osk"));
    ai.moves = [{ search: { words: "", kind: "character" } }, "Two."];
    await talk.send("Which characters do I have?");
    ai.asked.length = 0;
    ai.moves = [{ draft: quay({ sections: [SITUATION, { title: "Event 1: Early", text: "Officer Marrit Sool comes on board." }, EVENTS[1]!], cast: ["Wren"] }) }, "Here."];
    await talk.send("Make a scene on a quay with both of them");
    expect(ai.sent).not.toContain(text);
    return ai.asked.at(-1)!.messages.at(-1)!.content;
  };
  const named = await asked("Owes Marrit Sool money.");
  expect(named).toContain("bring in Officer Marrit Sool");
  expect(await asked("Owes nobody money.")).toBe(named);
});

test("they are still there after the page was closed", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  await talk.keep();
  talk.close();
  talk = begin();
  await talk.loaded;
  const draft = talk.drafts.all.find(({ kind }) => kind === "scene")!;
  expect(talk.drafts.eventsOn(draft).map(({ title }) => title)).toEqual(["The bell", "The boat"]);
  await talk.drafts.keepAll(draft);
  expect(await lore()).toHaveLength(2);
});

test("a model without tools writes them as sections", () => {
  const [draft] = readDrafts("DRAFT scene\nName: The Quay\n## Situation\nFog.\n## Event 1: The bell\nIt rings.\n## Event 2: The boat\nIt drifts in.\nEND").drafts;
  expect(eventsIn(draft!.wanted.sections as never)).toMatchObject({ events: [{ at: 1, title: "The bell", text: "It rings." }, { at: 2, title: "The boat" }], rest: [{ title: "Situation" }] });
});

test.each([
  ["Event 1: The bell", { at: 1, title: "The bell" }],
  ["**Event 2** – “The boat”", { at: 2, title: "The boat" }],
  ["First event", { at: 1, title: "" }],
  ["Ereignis 2: Das Boot", { at: 2, title: "Das Boot" }],
  ["Event: The bell", { title: "The bell" }],
])("“%s” is an event", (title, event) => {
  expect(eventsIn([{ title, text: "It rings." }])).toMatchObject({ events: [event], rest: [] });
});
test("one section with both is two, and other titles stay", () => {
  expect(eventsIn([{ title: "Events", text: "1. The bell rings.\n2. A boat drifts in." }]).events).toEqual([{ at: 1, title: "", text: "The bell rings." }, { at: 2, title: "", text: "A boat drifts in." }]);
  for (const title of ["Eventide", "Situation", "The main event", "Event hall"]) expect(eventsIn([{ title, text: "x" }]).events, title).toEqual([]);
});

test("a text that only repeats the title is none", () => {
  const events = ["Event 1: The bell", "The bell", "**Event 1: The bell**", " "].map((text) => eventsIn([{ title: "Event 1: The bell", text }]).events);
  expect(events).toEqual([[], [], [], []]);
  const text = (words: string) => eventsIn([{ title: "Event 1: The bell", text: words }]).events[0]!.text;
  for (const one of ["Event 1: The bell: It rings.", "The bell. It rings.", "**The bell**\nIt rings.", "Event 1: It rings.", "It rings."]) expect(text(one)).toBe("It rings.");
  expect(text("The bell rings.")).toBe("The bell rings.");
});

test("what the person's words say about events", () => {
  for (const one of ["Add an event to it", "Something should happen here", "Schreib zwei Ereignisse"]) expect(asksForEvents(one), one).toBe(true);
  for (const one of ["Make it colder", "Give Mara a scar"]) expect(asksForEvents(one), one).toBe(false);
  for (const one of ["a scene without events", "no events please", "I don't want any events", "ohne Ereignisse"]) expect(wantsNoEvents(one), one).toBe(true);
  expect(wantsNoEvents("a scene with events")).toBe(false);
  expect(isSpokenOf("The Storm", "a hut and a storm")).toBe(true);
  expect(isSpokenOf("The Toll Boat", "a hut and a storm")).toBe(false);
});

test("whom an event brings in", () => {
  expect(strangersIn("Mr Falk from the company walks in. The Rex is quiet.", "Nell owns the cinema.")).toEqual(["Mr Falk"]);
  expect(strangersIn("Mr Falk from the company walks in.", "Nell sells to a man called Falk.")).toEqual([]);
  expect(strangersIn("A crate falls. Nell Avery's hand shakes.", "Nell Avery")).toEqual([]);
  expect(strangersIn("Then the bell rings, and {{user}} hears it.", "")).toEqual([]);
});

test("if only the answer to the first saving is lost, the next try uses the same lorebook", async () => {
  for (const isAfter of [true, false]) {
    talk.startOver();
    store = new Store();
    talk.close();
    talk = begin();
    ai.moves = [{ draft: quay(), "draft#2": mara() }];
    await talk.send("Make a scene on a quay with a ferrywoman");
    const draft = sceneOf();
    const [bell, boat] = talk.drafts.eventsOn(draft) as [Draft, Draft];
    const { saveAll } = store;
    store.saveAll = async (all) => {
      store.saveAll = saveAll;
      if (isAfter) await saveAll.call(store, all);
      throw new Error("No room");
    };
    await talk.drafts.keepNew(bell);
    expect(bell.exists).toBe(false);
    // The other one first, which goes into the same.
    await talk.drafts.keepAll(boat);
    await talk.drafts.keepAll(bell);
    await talk.drafts.keepAll(draft);
    expect(await store.list("lorebook")).toHaveLength(1);
    expect((await scene(draft)).books).toEqual([bell.book]);
    expect(await store.list("lore", bell.book!)).toHaveLength(2);
  }
});

test("Keeper finds its own surprises after “Start over”, and those of nobody else", async () => {
  ai.moves = [{ draft: quay(), "draft#2": mara() }];
  await talk.send("Make a scene on a quay with a ferrywoman");
  const draft = sceneOf();
  const [bell, boat] = talk.drafts.eventsOn(draft) as [Draft, Draft];
  await talk.drafts.keepAll(draft);
  await store.save({ collection: "lore", parent: bell.book!, content: { ...(await piece(bell))!, id: crypto.randomUUID(), name: "The bellows" } });
  expect((await piece(boat))!.spoiler).toBe(true);
  talk.startOver();
  const found = async () => {
    ai.moves = [{ search: { words: "", kind: "lore" } }, "Here."];
    await talk.send("Which events do I have?");
    return toolAnswers();
  };
  const told = await found();
  expect(told).toContain("The bell\"");
  expect(told).toContain("The boat");
  expect(told).not.toContain("bellows");
  // It hears that they are covered, and the screen names neither.
  expect(told.match(/say nothing about them/g)).toHaveLength(2);
  const shown = () => answerOf(talk).found.map(({ thing }) => talk.drafts.nameOf(thing));
  expect(shown()).toEqual(["A surprise (1)", "A surprise (2)"]);
  // The number would tell it how many others there are, so it hears none.
  const second = answerOf(talk).found[1]!.thing;
  ai.asked.length = 0;
  ai.moves = ["Thank you."];
  await talk.handOver(second);
  expect(JSON.stringify(ai.asked)).toContain("You may read “A surprise” now.");
  expect(JSON.stringify(ai.asked)).not.toContain("A surprise (");
  ai.asked.length = 0;
  ai.moves = [{ read: { ref: "lore-1" } }, { open: { page: "change", ref: "lore-1" } }, "Done."];
  await talk.send("Change the first event");
  expect(toolAnswers()).toContain("say nothing about them");
  expect(answerOf(talk).links.map(({ label }) => label)).toEqual(["Open A surprise (1)"]);

  // Nothing of it is stored, so with a new page they are covered for it too.
  talk.startOver();
  talk.close();
  talk = begin();
  ai.asked.length = 0;
  expect(await found()).not.toMatch(/The b/);
});
