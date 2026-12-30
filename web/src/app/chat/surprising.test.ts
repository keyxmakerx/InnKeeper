import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { AiError, type stream } from "../ai";
import { comesSomeTime, isOnlyHere, whenOf, wishFor } from "./encounters";
import Events from "./Events.svelte";
import { eventsIn } from "./happens";
import { sceneOf } from "./scene";
import { MOST_MADE_UP, surprisingIn, waitingIn } from "./surprising.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const WISH = "A pedlar with a brass telescope asks for a bed.";
const THREE = `1. The lost glove: A courier brings back a red glove that nobody here has lost.
2. A lamp on the pass: Far up on the pass somebody swings a lamp, three times.
3. The wrong bell: The bell in the yard rings, and nobody is standing there.`;

async function inn(...answers: (string | Error)[]) {
  const made = await playInn();
  const chats: Parameters<typeof stream>[1][] = [];
  const pretend: typeof stream = async function* (_target, chat) {
    chats.push(chat);
    await new Promise((next) => setTimeout(next, 10));
    const answer = answers.shift() ?? THREE;
    if (answer instanceof Error) throw answer;
    yield { type: "delta", text: answer };
    yield { type: "done", reason: "stop" };
  };
  Object.assign(made.playing, { stream: pretend });
  const sent = (at = 0) => chats[at]!.messages.map(({ content }) => content).join("\n");
  const surprises = () => eventsIn(made.story).filter((one) => one.spoiler && comesSomeTime(one));
  return { ...made, surprising: surprisingIn(made.playing), chats, sent, surprises };
}

test("three things come with one request, covered, at different times and for this story alone", async () => {
  const { surprising, playing, story, who, chats, sent, surprises } = await inn();
  await wishFor(story, WISH, "later");
  await wishFor(story, "Osric can speak with herons.", "later", who.Osric.character);
  expect(chats).toEqual([]);
  expect(waitingIn(story, playing.momentHere!)).toEqual([]);
  await surprising.press();
  expect([surprising.came, surprising.problem]).toEqual([3, undefined]);
  expect(waitingIn(story, playing.momentHere!)).toHaveLength(3);
  expect(chats).toHaveLength(1);
  expect(chats[0]!.params?.max_tokens).toBe(MOST_MADE_UP);
  // Nothing of what the person wished for goes along. A secret only stands with whose it is.
  expect(sent().match(/herons/g)).toHaveLength(1);
  expect(sent()).not.toMatch(/pedlar|telescope/);
  const order = ["soon", "some", "later"];
  const made = surprises().sort((one, other) => order.indexOf(whenOf(one)!) - order.indexOf(whenOf(other)!));
  expect(made.map(({ name }) => name)).toEqual(["The lost glove", "A lamp on the pass", "The wrong bell"]);
  expect(made.map(whenOf)).toEqual(order);
  expect(made.map(({ sections }) => sections.map(({ reader }) => reader))).toEqual([["narrator"], ["narrator"], ["narrator"]]);
  expect(made.every((piece) => isOnlyHere(story, piece) && piece.drafted_from_private)).toBe(true);

  // Those that wait go along with the next request, so that none comes twice.
  await surprising.press();
  expect(sent(1)).toContain("swings a lamp");
  expect(sent(1)).not.toMatch(/pedlar|telescope/);
  expect([surprising.came, surprises().length]).toEqual([0, 3]);
});

test("where others may have written some of the story, the three are marked like it", async () => {
  const { surprising, playing, surprises } = await inn();
  vi.spyOn(playing, "isByOthers").mockResolvedValue(true);
  await surprising.press();
  expect(surprises().map((piece) => piece.drafted_from_outside)).toEqual([true, true, true]);
  const own = await inn();
  vi.spyOn(own.playing, "isByOthers").mockResolvedValue(false);
  await own.surprising.press();
  expect(own.surprises().map((piece) => piece.drafted_from_outside)).toEqual([false, false, false]);
});

test("nobody in the story is told of a surprise that waits", async () => {
  const { surprising, playing, who } = await inn();
  await surprising.press();
  for (const voice of ["narrator", "outside", who.Marta, who.Osric] as const) {
    expect(JSON.stringify(sceneOf(playing.momentHere!, voice, 1))).not.toMatch(/red glove|swings a lamp|bell in the yard/);
  }
});

test("fewer than three are kept, and none is said so, without another request", async () => {
  const { surprising, chats, surprises } = await inn("The lost glove: A courier brings back a red glove.", "I am not sure what you mean.");
  await surprising.press();
  expect([surprising.came, surprises().length, chats.length]).toEqual([1, 1, 1]);
  await surprising.press();
  expect(surprising.problem).toContain("Nothing usable came back");
  expect([surprising.came, surprises().length, chats.length]).toEqual([0, 1, 2]);
});

