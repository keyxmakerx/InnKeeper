import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { AiError } from "../ai";
import { waitingIn } from "../characters/story/scribe";
import { StoryPage } from "../characters/story/page.svelte";
import { openWith } from "../worth/seen.svelte";
import { comesSomeTime, wishFor } from "./encounters";
import Events from "./Events.svelte";
import { addEvents, eventsIn } from "./happens";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const WISH = "A cart runs into the stable.";
const HAND = { kind: "body", who: "Pim", now: "He has lost a finger.", quote: "Pim holds up a hand", was: "He was whole.", lasts: "years" };
const FOAL = { kind: "belongs", who: "The foal", now: "It lives at the inn.", quote: "The foal may stay here", was: "", lasts: "years" };

/** The inn with something that began by itself and in which this was said. */
async function inn(...lines: string[]) {
  const made = await playInn(["Pim holds up a hand and one finger is missing. The foal may stay here."]);
  const { playing, story } = made;
  const change = (to: (now: SavedRoleplay) => SavedRoleplay) => story.trySave([], to);
  await change((now) => ({ ...now, turns: { ...now.turns, most: 1 }, ledger: { ...now.ledger, runs: "off" } }));
  await wishFor(story, WISH, "soon");
  const { id: event } = eventsIn(story).find(comesSomeTime)!;
  const step = (change: "started" | { ended: { outcome: null } }) => addEvents(playing, story.branch.at(-1)!, [{ event, change }]);
  await step("started");
  for (const line of lines) {
    playing.draft = line;
    const sent = playing.send(undefined);
    await vi.advanceTimersByTimeAsync(3000);
    await sent;
    await vi.advanceTimersByTimeAsync(300);
  }
  const ends = async () => {
    await step({ ended: { outcome: null } });
    await playing.memory.read();
  };
  const waiting = () => openWith(story, false);
  return { ...made, event, change, ends, waiting };
}

test("once it is over one request asks what has changed, and that waits for a yes", async () => {
  const { over, stays, story, playing, ends, waiting, who, data } = await inn("I run over to help.");
  expect(over).toEqual([]);
  stays.push([HAND, FOAL, { ...HAND, who: "Marta", now: "She is dead.", quote: "Marta has died in the fire" }]);
  await ends();
  expect(over).toHaveLength(1);
  // Its own words may be for the narrator only.
  expect(over[0]).not.toContain(WISH);
  expect(over[0]).toContain("I run over to help.");
  expect(waiting()).toHaveLength(2);
  const sheet = () => JSON.stringify(story.pieceHere(who.Pim.character));
  expect(sheet()).not.toContain("lost a finger");
  await playing.memory.read();
  expect(over).toHaveLength(1);

  const page = new StoryPage(data, story.id, () => undefined);
  await page.open();
  const asked = waitingIn(page, () => undefined);
  expect(asked.map(({ ask }) => ask)).toEqual([
    "Add “What has changed” to Pim Hallow in this story?",
    "Add The foal to this story?",
  ]);
  expect(asked.flatMap(({ texts }) => texts.map(({ text }) => text)).join()).toContain("It lives at the inn.");
  expect(asked.map(({ note }) => note)).toEqual([
    "Only Pim Hallow and the narrator read it. It stays there until you change it.",
    "Only the narrator reads it, until you change that. It stays until you take it out.",
  ]);
  for (const { id } of asked) await page.answer(id, true);
  await vi.waitFor(() => expect(waitingIn(page, () => undefined)).toEqual([]));
  page.close();
  await vi.waitFor(() => expect(sheet()).toContain("lost a finger"));
  expect(story.books.flatMap(({ pieces }) => pieces).some(({ name }) => name === "The foal")).toBe(true);
});

test("nothing is asked if the person said no in it, or switched it off", async () => {
  const refused = await inn("No. Stop.");
  await refused.ends();
  const off = await inn("I run over to help.");
  await off.change((now) => ({ ...now, tidying: "off" }));
  await off.ends();
  const forgets = await inn("I run over to help.");
  await forgets.change((now) => ({ ...now, memory: { ...now.memory, on: false } }));
  await forgets.ends();
  expect([...refused.over, ...off.over, ...forgets.over]).toEqual([]);
});

test("no service that may not read the story is asked", async () => {
  const { over, ends, change, playing } = await inn("I run over to help.");
  await change((now) => ({ ...now, readers: [] }));
  await ends();
  expect(over).toEqual([]);
  expect(playing.memory.asking).toBeDefined();
  // It waits, and is asked once somebody has allowed it.
  await playing.memory.allow();
  expect(over).toHaveLength(1);
});

test("a model on the user's own computer is asked only by hand", async () => {
  const { over, stays, ends, playing, event, options, model, waiting } = await inn("I run over to help.");
  const target = { own: { base_url: "http://localhost:8080/v1" } } as typeof model.target;
  vi.spyOn(options, "models").mockReturnValue([{ ...model, target }]);
  await ends();
  expect(over).toEqual([]);
  stays.push([HAND]);
  expect(await playing.memory.whatChanged(event)).toBe(1);
  expect(waiting()).toHaveLength(1);
});

