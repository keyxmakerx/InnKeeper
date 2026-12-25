import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { AiError } from "../ai";
import { explainRequest } from "./sent";
import { isPerson } from "./story.svelte";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const WISH = "To be asked to dance";
const FIRST = "somebody hums a dance tune";
const LAST = "somebody holds out a hand to dance";
const CALM = "Is the scene calm";
const DOES = "What does Sam do in the last message about this";
const REPLIES = [
  "Snow lies on the lantern.",
  "The kettle boils over again.",
  "A river candle burns low.",
  "Chess by the storm window.",
  "Wool and mountain bread.",
];

type Inn = Awaited<ReturnType<typeof playInn>>;

/** Sam wishes for something, and enough has been said for its first hint. */
async function wishing(answers: Answer[] = [...REPLIES], messages = 12, pause = 0) {
  const inn = await playInn(answers, { limit: 5, pause });
  const { store, story, persona, who } = inn;
  const hints = [FIRST, LAST].map((text) => ({ id: crypto.randomUUID(), text }));
  const wish = { id: crypto.randomUUID(), text: WISH, on: true, covered: false, hints };
  const { collection, parent } = store.items.get(persona.id)!;
  await store.saveAll([{ id: persona.id, collection, parent, content: { ...persona, wishes: [wish] } }]);
  await vi.waitFor(() => expect(story.persona?.wishes).toHaveLength(1));
  for (let at = 0; at < messages; at++) {
    const from = at % 2 ? who.Marta : { persona: persona.id };
    const after = story.branch.at(-1)!.id;
    const said = story.message({ from, name: "", text: `They talk about the weather, ${at}.` }, after);
    await story.save([said], (now) => ({ ...now, newest: said.id }));
  }
  return { ...inn, wish, first: hints[0]!.id, last: hints[1]!.id };
}
async function say({ playing }: Pick<Inn, "playing">, text: string, ms = 1000) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later(ms);
  await sent;
}
const stop = async ({ playing }: Pick<Inn, "playing">) => {
  const stopped = playing.stop();
  await later(200);
  await stopped;
};
const isGiven = (asked: string | undefined, text = FIRST) => asked?.includes(text) ?? false;
const notes = ({ story }: Pick<Inn, "story">) => story.branch.flatMap(({ hints }) => hints);

test("one reply to the user is given the hint, and notes that it was", async () => {
  const inn = await wishing();
  await say(inn, "What a night.", 20_000);
  expect(inn.asked.length).toBeGreaterThan(1);
  expect(inn.asked.map((asked) => isGiven(asked))).toEqual(inn.asked.map((_, at) => at === 0));
  const reply = inn.story.branch.find(({ text }) => text === REPLIES[0]);
  expect(reply?.hints).toEqual([{ hint: inn.first, what: "given" }]);
  expect(notes(inn)).toHaveLength(1);
  // The next one is not due yet.
  await say(inn, "And so cold.", 20_000);
  expect(inn.asked.filter((asked) => isGiven(asked) || isGiven(asked, LAST))).toHaveLength(1);
  // What it is for goes nowhere.
  const sent = [inn.asked, inn.read, inn.remembering, inn.questions, inn.directing, inn.forms];
  expect(JSON.stringify(sent)).not.toContain(WISH);
  expect(JSON.stringify([inn.read, inn.remembering, inn.questions])).not.toContain(FIRST);
});

test("early in a story no hint is given", async () => {
  const inn = await wishing([...REPLIES], 0);
  await say(inn, "Good evening.");
  expect(inn.asked.some((asked) => isGiven(asked))).toBe(false);
  expect(notes(inn)).toEqual([]);
});

test.each<[string, Answer]>([
  ["fails", new AiError("unreachable")],
  ["has no words", " **"],
])("a reply that %s uses up no hint, and the next try is given it", async (_, answer) => {
  const inn = await wishing([answer, ...REPLIES]);
  await say(inn, "What a night.");
  if (inn.playing.failure) {
    expect(notes(inn)).toEqual([]);
    inn.playing.retry();
    await later(1000);
  }
  expect(inn.asked.slice(0, 2).map((asked) => isGiven(asked))).toEqual([true, true]);
  expect(notes(inn)).toEqual([{ hint: inn.first, what: "given" }]);
});

test("another version of a reply is given the same hint, and one that had none gets none", async () => {
  const inn = await wishing();
  inn.story.saved!.turns.most = 1;
  await say(inn, "What a night.");
  await stop(inn);
  const { playing, story, asked } = inn;
  const given = story.branch.find(({ hints }) => hints.length > 0)!;
  let before = asked.length;
  await playing.rewrite(given, "shorter");
  await later(1000);
  expect(isGiven(asked[before])).toBe(true);
  const again = story.branch.find(({ hints }) => hints.length > 0)!;
  expect(again.id).not.toBe(given.id);
  expect(again.hints).toEqual(given.hints);

  const plain = story.branch.findLast(({ from, hints }) => !isPerson(from) && !hints.length)!;
  before = asked.length;
  await playing.rewrite(plain);
  await later(1000);
  expect(asked.length).toBeGreaterThan(before);
  expect(isGiven(asked[before])).toBe(false);
});

