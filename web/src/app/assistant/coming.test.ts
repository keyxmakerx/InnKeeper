// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadVault } from "../data/testing";
import type { Draft } from "./drafts.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, Store, WHOLE } from "./testing";

loadVault();
let ai: PretendAi;
let store: Store;
let talk: Talk;
let goOn: () => void;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice("3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11")]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
  ai.beforeEnd = () => new Promise((resolve) => (goOn = resolve));
});
afterEach(() => {
  goOn?.();
  talk.close();
  ai.stop();
});

const ASKED = "Make a scene on a quay with a ferrywoman and a fisher";
const quay = { kind: "scene", name: "The Quay", sections: [{ title: "Situation", text: "Fog lies on the quay." }, ...EVENTS], cast: ["Mara Quill", "Tom Quill"] };
const who = (name: string) => ({ kind: "character", name, age: 40, line: "Rows the ferry.", ...WHOLE });
const ALL = { draft: quay, "draft#2": who("Mara Quill"), "draft#3": who("Tom Quill") };
const names = (all: readonly Draft[]) => all.map(({ title }) => title);
/** The last call is whole only once the answer ends. */
const readable = (count: number) => vi.waitFor(() => expect(talk.coming).toHaveLength(count));

test("each part can be read as soon as the next one begins, and nothing counts before the end", async () => {
  ai.moves = [ALL];
  const sending = talk.send(ASKED);
  await readable(2);
  const [scene, mara] = talk.coming as [Draft, Draft];
  expect(names(talk.coming)).toEqual(["The Quay", "Mara Quill"]);
  expect(scene).toMatchObject({ coming: true, events: 2, awaited: ["Mara Quill", "Tom Quill"] });
  // The events stay covered.
  expect(JSON.stringify(scene.fields)).not.toContain("bell");
  expect(talk.waiting).toMatchObject({ cards: 2, isRead: true });
  expect(talk.drafts.all).toEqual([]);
  expect(answerOf(talk).drafts).toEqual([]);
  // Not even by a press that comes from elsewhere.
  await talk.drafts.keepAll(scene);
  await talk.drafts.keepAll(mara);
  expect(await store.list("scene")).toEqual([]);
  expect(await store.list("character")).toEqual([]);

  const ids = mara.fields.map(({ id }) => id);
  goOn();
  await sending;
  expect(talk.coming).toEqual([]);
  // The same cards, so what the person opened stays open.
  expect(answerOf(talk).drafts.slice(0, 2)).toEqual([scene, mara]);
  expect(names(answerOf(talk).drafts)).toEqual(["The Quay", "Mara Quill", "Tom Quill"]);
  expect(mara.fields.map(({ id }) => id)).toEqual(ids);
  expect(mara).toMatchObject({ coming: false, writing: false, ref: "draft-4" });
  expect(ai.asked).toHaveLength(1);
  await talk.drafts.keepAll(mara);
  expect(await store.list("character")).toHaveLength(1);
});

test("a refused answer leaves nothing of what could be read", async () => {
  ai.moves = [ALL];
  ai.ends = "content_filter";
  const sending = talk.send(ASKED);
  await readable(2);
  goOn();
  await sending;
  expect(talk.coming).toEqual([]);
  expect(talk.drafts.all).toEqual([]);
  expect(talk.said.flatMap(({ drafts }) => drafts)).toEqual([]);
  expect(talk.problem).not.toBe("");
  // The next answer begins as if there had been none.
  ai.ends = "stop";
  ai.beforeEnd = async () => {};
  ai.moves = [ALL];
  await talk.send(ASKED);
  expect(answerOf(talk).drafts[0]!.ref).toBe("draft-1");
  expect(ai.asked.at(-1)!.messages.map(({ content }) => content).join()).not.toContain("Fog lies");
});

test("after a stop they stay as cards, and starting over takes them away", async () => {
  ai.moves = [ALL];
  let sending = talk.send(ASKED);
  await readable(2);
  const before = talk.coming;
  talk.stop();
  await sending;
  expect(answerOf(talk).drafts.slice(0, 2)).toEqual(before);
  expect(before.every(({ coming, writing }) => !coming && !writing)).toBe(true);
  goOn();

  talk.startOver();
  ai.moves = [ALL];
  sending = talk.send(ASKED);
  await readable(2);
  talk.startOver();
  await sending;
  expect(talk.coming).toEqual([]);
  expect(talk.drafts.all).toEqual([]);
});

test("only something new shows early, and an event never does", async () => {
  store.put("character", person("Wren"));
  const boat = { kind: "event", name: "The Boat", sections: [{ title: "What happens", text: "It drifts in." }] };
  ai.moves = [{ draft: boat, "draft#2": { ref: "nobody-1" }, "draft#3": who("Mara Quill"), "draft#4": { ...who("Mara Quill"), line: "Rows." }, "draft#5": who("Tom") }];
  const sending = talk.send("Make several characters");
  await readable(1);
  await vi.waitFor(() => expect(talk.waiting?.cards).toBe(4));
  expect(names(talk.coming)).toEqual(["Mara Quill"]);
  // Some of it is not on the screen, so it isn't said that all of it is.
  expect(talk.waiting?.isRead).toBe(false);
  goOn();
  ai.beforeEnd = async () => {};
  await sending;
  expect(talk.coming).toEqual([]);
});
