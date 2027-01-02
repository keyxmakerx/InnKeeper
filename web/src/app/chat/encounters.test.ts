import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { lengthForEvents } from "../../engine";
import { askForShort } from "../../engine/own";
import type { Section } from "../../protocol/Section";
import type { Speaker } from "../../protocol/Speaker";
import { initSync } from "../../wasm/inn_wasm";
import { Things } from "../assistant/things";
import { comesSomeTime, isOnlyHere, nameFor, takeOut, titleOf, WHEN, whenOf, wishFor } from "./encounters";
import Events from "./Events.svelte";
import { addEvents, eventsIn, eventsOf, rememberEvents, rememberSecrets, secretOf, secretsIn, toldIn, waitsFor, whatHappened } from "./happens";
import { moved } from "./groups";
import { sceneOf, storyOf } from "./scene";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
type Inn = Awaited<ReturnType<typeof playInn>>;
const WISH = "A pedlar with a brass telescope asks for a bed.";
const wishes = ({ story }: Inn) => eventsIn(story).filter(comesSomeTime);
async function say({ playing }: Inn, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(2000);
  await sent;
  await later(200);
}

test("a wish is an event of this story alone, with the person's own words", async () => {
  const inn = await playInn();
  const before = new Set(inn.store.items.keys());
  await wishFor(inn.story, `  ${WISH} `, "soon");
  const [wish] = wishes(inn);
  expect(wish).toMatchObject({ name: WISH, spoiler: false, usage: { always: false } });
  expect(wish!.sections.map(({ text, reader }) => [text, reader])).toEqual([[WISH, "narrator"]]);
  const since = lengthForEvents(storyOf(inn.story.moment(inn.story.saved!.newest)!, 0));
  expect(since).toBeGreaterThan(0);
  expect(wish!.plan).toEqual({
    starts: [{ sometime: { since, from: 10, until: 25 } }],
    lasts: 14,
    outcomes: [],
    again: "never",
  });
  expect(whenOf(wish!)).toBe("soon");
  const made = [...inn.store.items.values()].filter(({ id }) => !before.has(id));
  expect(made.map(({ collection, parent }) => [collection, parent])).toEqual([["own", inn.story.id]]);
  // It was wished for in the story as a whole, so going back does not lose it.
  await inn.story.rewind(inn.story.branch[0]!.id);
  expect(wishes(inn)).toHaveLength(1);
});

test("without a narrator whoever speaks may read a wish", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: "none" } }));
  await wishFor(inn.story, WISH, "some");
  expect(wishes(inn)[0]!.sections[0]!.reader).toBe("everyone");
});

test("nothing but spaces is no wish", async () => {
  const inn = await playInn();
  await wishFor(inn.story, "  \n ", "some");
  expect(wishes(inn)).toEqual([]);
});

test("a wish typed over several lines is kept as one", async () => {
  const inn = await playInn();
  await wishFor(inn.story, "Somebody turns up.\n\n They want\tmoney. ", "some");
  expect(wishes(inn)[0]!.sections.map(({ text }) => text)).toEqual(["Somebody turns up. They want money."]);
});

test("the name is short and ends with a whole word", () => {
  expect(nameFor(" Somebody\n turns up. ")).toBe("Somebody turns up.");
  const name = nameFor("An old friend of my father turns up at the door and wants to be paid back.");
  expect(name).toBe("An old friend of my father turns up at the door and wants…");
  expect(nameFor("x".repeat(80))).toBe(`${"x".repeat(60)}…`);
});