test("while they talk among themselves, and when a reply is finished, nobody is given one", async () => {
  const inn = await wishing([{ begins: "The snow falls on the yard and on the roof and" }, ...REPLIES]);
  const { playing, asked } = inn;
  // The user has the last word before the talk.
  const from = { persona: inn.persona.id };
  const said = inn.story.message({ from, name: "", text: "Go on." }, inn.story.branch.at(-1)!.id);
  await inn.story.save([said], (now) => ({ ...now, newest: said.id }));
  playing.talk();
  await later(1000);
  await stop(inn);
  const before = asked.length;
  playing.finishReply();
  await later(1000);
  expect(asked.length).toBeGreaterThan(before);
  playing.talk();
  await later(20_000);
  expect(asked.some((one) => isGiven(one))).toBe(false);
  expect(notes(inn)).toEqual([]);
});

test("in a story that is open to others nothing is given, shown or asked", async () => {
  const inn = await wishing();
  await inn.direct({ marks: false });
  await say(inn, "What a night.", 20_000);
  const [given] = inn.story.branch.filter(({ hints }) => hints.length > 0);
  expect(given).toBeDefined();
  inn.options.isShared = () => true;
  const [asked, directed] = [inn.asked.length, inn.directing.length];
  // The hint was given just before, so what became of it would be asked now.
  await say(inn, "And so cold.", 20_000);
  await inn.playing.rewrite(given!);
  await later(1000);
  const now = JSON.stringify([inn.asked.slice(asked), inn.directing.slice(directed)]);
  expect(inn.asked.length).toBeGreaterThan(asked + 1);
  expect(now).not.toContain("tune");
  expect(now).not.toContain(CALM);
});

test("the scene director can have it wait for a better moment", async () => {
  const inn = await wishing([...REPLIES], 12, 3);
  await inn.direct({ marks: false });
  inn.directions.push({ [CALM]: false }, {}, { [CALM]: true });
  await say(inn, "The roof is on fire!", 3000);
  await stop(inn);
  expect(inn.directing[0]?.asks.some((ask) => ask.startsWith(CALM))).toBe(true);
  expect(isGiven(inn.asked[0])).toBe(false);
  expect(notes(inn)).toEqual([]);
});

test("it is waited for no longer than a pause, and then the hint goes by the count alone", async () => {
  const inn = await wishing([...REPLIES], 12, 3);
  await inn.direct({ marks: false });
  inn.directions.push("never");
  await say(inn, "What a night.", 2500);
  expect(inn.asked).toHaveLength(0);
  await later(1000);
  expect(isGiven(inn.asked[0])).toBe(true);
  await stop(inn);
});

test("the first answer waits three seconds at most, and not once the user picks somebody", async () => {
  const waiting = async () => {
    const inn = await wishing([...REPLIES], 12, 15);
    await inn.direct({ marks: false });
    inn.directions.push("never");
    return inn;
  };
  const slow = await waiting();
  await say(slow, "What a night.", 2500);
  expect(slow.asked).toHaveLength(0);
  await later(1000);
  expect(slow.asked).toHaveLength(1);
  await stop(slow);

  const picked = await waiting();
  await say(picked, "What a night.", 500);
  expect(picked.asked).toHaveLength(0);
  picked.playing.call(picked.who.Pim);
  await later(300);
  expect(picked.asked).toHaveLength(1);
  expect(picked.playing.writing?.from ?? picked.story.branch.at(-1)!.from).toEqual(picked.who.Pim);
  await stop(picked);
});

test("what the user made of it is noted with their own message", async () => {
  const inn = await wishing();
  await inn.direct({ marks: false });
  inn.directions.push({ [CALM]: true });
  await say(inn, "What a night.", 20_000);
  inn.directions.length = 0;
  inn.directions.push({ [DOES]: "goes along" });
  await say(inn, "I know that tune!", 20_000);
  const mine = inn.story.branch.find(({ text }) => text === "I know that tune!");
  expect(mine?.hints).toEqual([{ hint: inn.first, what: "taken_up" }]);
});

test("a note comes too late for a message that was changed meanwhile", async () => {
  const inn = await wishing();
  const { story, playing } = inn;
  const mine = story.branch.at(-2)!;
  await story.alter(mine.id, (now) => ({ ...now, text: "Something else." }));
  playing.director["options"].hinted!(mine, [{ hint: inn.first, what: "taken_up" }]);
  await later(100);
  expect(notes(inn)).toEqual([]);
});

test("“What will be sent” covers the hint until spoilers are shown, and never shows the wish", async () => {
  const inn = await wishing();
  const from = { persona: inn.persona.id };
  const said = inn.story.message({ from, name: "", text: "What a night." }, inn.story.branch.at(-1)!.id);
  await inn.story.save([said], (now) => ({ ...now, newest: said.id }));
  const preview = inn.playing.preview("narrator");
  if (preview === "no_model") throw new Error(preview);
  const covered = explainRequest(preview, "narrator");
  expect(covered.spoils).toBe(true);
  expect(JSON.stringify(covered)).not.toContain(FIRST);
  const open = JSON.stringify(explainRequest(preview, "narrator", true));
  expect(open).toContain(FIRST);
  expect(open).not.toContain(WISH);
});
