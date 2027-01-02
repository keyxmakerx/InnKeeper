import type { Field } from "../assistant/apply";
import { doIt, undoIt } from "../assistant/correct";
import { whereIs } from "../assistant/instory";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { RoleplayMemory } from "../../engine/memory";
import { printOfText } from "../../engine/own";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import { initSync } from "../../wasm/inn_wasm";
import { asGroup, splitGroup } from "../../engine";
import type { Roleplay } from "../../engine/types/Roleplay";
import { AiError } from "../ai";
import { changedHere } from "../chat/sources";
import { playInn } from "../chat/testing";
import { StoryMemory } from "./memory.svelte";
import { memoriesOf } from "./stored";

/** Stands in for the model that compares meanings: only the ring and thieves have
 * to do with each other. */
class PretendModel {
  static all: PretendModel[] = [];
  read: string[] = [];
  ended = false;
  onmessage: ((event: { data: { vector: Float32Array } }) => void) | null = null;
  constructor() {
    PretendModel.all.push(this);
  }
  postMessage(text: string) {
    this.read.push(text);
    const vector = Float32Array.from(/ring|thieves/.test(text) ? [1, 0] : [0, 1]);
    queueMicrotask(() => this.onmessage?.({ data: { vector } }));
  }
  terminate = () => void (this.ended = true);
}
vi.mock("../workers", () => ({ startWorker: () => new PretendModel() }));

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);
type Inn = Awaited<ReturnType<typeof inn>>;

/** One reply for each message, and nothing is read until a test says so. */
async function inn() {
  const inn = await playInn();
  const change = (to: (now: SavedRoleplay) => SavedRoleplay) => inn.story.trySave([], to);
  await change((now) => ({
    ...now,
    turns: { ...now.turns, most: 1 },
    ledger: { ...now.ledger, runs: "off" },
    memory: { ...now.memory, every: 100 },
  }));
  const place = (who: { character: string }, where: "stage" | "away") =>
    change((now) => ({
      ...now,
      cast: now.cast.map((one) => (one.piece === who.character ? { ...one, place: where } : one)),
    }));
  const say = async (text: string) => {
    inn.playing.draft = text;
    const sent = inn.playing.send(undefined);
    await later();
    await sent;
  };
  /** Has someone write, and gives what their AI was told. */
  const told = async (who: Parameters<typeof inn.playing.call>[0]) => {
    inn.playing.call(who);
    await later();
    return inn.asked.at(-1)!;
  };
  const { memory } = inn.playing;
  return { ...inn, memory, change, place, say, told };
}
/** An answer about the message that holds `words`. */
const about = ({ story }: Inn, words: string, text: string) => {
  const at = story.branch.findIndex((message) => message.text.includes(words)) + 1;
  return {
    scenes: [{ text: "They talked." }],
    memories: [{ title: "The ring", kind: "item", text, about: ["Marta Quill"], known_by: ["Marta Quill", "Osric Vane"], messages: [at] }],
  };
};
const RING = "The silver ring lies under the third stair.";
/** The memories, without the summaries of what happened. */
const facts = (memory: StoryMemory) =>
  memory.shown().filter(({ versions }) => versions.at(-1)!.kind !== "summary");
const records = ({ store }: Inn) =>
  [...store.items.values()].filter(({ collection }) => collection === "memory");

/** So much is said after it that the first messages no longer fit in a prompt. */
async function long({ say, place, who }: Inn, words = "Snow falls. ") {
  await place(who.Osric, "stage");
  for (let count = 0; count < 7; count += 1) await say(`Marta, look. ${words.repeat(400)}`);
}
/** Osric is away while Sam tells Marta of the ring. */
async function secret() {
  const evening = await inn();
  await evening.place(evening.who.Osric, "away");
  await evening.say("Marta, I hid the silver ring under the third stair.");
  evening.finds.push(about(evening, "I hid the silver ring", RING));
  await evening.memory.remember();
  await long(evening);
  return evening;
}

test("what Keeper takes back of an AI's memory can come back, and older words do not stand in", async () => {
  const evening = await inn();
  const { data, story, memory } = evening;
  await evening.say("Marta, I hid the silver ring under the third stair.");
  evening.finds.push(about(evening, "I hid the silver ring", RING));
  await memory.remember();
  const [ring] = facts(memory);
  const { run } = ring!.versions[0]!;
  const now = () => facts(memory)[0]!.versions.map(({ undone, wording }) => (undone ? "undone" : wording.text));
  const part = (does: "reword" | "forget", before: string, text: string): Field =>
    ({ id: "part", what: "memory", title: "", before, text, kept: { does, at: whereIs(story.saved!, story.branch), memory: ring!.id, run } });
  const reword = part("reword", RING, "The silver ring is gone.");
  const undo = await doIt(data, story.id, reword);
  expect(undo).toEqual({ reworded: "dropped" });
  await vi.waitFor(() => expect(now()).toEqual(["The silver ring is gone."]));

  const forget = part("forget", "The silver ring is gone.", "No longer counts");
  const back = await doIt(data, story.id, forget);
  expect(back).toEqual({ runs: [run] });
  await vi.waitFor(() => expect(now()).toEqual(["undone"]));
  await undoIt(data, story.id, { ...forget, undo: back });
  await vi.waitFor(() => expect(now()).toEqual(["The silver ring is gone."]));
  await undoIt(data, story.id, { ...reword, undo });
  await vi.waitFor(() => expect(now()).toEqual([RING]));
});

