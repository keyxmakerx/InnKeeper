// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadVault } from "../data/testing";
import { PretendAi } from "./pretendAi";
import { writeSomebody } from "./somebody";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, Store, WHOLE } from "./testing";

loadVault();

const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";

let ai: PretendAi;
let store: Store;
let talk: Talk;

const begin = () =>
  new Talk({
    data: store.data,
    models: modelsOf([ai.choice(HOME)]),
    has: () => true,
    screen: () => ({ name: "start" }),
    onsignedout: () => {},
  });
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  talk = begin();
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const ASKED = "Make me a scene at a ferry with Mara, Tom and Isa";
const SCENE = { kind: "scene", name: "Low Harbour", line: "The last ferry is late.", sections: [{ title: "Setting", text: "Fog on the slip, and one lamp." }, ...EVENTS], cast: ["Mara", "Tom", "Isa"] };
const who = (name: string) => ({ kind: "character", name, age: 40, line: "Waits for the ferry.", ...WHOLE });
const TWO = { draft: SCENE, "draft#2": who("Mara") };
const titles = () => answerOf(talk).drafts.map(({ title }) => title);
const lastWords = () => ai.asked.at(-1)!.messages.at(-1)!.content;

test("cards that were finished stay when the connection breaks, and the rest can be asked for", async () => {
  ai.moves = [TWO];
  ai.breaks = "off";
  await talk.send(ASKED);
  expect(titles()).toEqual(["Low Harbour", "Mara"]);
  expect(talk).toMatchObject({ busy: false, hasRest: true, problem: "The connection broke off before the reply was complete." });
  expect(ai.asked).toHaveLength(1);

  ai.breaks = "";
  ai.moves = [{ draft: who("Tom"), "draft#2": who("Isa") }];
  await talk.goOn();
  const words = ai.asked[1]!.messages.at(-1)!.content;
  expect(words).toContain("Your last answer broke off");
  expect(words).toContain(ASKED);
  expect(words).toContain("Draft Tom, Isa now");
  expect(words).not.toContain("Mara now");
  expect(titles()).toEqual(["Tom", "Isa"]);
  expect(talk).toMatchObject({ hasRest: false, problem: "" });
  expect(ai.asked).toHaveLength(2);
  // Only the button says that.
  await talk.goOn();
  expect(ai.asked).toHaveLength(2);
  await talk.send("Thank you");
  expect(lastWords()).not.toContain("broke off");
});

test("cards that were finished stay after Stop, and none shows before that", async () => {
  ai.moves = [TWO];
  ai.breaks = "silent";
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.waiting?.cards).toBe(2));
  expect(titles()).toEqual([]);
  expect(talk.drafts.all).toEqual([]);
  talk.stop();
  await sending;
  expect(titles()).toEqual(["Low Harbour", "Mara"]);
  expect(talk).toMatchObject({ busy: false, hasRest: true, problem: "Stopped." });
});

test("starting over while the AI writes leaves no card", async () => {
  ai.moves = [TWO];
  ai.breaks = "silent";
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.waiting?.cards).toBe(2));
  talk.startOver();
  await sending;
  expect(talk).toMatchObject({ said: [], problem: "", hasRest: false, busy: false });
  expect(talk.drafts.all).toEqual([]);
});

test("one card with a slip does not take the others along, and is asked for again", async () => {
  ai.moves = [TWO, { draft: who("Tom"), "draft#2": who("Isa") }];
  ai.breaks = "half";
  ai.meanwhile = async () => void (ai.asked.length > 1 && (ai.breaks = ""));
  await talk.send(ASKED);
  expect(ai.asked).toHaveLength(2);
  expect(lastWords()).toContain("could not be read");
  expect(titles()).toEqual(["Low Harbour", "Mara", "Tom", "Isa"]);
  expect(talk).toMatchObject({ hasRest: false, problem: "" });
});

test("a refused answer gives no card, however much of it came", async () => {
  ai.moves = [TWO];
  ai.ends = "content_filter";
  await talk.send(ASKED);
  expect(titles()).toEqual([]);
  expect(talk.drafts.all).toEqual([]);
  expect(talk.hasRest).toBe(false);
  expect(talk.problem).toContain("declined");
});