test("no AI is told of a wish that waits, and the narrator is once it begins", async () => {
  const inn = await playInn(Array.from({ length: 60 }, () => "Hm.\n[Next: Sam]"));
  await inn.direct({ marks: false });
  await wishFor(inn.story, WISH, "soon");
  // Its words come up in the talk, which brings in other lore.
  await say(inn, "Is there a bed for a guest?");
  await say(inn, "Who is at the door?");
  const stories = () => inn.story.moment(inn.story.saved!.newest)!;
  const told = () =>
    JSON.stringify([inn.asked, inn.read, inn.remembering, inn.noticing, inn.directing, inn.loreAsked, inn.questions]);
  expect(inn.asked.length).toBeGreaterThan(0);
  expect(inn.directing.length).toBeGreaterThan(0);
  expect(told()).not.toMatch(/pedlar|telescope/);
  for (const voice of ["narrator", "outside", inn.who.Marta] as const) {
    expect(JSON.stringify(sceneOf(stories(), voice, 1))).not.toMatch(/pedlar|telescope/);
  }
  // The Scribe shortens what is long and used.
  expect(JSON.stringify(askForShort(storyOf(stories(), 0), [...inn.story.own]) ?? null)).not.toMatch(/pedlar/);
  // Keeper finds nothing of it, in no list.
  const things = new Things(inn.data, () => undefined);
  await things.ready();
  expect(things.list().length).toBeGreaterThan(0);
  expect(JSON.stringify(things.list())).not.toMatch(/pedlar|telescope/);

  const begun = () => inn.story.branch.some(({ events }) => events.some(({ event }) => event === wishes(inn)[0]!.id));
  for (let n = 0; n < 45 && !begun(); n++) {
    expect(told()).not.toMatch(/pedlar|telescope/);
    await say(inn, "Hm.");
  }
  expect(begun()).toBe(true);
  // Not even now does the chat say that it was this.
  expect(inn.story.branch.map((one) => whatHappened(inn.story, one)).filter(Boolean)).toEqual([]);
  await say(inn, "Hm.");
  expect(JSON.stringify(sceneOf(stories(), "narrator", 1))).toContain(WISH);
  expect(JSON.stringify(sceneOf(stories(), inn.who.Marta, 1))).not.toContain(WISH);
});

test("one is written, taken out and brought back on the page", async () => {
  const inn = await playInn();
  const target = document.createElement("div");
  document.body.append(target);
  const page = mount(Events, { target, props: { playing: inn.playing } });
  const settle = async () => {
    flushSync();
    await later(50);
    await vi.waitFor(() => expect(target.querySelector("[aria-busy=true]")).toBeNull());
    flushSync();
  };
  const button = (label: string) => [...target.querySelectorAll("button")].find((one) => one.textContent?.includes(label));
  const press = async (label: string) => {
    button(label)!.click();
    await settle();
  };
  const isThere = (yes: boolean) => vi.waitFor(() => expect(wishes(inn)).toHaveLength(yes ? 1 : 0));
  try {
    flushSync();
    expect(button("Leave it to the story")!.disabled).toBe(true);
    const box = target.querySelector("textarea")!;
    box.value = WISH;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(target.textContent).toContain("between 25 and 80 messages from now");
    await press("Leave it to the story");
    await isThere(true);
    await settle();
    expect(box.value).toBe("");
    expect(target.textContent).toContain(WISH);
    expect(target.textContent).toContain("Comes by itself, some time");
    expect(target.textContent).toContain("It waits now");

    const [first] = wishes(inn);
    expect(isOnlyHere(inn.story, first!)).toBe(true);
    await press(WISH);
    await press("Take it out");
    await isThere(false);
    await settle();
    expect(target.textContent).not.toContain("It waits now");
    await press("Undo");
    await isThere(true);
    expect(wishes(inn)[0]!.plan).toEqual(first!.plan);

    // Once it runs there is nothing left to take out.
    await settle();
    if (!button("Begin now")) await press(WISH);
    await press("Begin now");
    await vi.waitFor(() => { flushSync(); expect(target.textContent).toContain("Happening now"); });
    expect(button("Take it out")).toBeUndefined();
  } finally {
    await unmount(page);
    target.remove();
  }
});