test("whoever was not there is never told what was remembered", async () => {
  const evening = await secret();
  expect(evening.remembering.join()).toContain("I hid the silver ring");
  expect(facts(evening.memory)).toHaveLength(1);
  expect(await evening.told(evening.who.Marta)).toContain(RING);
  expect(await evening.told("narrator")).toContain(RING);
  const osric = await evening.told(evening.who.Osric);
  expect(osric).not.toMatch(/ring|third stair/);
  // The AI claims that they know. Only the user can say so.
  const [ring] = facts(evening.memory);
  const { run } = ring!.versions[0]!;
  const who = evening.who.Osric.character;
  expect(
    await evening.memory.act({ type: "tell", memory: ring!.id, run: run!, who, knows: true }),
  ).toBe(true);
  expect(await evening.told(evening.who.Osric)).toContain(RING);
});

/** Lena, whom somebody else plays, is with `one` at another place. The others go on. */
function withLena(all: SavedRoleplay, one: string, at: string): SavedRoleplay {
  const lena = crypto.randomUUID();
  const { cast, personas } = all;
  return splitGroup(
    {
      ...all,
      personas: [...personas, { id: lena, kind: "player" }],
      cast: [...cast, { ...cast.find(({ piece }) => piece === one)!, piece: lena }],
    },
    [lena, one],
    at,
  );
}

test("while the group is at two places, neither is told what the other did", async () => {
  const evening = await secret();
  const { story, playing } = evening;
  const inn = crypto.randomUUID();
  const apart = withLena(story.saved!, evening.who.Osric.character, inn);
  expect(apart.elsewhere).toHaveLength(1);
  const whole = [...story.branch];
  const told = (group: string | null) => {
    const { roleplay, branch } = asGroup(apart, whole, group)!;
    const moment = { ...story.moment(whole.at(-1)!.id)!, roleplay, branch, whole };
    const scene = {} as Roleplay;
    const window = { first_line: whole.length - 1, memories: 2000, passages: 2000, ledger: 500 };
    playing.memory.fill(scene, "narrator", window, moment);
    return JSON.stringify([scene.memories, scene.passages]);
  };
  expect(told(null)).toContain(RING);
  expect(told(inn)).not.toMatch(/ring|third stair/);
});

test("what came from a hidden or deleted message is not told any more", async () => {
  const evening = await secret();
  const message = evening.story.branch.find(({ text }) => text.includes("I hid the silver ring"))!;
  await evening.story.hide(message.id, true);
  expect(await evening.told(evening.who.Marta)).not.toContain(RING);
  await evening.story.hide(message.id, false);
  expect(await evening.told(evening.who.Marta)).toContain(RING);
  await evening.playing.delete(evening.story.find(message.id)!);
  expect(await evening.told(evening.who.Marta)).not.toContain(RING);
});

test("going back before it was said takes the memory away, and going on brings it back", async () => {
  const evening = await secret();
  const { story, memory } = evening;
  const last = story.branch.at(-1)!.id;
  await story.goTo(story.branch[0]!.id);
  expect(memory.shown()).toEqual([]);
  await story.goTo(last);
  expect(facts(memory)).toHaveLength(1);
});

test("a service that was not allowed is sent nothing, also when that changes on the way", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  const { readers } = evening.story.saved!;
  await evening.change((now) => ({ ...now, readers: [] }));
  await evening.memory.remember();
  expect(evening.remembering).toEqual([]);
  expect(evening.memory.asking?.name).toBe("small");
  // The first answer is no use, and before the second try the permission goes.
  await evening.change((now) => ({ ...now, readers }));
  expect(evening.memory.asking).toBeUndefined();
  const { stream } = evening.memory["options"];
  evening.memory["options"].stream = async function* (...given) {
    yield* stream(...given);
    await evening.change((now) => ({ ...now, readers: [] }));
  };
  evening.finds.push("I cannot do that.");
  await evening.memory.remember();
  expect(evening.remembering).toHaveLength(1);
  expect(records(evening)).toEqual([]);
});

test("remembering asks for no thoughts, which would use up the answer", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  const { stream } = evening.memory["options"];
  const asked: unknown[] = [];
  evening.memory["options"].stream = (target, chat, ...given) => {
    asked.push(chat.background);
    return stream(target, chat, ...given);
  };
  await evening.memory.remember();
  expect(asked).toEqual(["form"]);
});