test("a refusal that has begun gives no card, also after Stop", async () => {
  ai.moves = [TWO];
  ai.breaks = "refusal";
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.waiting?.cards).toBe(2));
  await new Promise((resolve) => setTimeout(resolve, 100));
  talk.stop();
  await sending;
  expect(talk.drafts.all).toEqual([]);
  expect(talk).toMatchObject({ busy: false, hasRest: false });
});

test("whatever else the AI wanted in an answer that broke off does not happen", async () => {
  store.put("character", person("Tom", { creator: "Gull" }));
  ai.moves = [{ search: { words: "tom" }, draft: SCENE, "draft#2": who("Tom") }];
  ai.breaks = "off";
  await talk.send("What about a scene at a ferry? Like the one with Tom");
  expect(talk).toMatchObject({ busy: false, question: null });
  expect(answerOf(talk).found).toEqual([]);
});

test("a model without tools leaves its whole drafts, and not the half one", async () => {
  const draft = (name: string, end = "\nEND DRAFT") => `DRAFT character\nName: ${name}\nAge: 40\n## Appearance\nTall.${end}`;
  ai.moves = [{ status: 400, body: '{"error":{"message":"small does not support tools"}}' }, `Here they are.\n\n${draft("Mara")}\n\n${draft("Tom", "")}`];
  ai.breaks = "off";
  await talk.send("Make me two characters, Mara and Tom");
  expect(talk.plain).toBe(true);
  expect(titles()).toEqual(["Mara"]);
  expect(answerOf(talk).drafts).toHaveLength(1);
  expect(talk.said.at(-1)!.text).toBe("Here they are.");
  expect(talk.hasRest).toBe(true);
});

test("a page that goes out of sight keeps the cards that are there", async () => {
  ai.moves = [TWO, { draft: who("Tom") }];
  let goOn = () => {};
  ai.meanwhile = () => (ai.asked.length < 2 ? Promise.resolve() : new Promise((resolve) => (goOn = resolve)));
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(ai.asked).toHaveLength(2));
  await talk.away();
  expect(talk.busy).toBe(true);
  // The browser threw the page away, and it is opened anew.
  const other = begin();
  await other.loaded;
  expect(other.said.map(({ from, drafts }) => [from, drafts.map(({ title }) => title)])).toEqual([
    ["person", []],
    ["assistant", ["Low Harbour", "Mara"]],
  ]);
  other.close();
  talk.stop();
  goOn();
  await sending;
});

test("before there is a card, a page out of sight keeps nothing", async () => {
  ai.moves = [TWO];
  ai.breaks = "silent";
  const sending = talk.send(ASKED);
  await vi.waitFor(() => expect(talk.waiting?.cards).toBe(2));
  await talk.away();
  expect(await store.list("settings")).toEqual([]);
  talk.stop();
  await sending;
});

const MARTA = "DRAFT character\nName: Marta Quill\nAge: 52\nLine: She runs the ferry.\n## Appearance\nBroad hands.\n## Secrets\nShe rowed the th";
const never = new AbortController().signal;

test("somebody from one sentence keeps the parts that were finished", async () => {
  ai.breaks = "off";
  ai.moves = [MARTA];
  const marta = await writeSomebody("A ferrywoman", ai.choice(HOME), never);
  expect(marta).toMatchObject({ name: "Marta Quill", age: 52, cut: { problem: "interrupted" } });
  expect(marta.sections.map(({ title }) => title)).toEqual(["Appearance"]);

  // Only a name is nobody yet.
  ai.moves = [MARTA.slice(0, 40)];
  await expect(writeSomebody("A ferrywoman", ai.choice(HOME), never)).rejects.toMatchObject({ problem: "interrupted" });

  ai.breaks = "";
  ai.ends = "content_filter";
  ai.moves = [MARTA];
  await expect(writeSomebody("A ferrywoman", ai.choice(HOME), never)).rejects.toMatchObject({ problem: "refused" });
});

test("somebody from one sentence keeps them after Stop too", async () => {
  ai.breaks = "silent";
  ai.moves = [MARTA];
  const stop = new AbortController();
  const writing = writeSomebody("A ferrywoman", ai.choice(HOME), stop.signal);
  await vi.waitFor(() => expect(ai.asked).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 100));
  stop.abort();
  expect(await writing).toMatchObject({ name: "Marta Quill", cut: "stopped" });
});