test("it says who knows a secret, also without a narrator", async () => {
  const { playing, story, who } = await playInn();
  const target = document.createElement("div");
  const page = mount(Events, { target, props: { playing } });
  try {
    flushSync();
    const select = target.querySelector("select")!;
    select.value = who.Osric.character;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    expect(target.textContent).toContain("only Osric Vane and the narrator know it");
    await story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: "none" } }));
    flushSync();
    expect(target.textContent).toContain("only Osric Vane knows it");
  } finally {
    await unmount(page);
  }
});

test("only a wish of this story can be taken out", async () => {
  const inn = await playInn();
  for (const piece of eventsIn(inn.story)) expect(isOnlyHere(inn.story, piece)).toBe(false);
  await wishFor(inn.story, WISH, "later");
  const [wish] = wishes(inn);
  expect(whenOf(wish!)).toBe("later");
  expect(WHEN.later.from).toBe(80);
  const back = await takeOut(inn.story, wish!);
  expect(wishes(inn)).toEqual([]);
  await back();
  expect(wishes(inn)).toHaveLength(1);
});

/** Has somebody say this next, without asking an AI. */
async function add({ story, playing }: Inn, from: Speaker, text = "A rider calls out who he is.") {
  const message = story.message({ from, name: "", text });
  await story.trySave([message], (now) => ({ ...now, newest: message.id }));
  await rememberSecrets(playing, message.id);
  return message.id;
}
const begin = ({ playing, story }: Inn, event: string) =>
  addEvents(playing, story.branch.at(-1)!, [{ event, change: "started" }]);
const rememberedOf = ({ playing }: Inn, event: string) =>
  playing.memory.shown().flatMap(({ versions }) => versions).filter((one) => !one.undone && one.wording.pieces.includes(event));
const secretsOf = ({ story, playing }: Inn, piece: string) =>
  secretsIn(piece, eventsIn(story), toldIn(story.moment(story.saved!.newest)!), playing.memory.shown());

const SECRET = "Osric is really the lost duke of Fennel Hill.";

test("a secret is known to nobody else before it comes out, and then to those who were there", async () => {
  const inn = await playInn(Array.from({ length: 60 }, () => "Hm.\n[Next: Sam]"));
  const { story, who } = inn;
  await inn.direct({ marks: false });
  // Pim leaves before it comes out.
  await story.trySave([], (now) => ({ ...now, cast: now.cast.map((one) => (one.piece === who.Pim.character ? { ...one, place: "away" as const } : one)) }));
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const [event] = wishes(inn);
  const { piece, section } = event!.plan!.reveals!;
  expect(piece).toBe(who.Osric.character);
  expect(story.pieces.get(piece)!.sections.find(({ id }) => id === section)).toMatchObject({ text: SECRET, reader: "character" });

  const reads = (voice: Parameters<typeof sceneOf>[1]) =>
    JSON.stringify(sceneOf(story.moment(story.saved!.newest)!, voice, 1)).includes("duke of Fennel");
  const memories = () => JSON.stringify([...inn.store.items.values()].filter(({ collection }) => collection === "memory"));
  await say(inn, "Good evening.");
  expect([reads("narrator"), reads(who.Osric), reads(who.Marta), reads(who.Pim)]).toEqual([true, true, false, false]);
  expect(memories()).not.toContain("duke");
  expect(secretsOf(inn, piece)).toEqual([{ section }]);
  expect(secretsIn(piece, [{ ...event!, spoiler: true }], {}, [])).toEqual([]);

  const begun = () => story.branch.find(({ events }) => events.some((one) => one.event === event!.id && one.change === "started"));
  for (let n = 0; n < 45 && !begun(); n++) await say(inn, "Hm.");
  // The narrator tells it: at once if it began with the person's message, or else next.
  if (!memories().includes(SECRET)) await say(inn, "Hm.");
  expect(story.branch.filter(({ from }) => from === "narrator")).not.toHaveLength(0);
  await vi.waitFor(() => expect(memories()).toContain(SECRET));
  // The section keeps its reader. Who was there knows it as something to remember.
  expect([reads(who.Marta), reads(who.Pim)]).toEqual([false, false]);
  const kept = [...inn.store.items.values()].filter(({ collection }) => collection === "memory");
  const knowing = kept.map((one) => JSON.stringify(one)).filter((one) => one.includes(SECRET));
  expect(knowing).toHaveLength(1);
  expect(knowing[0]).toContain(who.Marta.character);
  expect(knowing[0]).toContain(story.saved!.playing);
  expect(knowing[0]).not.toContain(who.Pim.character);
  expect(secretsOf(inn, piece)).toEqual([{ section, knows: { only: expect.arrayContaining([who.Marta.character, who.Osric.character]) } }]);
});