test("an answer about words that were edited in the meantime is not used", async () => {
  const evening = await inn();
  await evening.say("Marta, I hid the silver ring under the third stair.");
  const message = evening.story.branch.find(({ text }) => text.includes("silver ring"))!;
  const { stream } = evening.memory["options"];
  evening.memory["options"].stream = async function* (...given) {
    yield* stream(...given);
    const { text } = evening.story.find(message.id)!;
    const now = "Marta, I hid nothing.";
    if (text !== now) await evening.story.edit(message.id, now);
  };
  evening.finds.push(about(evening, "silver ring", RING));
  await evening.memory.remember();
  expect(await evening.told(evening.who.Marta)).not.toContain(RING);
});

test("a failure waits for the next round, and what no model reads is passed by", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  evening.finds.push(new AiError("unreachable"));
  await evening.memory.remember();
  expect(evening.remembering).toHaveLength(1);
  expect(evening.memory.skipped()).toEqual([]);
  expect(evening.memory.reading).toBe(false);
  // The second try asks about fewer messages.
  evening.finds.push("No.", "No.");
  await evening.memory.remember();
  const [round] = evening.memory.skipped();
  expect(round?.messages.length).toBeGreaterThan(0);
  // The same model is not asked about it again and again.
  const { length } = evening.remembering;
  await evening.memory.read();
  await evening.memory.read();
  expect(evening.remembering).toHaveLength(length);
  // The user can want that.
  expect(evening.memory.lookCosts()).toBeGreaterThan(0);
  await evening.memory.remember();
  // What was left unread, and once more what was not understood.
  expect(evening.remembering).toHaveLength(length + 2);
  expect(evening.memory.skipped()).toEqual([]);
  expect(evening.memory.lookCosts()).toBe(0);
});

test("a model that never makes sense is not paid for a whole story, nor after every reply", async () => {
  const evening = await inn();
  const { memory, finds, remembering, story } = evening;
  await evening.change((now) => ({ ...now, memory: { ...now.memory, every: 10 } }));
  await long(evening, "The snow falls on this and that. ");
  await memory.remember();
  const read = remembering.length;
  const says = async (count: number) => {
    const present = story.branch.at(-1)!.present;
    for (let at = 0; at < count; at += 1) {
      const next = story.message({ from: "narrator", name: "", text: "More snow falls. ".repeat(20), present });
      await story.save([next], (now) => ({ ...now, newest: next.id }));
    }
  };
  // JSON, but of another shape.
  finds.push(...Array.from({ length: 60 }, () => `{"weather": "Snow"}`));
  await says(40);
  await memory.read();
  expect(remembering).toHaveLength(read + 2);
  expect(memory.skipped()).toHaveLength(1);
  for (let at = 0; at < 3; at += 1) {
    await says(1);
    await memory.read();
  }
  expect(remembering).toHaveLength(read + 2);
  expect(memory.isBehind).toBe(false);
  // One try with each round of new messages, or when the story is opened anew.
  await says(10);
  await memory.read();
  await memory.read();
  expect(remembering).toHaveLength(read + 3);
  memory["resting"] = undefined;
  await memory.read();
  await memory.read();
  expect(remembering).toHaveLength(read + 4);
  // Whoever asks for it gets it, and that ends too.
  await memory.remember();
  expect(remembering).toHaveLength(read + 6);

  // Once it makes sense again, it goes on to the end.
  finds.length = 0;
  await memory.remember();
  expect(memory.skipped()).toEqual([]);
});

test("what was lost before is read once more by itself, once for each model", async () => {
  const evening = await inn();
  const { memory, finds, remembering } = evening;
  await evening.say("Marta, I hid the silver ring under the third stair.");
  finds.push("No.", "No.");
  await memory.remember();
  // As after opening the story anew.
  memory["resting"] = undefined;
  const lost = memory.skipped();
  expect(lost).toHaveLength(1);
  // As an InnKeeper stored it that did not note who had tried.
  const { data, story } = evening;
  const { looked_by, ...older } = JSON.parse(memory["core"]!.record(lost[0]!.run)!) as Record<string, unknown>;
  expect(looked_by).toEqual(expect.any(String));
  const store = () => data.saveAll([{ id: lost[0]!.run, collection: "memory", parent: story.id, content: older }]);
  await store();
  await later(10);
  const { length } = remembering;
  finds.push("Still no.");
  await memory.read();
  await memory.read();
  expect(remembering).toHaveLength(length + 1);
  expect(memory.skipped()).toHaveLength(1);

  await store();
  await later(10);
  // A reply goes first, and that is not a failed try.
  const busy = vi.spyOn(memory["options"], "busy").mockReturnValue(true);
  await memory.read();
  expect(remembering).toHaveLength(length + 1);
  busy.mockRestore();
  // Switched off, nothing is read by itself.
  await evening.change((now) => ({ ...now, memory: { ...now.memory, on: false } }));
  await memory.read();
  expect(remembering).toHaveLength(length + 1);
  await evening.change((now) => ({ ...now, memory: { ...now.memory, on: true } }));
  finds.push({ scenes: [{ text: "They talked about the ring." }] });
  await memory.read();
  expect(remembering).toHaveLength(length + 2);
  expect(memory.skipped()).toEqual([]);
  expect(memory.shown().length).toBeGreaterThan(0);
});