test("the switch decides for either kind of model, and nothing is stored before it is touched", async () => {
  const away = await inn("I run over to help.");
  expect(away.playing.memory.asksAfter).toBe(true);
  expect(away.story.saved!.memory).not.toHaveProperty("asks_after");
  await away.change((now) => ({ ...now, memory: { ...now.memory, asks_after: false } }));
  await away.ends();
  expect(away.over).toEqual([]);

  const home = await inn("I run over to help.");
  const target = { own: { base_url: "http://localhost:8080/v1" } } as typeof home.model.target;
  vi.spyOn(home.options, "models").mockReturnValue([{ ...home.model, target }]);
  expect(home.playing.memory.asksAfter).toBe(false);
  await home.change((now) => ({ ...now, memory: { ...now.memory, asks_after: true } }));
  await home.ends();
  expect(home.over).toHaveLength(1);
});

test("the person can ask by hand, and hears what came of it", async () => {
  const { over, stays, ends, playing, event } = await inn("I run over to help.");
  await ends();
  expect(over).toHaveLength(1);
  stays.push(new AiError("unreachable"), [HAND]);
  expect(await playing.memory.whatChanged(event)).toMatch(/\w/);
  const target = document.body.appendChild(document.createElement("div"));
  const page = mount(Events, { target, props: { playing } });
  flushSync();
  const press = (words = "change for good") =>
    flushSync(() => [...target.querySelectorAll("button")].find((one) => one.textContent?.includes(words))!.click());
  press(WISH);
  press();
  await vi.waitFor(() => {
    flushSync();
    expect(target.textContent).toContain("One thing waits for your yes under");
  });
  press();
  await vi.waitFor(() => {
    flushSync();
    expect(target.textContent).toContain("Nothing new that lasts.");
  });
  expect(over).toHaveLength(4);
  await unmount(page);
  target.remove();
});

test("an answer that was cut off is not taken for “nothing has changed”", async () => {
  const { over, stays, ends, playing, event, waiting } = await inn("I run over to help.");
  stays.push('{"changes": [{"kind": "body", "who": "Pim", "now": "He has');
  // By itself it says nothing and does not ask again.
  await ends();
  await playing.memory.read();
  expect(over).toHaveLength(1);
  for (const said of ['{"changes": [{"kind": "body", "who"', "<think>First I look at who", "Nothing, I think.", ""]) {
    stays.push(said);
    expect(await playing.memory.whatChanged(event)).toMatch(/couldn’t be read.*ask again/);
  }
  expect(waiting()).toEqual([]);
  expect(await playing.memory.whatChanged(event)).toBe(0);
});

test("a yes adds its line to the sheet as it is now, and brings nothing back", async () => {
  const { stays, story, ends, who, data } = await inn("I run over to help.");
  const pim = who.Pim.character;
  const mine = (title: string) => ({ id: crypto.randomUUID(), title, text: `${title} as it was.`, reader: "everyone" as const, locked: false, place: null, shows: null, traits: [] });
  const sections = ["Taken out", "Written anew", "Closed"].map(mine);
  await story.changeHere(pim, (now) => ({ ...now, sections: [...now.sections, ...sections] }));
  stays.push([HAND]);
  await ends();
  await story.changeHere(pim, (now) => ({
    ...now,
    spoiler: true,
    sections: now.sections.flatMap((one) =>
      one.title === "Taken out" ? [] : one.title === "Written anew" ? { ...one, text: "New words." } : one.title === "Closed" ? { ...one, reader: "nobody" as const } : one,
    ),
  }));
  const before = story.pieceHere(pim)!;

  const page = new StoryPage(data, story.id, () => undefined);
  await page.open();
  const [asked] = waitingIn(page, () => undefined);
  expect(asked!.texts.map(({ text }) => text).join()).toMatch(/^He has lost a finger\. \(.* there\.\)$/);
  const now = () => {
    const { sections, ...rest } = page.piece(pim)!;
    return { ...rest, sections: sections.map(({ title, text, reader }) => [title, text, reader]) };
  };
  const was = now();
  const line = ["What has changed", asked!.texts[0]!.text, "character"];
  await page.answer(asked!.id, true);
  await vi.waitFor(() => expect(now().sections).toHaveLength(was.sections.length + 1));
  expect(now().sections).toEqual([...was.sections, line]);
  expect(page.piece(pim)).toMatchObject({ spoiler: true, picture: before.picture, name: before.name });

  // The same when it is brought back after a no.
  await page.answer(asked!.id, false);
  await vi.waitFor(() => expect(now().sections).toEqual(was.sections));
  const closed = page.piece(pim)!.sections.find(({ title }) => title === "Closed")!;
  page.editPiece(pim, "sections", { sections: page.piece(pim)!.sections.filter((one) => one !== closed) });
  await page.flush();
  await page.answer(asked!.id, true);
  const left = was.sections.filter(([title]) => title !== "Closed");
  await vi.waitFor(() => expect(now().sections).toEqual([...left, line]));
  page.close();
});

test("nothing about an entry waits once that was taken out", async () => {
  const { stays, story, ends, waiting, data } = await inn("I run over to help.");
  await story.addHere("the stable", { ...eventsIn(story).find(comesSomeTime)!, kind: { built_in: "place" }, name: "The stable", plan: null });
  stays.push([{ ...FOAL, kind: "place", who: "The stable" }]);
  await ends();
  const [asked] = waiting();
  expect(asked).toBeDefined();
  await story.dropOwn(({ piece, state }) => piece === asked!.piece && state === "holds");
  expect(waiting()).toEqual([]);
  const page = new StoryPage(data, story.id, () => undefined);
  await page.open();
  expect(waitingIn(page, () => undefined)).toEqual([]);
  page.close();
});