test("a secret that is taken out is hidden by nobody any more, and undo brings it back", async () => {
  const inn = await playInn();
  const { story, who } = inn;
  const osric = () => JSON.stringify(story.pieces.get(who.Osric.character)!.sections);
  await wishFor(story, SECRET, "later", who.Osric.character);
  expect(osric()).toContain(SECRET);
  const back = await takeOut(story, wishes(inn)[0]!);
  expect(osric()).not.toContain(SECRET);
  await back();
  expect(osric()).toContain(SECRET);
  const [again] = wishes(inn);
  expect(osric()).toContain(again!.plan!.reveals!.section);
  expect(titleOf(again!)).toBe(SECRET);
  expect([...inn.store.items.values()].filter((one) => JSON.stringify(one).includes("duke of Fennel"))).toHaveLength(1);
});

test("without a narrator nobody is told of a secret by its event", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: "none" } }));
  await wishFor(inn.story, SECRET, "some", inn.who.Marta.character);
  expect(wishes(inn)[0]!.sections[0]!.reader).toBe("narrator");
});

test("whoever left before a secret comes out does not learn it", async () => {
  const inn = await playInn(["Hm.\n[Next: Sam]"]);
  const { story, who } = inn;
  await inn.direct({ marks: false });
  await wishFor(story, SECRET, "soon", who.Osric.character);
  await say(inn, "Good evening.");
  const send = (whom: string, place: "away" | "stage") =>
    story.trySave([], (now) => ({ ...now, cast: now.cast.map((one) => (one.piece === whom ? { ...one, place } : one)) }));
  const [event] = wishes(inn);
  // Not without the one whose it is, either.
  await send(who.Osric.character, "away");
  expect(waitsFor(story, wishes(inn)[0]!)).toBe(who.Osric.character);
  expect(await begin(inn, event!.id)).toBe(false);
  await send(who.Osric.character, "stage");
  expect(waitsFor(story, wishes(inn)[0]!)).toBeUndefined();
  expect(await begin(inn, event!.id)).toBe(true);
  // Pim heard it begin, and not what was told.
  await send(who.Pim.character, "away");
  await add(inn, "narrator");
  const kept = () => JSON.stringify([...inn.store.items.values()].filter(({ collection }) => collection === "memory"));
  await vi.waitFor(() => expect(kept()).toContain(SECRET));
  expect(kept()).toContain(who.Marta.character);
  expect(kept()).not.toContain(who.Pim.character);
});