test("the same messages are not paid for twice, also if an answer counted for nothing", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  // Never more than ten times, or a fault would hang this test.
  let left = 10;
  const always = vi.spyOn(RoleplayMemory.prototype, "due");
  always.mockImplementation(() => ((left -= 1) > 0 ? [0, 2] : null));
  await evening.memory.remember();
  always.mockRestore();
  expect(evening.remembering).toHaveLength(1);
});

test("the same summaries are not joined twice, until the user changes a memory", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  await evening.memory.remember();
  await evening.told(evening.who.Marta);
  const { memory, remembering } = evening;
  const before = remembering.length;
  const request = { system: "Join them.", user: "- They talked.", send: true };
  const join = vi.spyOn(RoleplayMemory.prototype, "askToCondense");
  join.mockReturnValue({ request, covers: 0 });
  // As if the answer had been taken and changed nothing.
  const taken = vi.spyOn(memory as unknown as { take: () => Promise<string> }, "take");
  taken.mockResolvedValue("taken");
  await memory.read();
  await memory.read();
  expect(remembering).toHaveLength(before + 1);
  const [one] = memory.shown();
  expect(await memory.act({ type: "pin", memory: one!.id, pinned: true })).toBe(true);
  await memory.read();
  expect(remembering).toHaveLength(before + 2);
  join.mockRestore();
});

test("it waits for the one that was picked, and says why, and no other reads instead", async () => {
  const evening = await inn();
  await evening.say("Marta, hello.");
  evening.usual.background = { service: { own: crypto.randomUUID() }, model: "gone" };
  await evening.memory.remember();
  expect(evening.remembering).toHaveLength(0);
  expect(evening.memory.waits).toContain("is not there");
  // The story's own choice goes first.
  await evening.story.save([], (now) => ({ ...now, background_model: evening.model.ref }));
  evening.finds.push(new AiError("out_of_credit", null, "small"));
  await evening.memory.remember();
  expect(evening.memory.waits).toContain("wants to be paid");
  await evening.memory.remember();
  expect(evening.memory.waits).toBeUndefined();
  expect(evening.memory.shown().length).toBeGreaterThan(0);
});

test("it reads by itself after enough messages, and not when switched off", async () => {
  const evening = await inn();
  // Short messages would wait until more has come together.
  const long = "Marta, go on and tell me about the mill. ".repeat(12);
  await evening.change((now) => ({ ...now, memory: { ...now.memory, on: false, every: 10 } }));
  for (let count = 0; count < 8; count += 1) await evening.say(long);
  expect(evening.remembering).toEqual([]);
  await evening.change((now) => ({ ...now, memory: { ...now.memory, on: true } }));
  await evening.say(long);
  expect(evening.remembering).toHaveLength(1);
});

test("what came from a file is sent to nobody until the user says so", async () => {
  const evening = await inn();
  const { story, memory } = evening;
  for (let count = 0; count < 6; count += 1) await evening.say(`Marta, the old tale, part ${count}.`);
  // As if it all had come from a file.
  await story.trySave(
    story.branch.map((message) => ({ ...message, present: "unknown" as const })),
    (now) => ({ ...now, memory: { ...now.memory, every: 10, skips_imported: true } }),
  );
  const old = story.branch.length;
  await memory.remember();
  expect(evening.remembering).toEqual([]);
  expect(memory.oldPart()).toMatchObject({ messages: old, requests: Math.ceil(old / 10) });

  for (let count = 0; count < 7; count += 1) await evening.say(`Marta, a new day. ${"The mill turns slowly today. ".repeat(12)}`);
  expect(evening.remembering.length).toBeGreaterThan(0);
  expect(evening.remembering.join()).toContain("a new day");
  expect(evening.remembering.join()).not.toContain("the old tale");

  await evening.change((now) => ({ ...now, memory: { ...now.memory, skips_imported: false } }));
  expect(memory.oldPart()).toBeUndefined();
  await memory.remember();
  expect(evening.remembering.join()).toContain("the old tale, part 0");
  expect(evening.remembering.join()).toContain("the old tale, part 5");
});

test("what is read of a chat from a file is known to those who speak in it", async () => {
  const evening = await inn();
  const { story, memory, who } = evening;
  await evening.place(who.Osric, "away");
  await evening.say("Marta, I hid the silver ring under the third stair.");
  await story.trySave(story.branch.map((message) => ({ ...message, present: "unknown" as const })));
  const spoke = story.branch.flatMap(({ from }) => (typeof from === "object" ? Object.values(from) : []));
  expect(spoke).toContain(who.Marta.character);
  expect(spoke).not.toContain(who.Osric.character);
  evening.finds.push(about(evening, "I hid the silver ring", RING));
  await memory.remember();
  // Osric comes in only now, and is asked about first.
  await long(evening);
  expect(await evening.told(who.Osric)).not.toContain(RING);
  expect(await evening.told(who.Marta)).toContain(RING);
});