test("nothing is asked where others play, or before the person lets the service read the story", async () => {
  const { surprising, options, story, chats } = await inn();
  const shared = vi.spyOn(options, "isShared").mockReturnValue(true);
  expect(surprising.isOffered).toBe(false);
  await surprising.press();
  shared.mockRestore();
  await story.trySave([], (now) => ({ ...now, readers: [] }));
  await surprising.press();
  expect(chats).toEqual([]);
  expect(surprising.asking?.name).toBe("small");
  await surprising.allow();
  expect([surprising.asking, chats.length, surprising.came]).toEqual([undefined, 1, 3]);
});

test("what came is not paid for twice if it could not be saved", async () => {
  const { surprising, store, chats, surprises } = await inn();
  const save = store.saveAll.bind(store);
  let saved = 0;
  // The second one arrives, and its answer gets lost.
  const lost = vi.spyOn(store, "saveAll").mockImplementation(async (drafts) => {
    const ids = await save(drafts);
    if (++saved === 2) throw new Error("offline");
    return ids;
  });
  await surprising.press();
  expect(surprising.problem).toContain("could not be saved");
  lost.mockRestore();
  await surprising.press();
  expect([chats.length, surprising.came, surprises().length]).toEqual([1, 3, 3]);
});

test("a failure is said in plain words, and stopping keeps nothing", async () => {
  const { surprising, chats, surprises } = await inn(new AiError("unreachable"));
  await surprising.press();
  expect(surprising.problem).toBeTruthy();
  const pressed = surprising.press();
  await vi.waitFor(() => expect(chats).toHaveLength(2));
  surprising.stop();
  await pressed;
  expect([surprising.busy, surprising.problem, surprises().length]).toEqual([false, undefined, 0]);
});

test("a story that is closed in the middle ends the request and saves nothing", async () => {
  const { surprising, playing, story, store, chats } = await inn();
  let given: AbortSignal | undefined;
  const { stream: answers } = playing;
  const listening: typeof stream = (target, chat, readers, signal) => {
    given = signal;
    return answers(target, chat, readers, signal);
  };
  Object.assign(playing, { stream: listening });
  const save = vi.spyOn(store, "saveAll");
  const pressed = surprising.press();
  await vi.waitFor(() => expect(chats).toHaveLength(1));
  story.close();
  expect(given?.aborted).toBe(true);
  await pressed;
  expect(save).not.toHaveBeenCalled();
  expect([surprising.busy, surprising.problem, surprising.came]).toEqual([false, undefined, 0]);
});

test("what could not be saved, and who is to be allowed, are gone with the story", async () => {
  const { surprising, story, store, chats } = await inn();
  const broken = vi.spyOn(store, "saveAll").mockRejectedValue(new Error("offline"));
  await surprising.press();
  expect(surprising.problem).toContain("could not be saved");
  expect(JSON.stringify(Object.values(surprising))).toContain("red glove");
  broken.mockRestore();
  story.close();
  expect(JSON.stringify(Object.values(surprising))).not.toContain("red glove");
  await surprising.press();
  expect([chats.length, surprising.problem, surprising.asking]).toEqual([1, undefined, undefined]);
});

test("a wish that the person covered does not go along", async () => {
  const { surprising, playing, story, sent } = await inn();
  await wishFor(story, WISH, "later");
  const wish = eventsIn(story).find(({ sections }) => sections[0]?.text === WISH)!;
  await story.changeHere(wish.id, (now) => ({ ...now, spoiler: true }));
  expect(eventsIn(story).find(({ id }) => id === wish.id)?.spoiler).toBe(true);
  expect(waitingIn(story, playing.momentHere!)).toEqual([]);
  await surprising.press();
  expect(sent()).not.toMatch(/pedlar|telescope/);
});

test("the page says what it costs, and never what came", async () => {
  const { playing, chats } = await inn();
  const target = document.createElement("div");
  document.body.append(target);
  const page = mount(Events, { target, props: { playing } });
  try {
    flushSync();
    expect(target.textContent).toContain("It costs one request");
    [...target.querySelectorAll("button")].find((one) => one.textContent?.includes("Surprise me"))!.click();
    await vi.waitFor(() => {
      flushSync();
      expect(target.textContent).toContain("Three surprises wait now.");
    });
    expect(target.textContent).toContain("Comes by itself, some time");
    expect(target.textContent).not.toMatch(/glove|lamp on the pass|bell/i);
    expect(chats).toHaveLength(1);
  } finally {
    await unmount(page);
    target.remove();
  }
});