test("a secret is remembered only with the message that tells it, and goes with it", async () => {
  const inn = await playInn();
  const { story, who } = inn;
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const id = wishes(inn)[0]!.id;
  expect(await begin(inn, id)).toBe(true);
  expect(secretsOf(inn, who.Osric.character)[0]!.knows).toBeUndefined();
  // The narrator tells it, so what anybody else says does not.
  await add(inn, { character: who.Marta.character }, "Hm.");
  await add(inn, { character: who.Osric.character }, "Hm.");
  expect(rememberedOf(inn, id)).toHaveLength(0);
  // What comes right after a no is only about that.
  await add(inn, { persona: story.saved!.playing }, "No. Stop.");
  await add(inn, "narrator", "The room is quiet.");
  expect(rememberedOf(inn, id)).toHaveLength(0);
  await add(inn, { persona: story.saved!.playing }, "I sit down by the fire.");
  const before = story.saved!.newest!;
  const telling = await add(inn, "narrator");
  expect(rememberedOf(inn, id)).toHaveLength(1);
  await add(inn, "narrator", "Rain falls on the roof.");
  await rememberSecrets(inn.playing, telling);
  expect(rememberedOf(inn, id)).toHaveLength(1);
  await story.rewind(before);
  expect(rememberedOf(inn, id)).toHaveLength(0);
  expect(secretsOf(inn, who.Osric.character)[0]!.knows).toBeUndefined();
});

test("a secret that the person has deleted does not come back with its message", async () => {
  const inn = await playInn();
  const { story, who, playing } = inn;
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const id = wishes(inn)[0]!.id;
  expect(await begin(inn, id)).toBe(true);
  const telling = await add(inn, "narrator");
  const [known] = playing.memory.shown().filter(({ versions }) => versions.some(({ wording }) => wording.pieces.includes(id)));
  await playing.memory.act({ type: "delete", memory: known!.id });
  expect(rememberedOf(inn, id)).toHaveLength(0);
  // Such as when the reply is written on, or the event is ended by hand.
  await rememberEvents(playing, telling, []);
  expect(await addEvents(playing, story.find(telling)!, [{ event: id, change: { ended: { outcome: null } } }])).toBe(true);
  expect(rememberedOf(inn, id)).toHaveLength(0);
});

test("how an event ended does not stand in for the secret that came out with it", async () => {
  const inn = await playInn();
  const { story, who, playing } = inn;
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const event = wishes(inn)[0]!;
  const outcome = crypto.randomUUID();
  const outcomes = [{ id: outcome, point: "The hall cheers", fact: "The hall cheered for him.", watched: false, unnoticed: false }];
  await story.changeHere(event.id, (now) => ({ ...now, plan: { ...now.plan!, outcomes } }));
  expect(await begin(inn, event.id)).toBe(true);
  const changes = [{ event: event.id, change: { ended: { outcome } } }];
  const told = { ...story.message({ from: "narrator", name: "", text: "A rider calls it out." }), events: changes };
  await story.trySave([told], (now) => ({ ...now, newest: told.id }));
  await rememberEvents(playing, told.id, changes);
  await rememberSecrets(playing, told.id);
  expect(rememberedOf(inn, event.id).map(({ wording }) => wording.text).sort()).toEqual([SECRET, "The hall cheered for him."]);
});

test("a secret that is over does not offer to begin again", async () => {
  const inn = await playInn();
  await wishFor(inn.story, SECRET, "soon", inn.who.Osric.character);
  const id = wishes(inn)[0]!.id;
  const target = document.createElement("div");
  const page = mount(Events, { target, props: { playing: inn.playing } });
  const offers = () => {
    flushSync();
    [...target.querySelectorAll("button")].find((one) => one.textContent?.includes(SECRET) && one.getAttribute("aria-expanded") !== "true")?.click();
    flushSync();
    return target.textContent?.includes("Begin now");
  };
  try {
    expect(offers()).toBe(true);
    expect(await begin(inn, id)).toBe(true);
    const end = () => addEvents(inn.playing, inn.story.branch.at(-1)!, [{ event: id, change: { ended: { outcome: null } } }]);
    // Nobody has told it yet.
    await add(inn, { character: inn.who.Marta.character }, "Hm.");
    await end();
    expect(offers()).toBe(true);
    await add(inn, { character: inn.who.Marta.character }, "Hm.");
    expect(await begin(inn, id)).toBe(true);
    await add(inn, "narrator");
    await end();
    expect(offers()).toBe(false);
    expect(target.textContent).toContain("Over");
  } finally {
    await unmount(page);
  }
});