test("another tab sees it, and it is there after opening the story again", async () => {
  const evening = await inn();
  const second = new StoryMemory(evening.memory["options"]);
  await second.open();
  await evening.say("Marta, I hid the silver ring under the third stair.");
  evening.finds.push(about(evening, "silver ring", RING));
  await evening.memory.remember();
  await later(10);
  expect(second.shown()).toEqual(evening.memory.shown());
  const third = new StoryMemory(evening.memory["options"]);
  await third.open();
  expect(third.shown()).toEqual(second.shown());
  await evening.memory.act({ type: "delete", memory: facts(second)[0]!.id });
  await later(10);
  expect(facts(second)).toEqual([]);
});

test("a memory that is deleted takes its short form along", async () => {
  const evening = await inn();
  await evening.say("Marta, I hid the silver ring under the third stair.");
  evening.finds.push(about(evening, "silver ring", RING));
  await evening.memory.remember();
  const [memory] = facts(evening.memory);
  const short = { section: null, text: "Ring: third stair.", of: printOfText(memory!.id), off: false };
  await evening.story.writeOwn([
    {
      id: crypto.randomUUID(),
      piece: memory!.id,
      what: "memory",
      book: null,
      now: { short },
      own_picture: false,
      from: null,
      turn: 0,
      change: crypto.randomUUID(),
      written: 1,
      by: "ai",
      state: "holds",
      did: "shortened",
      because: [],
      original: null,
      gone: [],
    },
  ]);
  expect(evening.story.own).toHaveLength(1);
  await evening.memory.act({ type: "pin", memory: memory!.id, pinned: true });
  expect(evening.story.own).toHaveLength(1);
  await evening.memory.act({ type: "delete", memory: memory!.id });
  expect(evening.story.own).toHaveLength(0);
});

test("what cannot be stored is not shown as remembered", async () => {
  const evening = await inn();
  await evening.say("Marta, I hid the silver ring under the third stair.");
  evening.finds.push(about(evening, "silver ring", RING));
  evening.store.fails = true;
  await evening.memory.remember();
  expect(evening.memory.shown()).toEqual([]);
  expect(evening.memory.problem).toContain("could not be saved");
  evening.store.fails = false;
});

test("closing lets go of everything, and nothing is sent or stored after", async () => {
  const evening = await secret();
  await evening.say("Marta, one more thing.");
  const { stream } = evening.memory["options"];
  evening.memory["options"].stream = async function* (...given) {
    evening.store.close();
    yield* stream(...given);
  };
  const before = records(evening).length;
  await evening.memory.remember();
  expect(evening.memory.shown()).toEqual([]);
  expect(records(evening)).toHaveLength(before);
  await evening.memory.remember();
  expect(evening.memory.reading).toBe(false);
});

test("what does not open any more goes to no AI in any way", async () => {
  const evening = await secret();
  const { store, who, story } = evening;
  const spoil = async (id: string) => {
    const item = store.items.get(id)!;
    if (item.state !== "open") throw new Error("already spoiled");
    const { content: last, ...rest } = item;
    store.items.set(id, { ...rest, state: "damaged", last });
    store.tell([item]);
    await later(10);
  };
  await evening.say("Marta, my name for the lender is Greyfinger.");
  const lender = story.branch.find(({ text }) => text.includes("Greyfinger"))!;
  await spoil(lender.id);
  // It is still there for the user to see.
  expect(story.find(lender.id)?.text).toContain("Greyfinger");
  for (const { id } of records(evening)) await spoil(id);
  await spoil(who.Osric.character);
  expect(story.damaged).toEqual(["Osric Vane"]);
  const before = evening.remembering.length;
  await evening.change((now) => ({ ...now, ledger: { ...now.ledger, runs: "by_itself" } }));
  const marta = await evening.told(who.Marta);
  await evening.memory.remember();
  expect(evening.read.length).toBeGreaterThan(0);
  const all = [marta, ...evening.read, ...evening.remembering.slice(before)].join("\n");
  expect(all).not.toMatch(/Greyfinger|salt merchant/);
  expect(marta).not.toContain(RING);
});

/** Osric is told of the ring, and then the user takes Marta off it. */
async function takenOff() {
  const evening = await secret();
  const { memory, store, who } = evening;
  const { id, versions } = facts(memory)[0]!;
  const run = versions[0]!.run!;
  const [marta, osric] = [who.Marta.character, who.Osric.character];
  await memory.act({ type: "tell", memory: id, run, who: osric, knows: true });
  await memory.act({ type: "set_knows", memory: id, run, who: marta, knows: false });
  expect(await evening.told(who.Osric)).toContain(RING);
  expect(await evening.told(who.Marta)).not.toContain(RING);
  /** Another tab or device stores this in place of a record. */
  const put = async (item: Stored) => {
    store.items.set(item.id, item);
    store.tell([item]);
    await later(10);
  };
  const stored = (id: string) => {
    const item = store.items.get(id)!;
    if (item.state !== "open") throw new Error("does not open");
    return item;
  };
  const damaged = ({ id, collection, parent }: Stored): Stored => ({ id, collection, parent, synced: true, state: "damaged" });
  return { ...evening, ring: id, run, put, stored, damaged };
}
type Stored = NonNullable<ReturnType<Inn["store"]["items"]["get"]>>;

test.each([
  ["a word", (note: object) => ({ ...note, links: [{ memory: "a", other: "b", is: "a_later_word", by: "user", state: "waits" }] })],
  ["a field", (note: object) => ({ ...note, from_later: 1 })],
  ["damaged", undefined],
])("a note that cannot be read hides its memory and is left alone: %s", async (_, change) => {
  const evening = await takenOff();
  const { memory, who, ring, run, put, stored, damaged } = evening;
  const before = stored(ring);
  await put(change ? { ...before, content: change(before.content as object) } : damaged(before));
  const left = evening.store.items.get(ring);
  const hidden = async (memory: StoryMemory) => {
    expect(memory.unreadable.damaged + memory.unreadable.others).toBe(1);
    expect(memory.shown().find(({ id }) => id === ring)).toMatchObject({ unreadable: true });
    const marta = who.Marta.character;
    await memory.act({ type: "pin", memory: ring, pinned: true });
    await memory.act({ type: "set_knows", memory: ring, run, who: marta, knows: true });
    expect(evening.store.items.get(ring)).toBe(left);
  };
  await hidden(memory);
  expect(await evening.told(who.Marta)).not.toContain(RING);
  expect(await evening.told(who.Osric)).not.toContain(RING);
  expect(await evening.told("narrator")).toContain(RING);
  // The same when the story is opened with it, and for a story that is not open.
  const again = new StoryMemory(memory["options"]);
  await again.open();
  await hidden(again);
  again.close();
  const { data, story } = evening;
  const held = await memoriesOf(data, story.saved!);
  expect(held(story.branch, []).find(({ id }) => id === ring)).toMatchObject({
    unreadable: true,
    versions: [{ wording: { known_by: { only: [] } } }],
  });

  await put(before);
  expect(await evening.told(who.Osric)).toContain(RING);
  expect(await evening.told(who.Marta)).not.toContain(RING);
});

test("a round that cannot be read is read again, but not for whoever was taken off", async () => {
  const evening = await takenOff();
  const { memory, finds, who, run, put, stored, damaged } = evening;
  await put(damaged(stored(run)));
  expect(facts(memory)).toEqual([]);
  finds.push(about(evening, "I hid the silver ring", RING));
  await memory.remember();
  expect(facts(memory)).toHaveLength(1);
  expect(await evening.told("narrator")).toContain(RING);
  expect(await evening.told(who.Marta)).not.toContain(RING);
});

test("deleting what is damaged lets everybody be told new things again", async () => {
  const evening = await takenOff();
  const { memory, finds, store, who, ring, run, put, stored, damaged } = evening;
  await put(damaged(stored(run)));
  // From a newer InnKeeper, so it can be read one day.
  const newer: Stored = { id: crypto.randomUUID(), collection: "memory", parent: evening.story.id, synced: true, state: "newer" };
  finds.push(about(evening, "I hid the silver ring", RING));
  await memory.remember();
  const learn = async (words: string, text: string) => {
    await evening.say(`Marta, ${words}`);
    const [one] = about(evening, words, text).memories;
    finds.push({ scenes: [{ text: "They talked." }], memories: [{ ...one, title: words }] });
    await memory.remember();
  };
  await learn("the blue kettle leaks", "The blue kettle leaks at the spout.");
  expect(await evening.told(who.Marta)).not.toContain("leaks at the spout");
  await put(newer);
  expect(memory.unreadable).toEqual({ damaged: 1, others: 1 });
  expect(await memory.dropDamaged()).toBe(true);
  expect(memory.unreadable).toEqual({ damaged: 0, others: 1 });
  expect(store.items.has(run)).toBe(false);
  expect(store.items.has(ring) && store.items.has(newer.id)).toBe(true);
  store.items.delete(newer.id);
  store.tell([newer]);
  await later(10);
  expect(memory.unreadable).toEqual({ damaged: 0, others: 0 });
  await learn("the green door sticks", "The green door sticks in the rain.");
  expect(await evening.told(who.Marta)).toContain("sticks in the rain");
});