test("a secret that is known since its event began is not remembered twice", async () => {
  const inn = await playInn();
  const { story, who, playing } = inn;
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const event = wishes(inn)[0]!;
  expect(await begin(inn, event.id)).toBe(true);
  // As stories of an earlier version have it.
  const outcome = secretOf(event)!;
  const among = [who.Osric.character, who.Marta.character];
  await playing.memory.act({ type: "event", at: story.branch.length - 1, event: event.id, outcome, lasting: true, among });
  expect(secretsOf(inn, who.Osric.character)[0]!.knows).toBeDefined();
  await add(inn, "narrator");
  expect(rememberedOf(inn, event.id)).toHaveLength(1);
});

test("without a narrator a secret is out once the one whose it is speaks", async () => {
  const inn = await playInn();
  const { story, who } = inn;
  await story.trySave([], (now) => ({ ...now, narrator: { ...now.narrator, style: "none" } }));
  await wishFor(story, SECRET, "soon", who.Osric.character);
  const id = wishes(inn)[0]!.id;
  expect(await begin(inn, id)).toBe(true);
  await add(inn, { character: who.Marta.character }, "Hm.");
  expect(rememberedOf(inn, id)).toHaveLength(0);
  await add(inn, { character: who.Osric.character }, "It is true.");
  expect(rememberedOf(inn, id)).toHaveLength(1);
});

test("whoever goes with the message at which a secret comes out does not learn it", async () => {
  const inn = await playInn();
  const { story, who } = inn;
  await wishFor(story, SECRET, "soon", who.Osric.character);
  // It is due with the next message.
  const event = wishes(inn)[0]!;
  await story.changeHere(event.id, (now) => ({ ...now, plan: { ...now.plan!, starts: [{ after_messages: { messages: 1 } }] } }));
  const moment = story.moment(story.saved!.newest)!;
  const said = { ...story.branch.at(-1)!, id: crypto.randomUUID(), present: story.present };
  const after = (gone: string) => moved(story.saved!, null, { enters: null, leaves: [gone] });
  const starts = (gone: string) => eventsOf(moment, said, [], after(gone)).some((one) => one.event === event.id);
  expect(starts(who.Pim.character)).toBe(true);
  expect(starts(who.Osric.character)).toBe(false);
});

test("what no AI may read is not told when a secret comes out", async () => {
  const note = "{{// My own note.}}";
  for (const [changed, told] of [
    [{ text: "My own note.", reader: "nobody" as const }, undefined],
    [{ text: note }, undefined],
    [{ text: `${SECRET}${note}` }, SECRET],
  ] as const) {
    const inn = await playInn();
    const { story, who, playing } = inn;
    await wishFor(story, SECRET, "soon", who.Osric.character);
    const [event] = wishes(inn);
    const { section } = event!.plan!.reveals!;
    await story.changeHere(who.Osric.character, (now) => ({ ...now, sections: now.sections.map((one) => (one.id === section ? { ...one, ...changed } : one)) }));
    expect(await addEvents(playing, story.branch.at(-1)!, [{ event: event!.id, change: "started" }])).toBe(!!told);
    await add(inn, "narrator");
    await later(200);
    const kept = playing.memory.shown().flatMap(({ versions }) => versions.map(({ wording }) => wording));
    expect(kept.filter(({ pieces }) => pieces.includes(event!.id)).map(({ text }) => text)).toEqual(told ? [told] : []);
  }
});