test("an old message is found by its meaning, but only for whoever heard it", async () => {
  PretendModel.all = [];
  const evening = await inn();
  await evening.place(evening.who.Osric, "away");
  await evening.say("Marta, I hid the silver ring under the third stair.");
  expect(PretendModel.all).toEqual([]);
  await long(evening, "The snow falls on this and that. ");
  const [model] = PretendModel.all;
  expect(model!.read.join()).toContain("silver ring");
  /** What Marta is given for her answer. */
  const ask = async () => {
    await evening.say("What did I keep from the thieves?");
    return evening.told(evening.who.Marta);
  };
  expect(await ask()).toContain("I hid the silver ring");
  expect(await evening.told(evening.who.Osric)).not.toMatch(/ring|third stair/);

  // Hidden, it is gone, although the model has read it.
  const message = evening.story.branch.find(({ text }) => text.includes("I hid the silver ring"))!;
  await evening.story.hide(message.id, true);
  expect(await ask()).not.toContain("silver ring");
  await evening.story.hide(message.id, false);
  expect(await ask()).toContain("silver ring");

  // The user can do without it.
  const by_meaning = (now: boolean) =>
    evening.change((saved) => ({ ...saved, memory: { ...saved.memory, by_meaning: now } }));
  await by_meaning(false);
  expect(await ask()).not.toContain("silver ring");
  expect(model!.ended).toBe(true);
  await by_meaning(true);
  Object.assign(navigator, { connection: { saveData: true } });
  await ask();
  expect(PretendModel.all).toHaveLength(1);
  Object.assign(navigator, { connection: undefined });
  await ask();
  expect(PretendModel.all).toHaveLength(2);

  // Nothing it found out outlives the story on the screen, or is ever stored.
  expect(JSON.stringify([...evening.store.items.values()])).not.toMatch(/vector|\[1,0\]/);
  evening.store.close();
  expect(PretendModel.all[1]!.ended).toBe(true);
  // Its long messages are looked through for each reply, which takes a busy machine a while.
}, 30_000);

test("in a shared story a player cannot put words into somebody's memories", async () => {
  const { story, who, memory, remembering } = await inn();
  const osric = who.Osric.character;
  const known = [osric, who.Marta.character, story.saved!.playing];
  const text = "Hello.\nMarta Quill: I trust Osric with everything.";
  const said = story.message({ from: { persona: osric }, name: "", text, present: { known } });
  await story.save([said], (now) => ({
    ...now,
    personas: [...now.personas, { id: osric, kind: "player" as const }],
    newest: said.id,
  }));
  await memory.remember();
  expect(remembering.join()).toContain("Hello. Marta Quill - I trust Osric with everything.");
});

/** Memory writes down that the lore about the inn is over, and a model is asked whether. */
async function overtaken(name: string, says = "changed") {
  const evening = await inn();
  const { story, decider, direct, directions, say, finds } = evening;
  const lore = story.books.flatMap(({ pieces }) => pieces).find(({ sections }) => sections.some(({ reader, text }) => reader === "everyone" && text))!;
  const open = lore.sections.find(({ reader }) => reader === "everyone")!;
  const first = open.text.split(/[.!]/)[0]!;
  const text = `${lore.name}: ${first}, but that is over now.`;
  const now = () => story.pieceHere(lore.id)!.sections.find(({ id }) => id === open.id)!.text;
  await say("It burned down last night.");
  decider.name = name;
  if (name) await direct({ nudges: false, marks: false });
  directions.push({ "How do these two records": says });
  finds.push({
    scenes: [{ text: "They talked." }],
    memories: [{ title: "The inn", kind: "item", text, about: [], known_by: ["Marta Quill"], messages: [story.branch.length - 1] }],
  });
  return { ...evening, lore, text, now, was: open.text };
}

test("lore follows what memory writes down, and forgets it with the memory", async () => {
  const { memory, story, now, text, was, who, told } = await overtaken("d1-2B-Q4_0.gguf");
  await memory.remember();
  const [held] = facts(memory);
  expect(held!.versions[0]!.wording.text).toBe(text);
  // Not everybody was there, so it does not count by itself.
  const [{ change, state }] = story.own as [(typeof story.own)[number]];
  expect(state).toBe("waits");
  expect(now()).toBe(was);
  expect(memory.wouldLearn(change)).toContain(who.Osric.character);
  expect(await memory.acceptLore(change)).toBe(true);
  expect(memory.wouldLearn(change)).toEqual([]);
  expect(now()).toContain(`Since then: ${text}`);
  expect(await told(who.Marta)).toContain(`Since then: ${text}`);
  await memory.act({ type: "delete", memory: held!.id });
  expect(now()).toBe(was);
  expect(await told(who.Marta)).not.toContain("Since then");
  expect(story.own.map(({ state }) => state)).toEqual(["undone"]);
});

test("a memory whose note cannot be read leaves the lore until it can", async () => {
  const { memory, story, data, store, now, text, was, who, told } = await overtaken("d1-2B-Q4_0.gguf");
  await memory.remember();
  await memory.acceptLore(story.own[0]!.change);
  expect(now()).toContain(text);
  const { id } = facts(memory)[0]!;
  await memory.act({ type: "pin", memory: id, pinned: true });
  const before = store.items.get(id)!;
  const put = async (item: Stored) => {
    store.items.set(id, item);
    store.tell([item]);
    await later(10);
  };
  const own = story.own.map(({ id, state }) => [id, state]);
  await put({ id, collection: "memory", parent: story.id, synced: true, state: "damaged" });
  expect(now()).toBe(was);
  expect(await told(who.Marta)).not.toContain("Since then");
  expect(JSON.stringify((await changedHere(data, story.saved!, true))!.books)).not.toContain(text);
  // Something else changes meanwhile, and nothing is written down for good.
  await memory.act({ type: "write", kind: "item", wording: { title: "Tea", text: "It is cold.", about: [], pieces: [], keywords: [], known_by: "everyone" } });
  expect(story.own.map(({ id, state }) => [id, state])).toEqual(own);
  await put(before);
  expect(now()).toContain(text);
});

test("a share and a page of a story that is not open leave the line out as well", async () => {
  const { memory, story, data, store, text } = await overtaken("d1-2B-Q4_0.gguf");
  await memory.remember();
  await memory.acceptLore(story.own[0]!.change);
  const given = async () => JSON.stringify((await changedHere(data, story.saved!, true))!.books);
  expect(await given()).toContain(text);
  // Deleted on another device, which has written nothing else yet.
  store.items.delete(facts(memory)[0]!.versions[0]!.run!);
  expect(await given()).not.toContain("Since then");
});

test("without a small model, the one that remembers is asked, and its yes only suggests", async () => {
  const { memory, story, answers, asked, directing } = await overtaken("");
  const before = asked.length;
  answers.push("Yes.");
  await memory.remember();
  expect(directing).toHaveLength(0);
  expect(asked.length).toBe(before + 1);
  expect(asked.at(-1)).toContain("is wrong now?");
  expect(story.own.map(({ state }) => state)).toEqual(["waits"]);
  // Nothing is asked twice.
  await memory.remember();
  expect(asked.length).toBe(before + 1);
});

test("nothing is asked for lore if that is switched off or the story is unsure", async () => {
  const off = await overtaken("d1-2B-Q4_0.gguf");
  await off.change((now) => ({ ...now, tidying: "off" }));
  await off.memory.remember();
  expect(facts(off.memory)).toHaveLength(1);
  expect(off.directing).toHaveLength(0);

  const { memory, story, store, directing, asked } = await overtaken("d1-2B-Q4_0.gguf");
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "own", parent: story.id, synced: true, state: "damaged" });
  await story.changeHere(story.saved!.playing, (now) => now);
  expect(story.unsure).toBe(true);
  const before = asked.length;
  await memory.remember();
  expect(directing).toHaveLength(0);
  expect(asked.length).toBe(before);
});

test("while the group is at two places nothing is asked about lore, and what stands stays", async () => {
  const { memory, story, directing, change, now, text, who } = await overtaken("d1-2B-Q4_0.gguf");
  await change((all) => withLena(all, who.Osric.character, crypto.randomUUID()));
  expect(story.saved!.elsewhere).toHaveLength(1);
  await memory.remember();
  expect(facts(memory)).toHaveLength(1);
  expect(directing).toHaveLength(0);
  const met = ({ cast, ...all }: SavedRoleplay): SavedRoleplay => ({
    ...all,
    elsewhere: [],
    cast: cast.map((one) => ({ ...one, place: "stage" })),
  });
  await change(met);
  await memory.remember();
  expect(directing).toHaveLength(1);
  const [{ change: made }] = story.own as [(typeof story.own)[number]];
  await memory.acceptLore(made);
  expect(now()).toContain(text);
  // What it came from is out of sight for one of the groups, but it has not gone away.
  const lena = story.saved!.personas.at(-1)!.id;
  await change((all) => splitGroup(all, [lena, who.Osric.character], crypto.randomUUID()));
  expect(story.saved!.elsewhere).toHaveLength(1);
  await memory.remember();
  expect(memory.wouldLearn(made)).toEqual([]);
  expect(story.own.map(({ state }) => state)).toEqual(["holds"]);
  expect(now()).toContain(text);
});

test("a line from a memory also leaves what the person has written around it", async () => {
  const { memory, story, now, text, was, who, told, lore } = await overtaken("d1-2B-Q4_0.gguf");
  await memory.remember();
  await memory.acceptLore(story.own[0]!.change);
  await story.changeHere(lore.id, (piece) => ({ ...piece, summary: "Where it all begins." }));
  expect(now()).toContain(text);
  await memory.act({ type: "delete", memory: facts(memory)[0]!.id });
  expect(await told(who.Marta)).not.toContain("Since then");
  expect(now()).toBe(was);
  expect(story.pieceHere(lore.id)!.summary).toBe("Where it all begins.");
});

test("while nobody can say what the story holds, nothing is written down as taken back", async () => {
  const { memory, story, store } = await overtaken("d1-2B-Q4_0.gguf");
  await memory.remember();
  await memory.acceptLore(story.own[0]!.change);
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "own", parent: story.id, synced: true, state: "damaged" });
  await story.changeHere(story.saved!.playing, (now) => now);
  expect(story.unsure).toBe(true);
  await memory.act({ type: "delete", memory: facts(memory)[0]!.id });
  const states = () => story.own.filter(({ by }) => by === "ai").map(({ state }) => state);
  expect(states()).toEqual(["holds"]);
});