test("an event about a secret has no words of its own, and nothing to say once the secret is closed, empty or gone", async () => {
  const SPY = "He is a spy.";
  for (const [change, now] of [
    [(one: Section) => [{ ...one, text: SPY }], SPY],
    [(one: Section) => [{ ...one, reader: "nobody" as const }], undefined],
    [(one: Section) => [{ ...one, text: "{{// My own note.}}" }], undefined],
    [() => [], undefined],
  ] as const) {
    for (const runs of [false, true]) {
      const inn = await playInn();
      const { story, who, playing } = inn;
      await wishFor(story, SECRET, "soon", who.Osric.character);
      const [event] = wishes(inn);
      // Stored once, with the one whose it is.
      const stored = [...inn.store.items.values()].filter((one) => JSON.stringify(one).includes("duke of Fennel"));
      expect(stored).toHaveLength(1);
      expect(titleOf(event!)).toBe(SECRET);

      const begin = () => addEvents(playing, story.branch.at(-1)!, [{ event: event!.id, change: "started" }]);
      if (runs) expect(await begin()).toBe(true);
      const { section } = event!.plan!.reveals!;
      await story.changeHere(who.Osric.character, (old) => ({ ...old, sections: old.sections.flatMap((one) => (one.id === section ? change(one) : [one])) }));
      if (!runs) expect(await begin()).toBe(now !== undefined);

      const scene = (voice: Parameters<typeof sceneOf>[1]) => sceneOf(story.moment(story.saved!.newest)!, voice, 1);
      const events = (voice: Parameters<typeof sceneOf>[1]) => JSON.stringify([scene(voice).lore, scene(voice).event_begins]);
      for (const voice of ["narrator", "outside", who.Osric, who.Marta] as const) expect(JSON.stringify(scene(voice))).not.toContain("duke of Fennel");
      expect(events("narrator").includes(SPY)).toBe(now !== undefined);
      expect([scene("narrator").event_waits, scene("narrator").lore?.some(({ id }) => id === event!.id)]).toEqual([now !== undefined, now !== undefined]);
    }
  }
});

test("a second try after a lost answer makes no second wish", async () => {
  const inn = await playInn();
  const { story, store, who } = inn;
  for (const [text, whose] of [[WISH], [SECRET, who.Osric.character]] as const) {
    const as = crypto.randomUUID();
    const save = store.saveAll.bind(store);
    // All of it arrives, and the page hears of nothing.
    let left = whose ? 2 : 1;
    const lost = vi.spyOn(store, "saveAll").mockImplementation(async (...asked) => {
      const saved = await save(...asked);
      if (--left === 0) throw new Error("offline");
      return saved;
    });
    await expect(wishFor(story, text, "soon", whose, as)).rejects.toThrow("offline");
    lost.mockRestore();
    await wishFor(story, text, "later", whose, as);
  }
  expect(wishes(inn).map(titleOf).sort()).toEqual([WISH, SECRET].sort());
  expect(wishes(inn).map(whenOf)).toEqual(["later", "later"]);
  const { sections } = story.pieces.get(who.Osric.character)!;
  expect(sections.filter(({ text }) => text === SECRET)).toHaveLength(1);
});

test("a secret whose memory the person deleted or undid does not come back with another event", async () => {
  for (const how of ["delete", "undo"]) {
    const inn = await playInn();
    const { story, who, playing } = inn;
    await wishFor(story, SECRET, "soon", who.Osric.character);
    await wishFor(story, "A cart loses its wheel outside.", "soon");
    const secret = wishes(inn).find(({ plan }) => plan?.reveals)!.id;
    const other = wishes(inn).find(({ id }) => id !== secret)!.id;
    expect(await begin(inn, secret)).toBe(true);
    await add(inn, "narrator");
    expect(rememberedOf(inn, secret)).toHaveLength(1);
    const one = playing.memory.shown().find(({ versions }) => versions.some(({ wording }) => wording.pieces.includes(secret)))!;
    if (how === "delete") await playing.memory.act({ type: "delete", memory: one.id });
    else await playing.memory.act({ type: "undo", memory: one.id, run: one.versions[0]!.run!, undone: true });
    expect(await begin(inn, other)).toBe(true);
    expect(rememberedOf(inn, secret)).toHaveLength(0);
  }
});
