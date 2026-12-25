import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { AiError } from "../ai";
import { isPerson } from "./story.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const REPLIES = [
  "Snow lies on the lantern.",
  "The kettle boils over again.",
  "A river candle burns low.",
  "Chess by the storm window.",
  "Wool and mountain bread.",
];
const NEXT = "Who should speak or act next";
const NEEDS = "What does this conversation need";
const PROMISE = "Does someone make a promise";

type Inn = Awaited<ReturnType<typeof playInn>>;
const open = (pause = 3) => playInn([...REPLIES], { limit: 5, pause });
async function stop({ playing }: Inn) {
  const stopped = playing.stop();
  await later(200);
  await stopped;
}
const speakers = ({ story }: Inn) =>
  story.branch.slice(1).map(({ from }) => (isPerson(from) ? "Sam" : story.nameOf(from)));

test("it picks who speaks next, and nobody else is asked", async () => {
  const inn = await open();
  await inn.direct();
  inn.directions.push({ [NEXT]: "Pim" }, { [NEXT]: "Osric" }, { [NEXT]: "Pim" }, { [NEXT]: "Osric" });
  // Otherwise chance decides who begins.
  inn.playing.chosen = inn.who.Marta;
  inn.playing.talk();
  await later(14_000);
  await stop(inn);
  const [, second, third, fourth] = speakers(inn);
  expect([second, third, fourth]).toEqual([
    expect.stringContaining("Pim"),
    expect.stringContaining("Osric"),
    expect.stringContaining("Pim"),
  ]);
  expect(inn.questions).toHaveLength(0);
  // Its answers do not make the pause any longer.
  expect(inn.asked.length).toBeGreaterThanOrEqual(4);
});

/** The inn, where two talk already. With one alone the rules know who answers. */
async function openTalking(pause = 3) {
  const inn = await open(pause);
  const { story, who } = inn;
  for (const from of [who.Marta, who.Pim]) {
    const said = story.message({ from, name: "", text: "It is late." }, story.branch.at(-1)!.id);
    await story.save([said], (now) => ({ ...now, newest: said.id }));
  }
  return inn;
}

/** Sends something that anybody there could answer, and gives who does. */
async function whoAnswers(inn: Inn, text = "What a night.", ms = 3500) {
  inn.playing.draft = text;
  const sent = inn.playing.send(undefined);
  await later(ms);
  await sent;
  const first = inn.story.branch.slice(inn.story.branch.findIndex((one) => one.text === text) + 1)[0];
  const from = first?.from ?? inn.playing.writing?.from;
  await stop(inn);
  return from;
}

test("it says who answers the user, where only chance would", async () => {
  for (const name of ["Marta", "Pim"] as const) {
    const inn = await openTalking();
    await inn.direct({ marks: false });
    inn.directions.push({ [NEXT]: name });
    expect(await whoAnswers(inn)).toEqual(inn.who[name]);
    expect(inn.directing[0]!.asks[0]).toContain(NEXT);
    // Once for the message, and not again for who answers it.
    expect(inn.directing.filter(({ asks }) => asks.some((ask) => ask.includes("Sam speaking")))).toHaveLength(1);
  }
});

test("a model that only picks is asked what to remember once it has said who answers", async () => {
  const inn = await openTalking();
  await inn.direct({ marks: true });
  inn.directions.push({ [NEXT]: "Pim", [PROMISE]: true }, { [NEXT]: "Marta", [PROMISE]: true });
  expect(await whoAnswers(inn, "I promise to come back in spring.")).toEqual(inn.who.Pim);
  const asked = inn.directing.map(({ asks }) => [NEXT, PROMISE].map((one) => asks.some((ask) => ask.startsWith(one))));
  expect(asked.slice(0, 2)).toEqual([[true, false], [false, true]]);
  expect(inn.story.branch.find(({ text }) => text.startsWith("I promise"))?.mark).toBe("promise");
});

test("a model that writes is asked both at once, because each request may cost money", async () => {
  const inn = await openTalking();
  await directByWriter(inn);
  await whoAnswers(inn);
  expect(inn.forms[0]).toContain(NEXT);
  expect(inn.forms[0]).toContain(PROMISE);
});

test("it is not asked who answers when the user names somebody", async () => {
  const inn = await openTalking();
  await inn.direct({ marks: false });
  inn.directions.push({ [NEXT]: "Marta" });
  expect(await whoAnswers(inn, "Pim, what a night.", 900)).toEqual(inn.who.Pim);
  expect(inn.directing.some(({ asks }) => asks.some((ask) => ask.includes("Sam speaking")))).toBe(false);
});

test("the answer to the user waits three seconds for it at most", async () => {
  const inn = await openTalking(10);
  await inn.direct({ marks: false });
  inn.directions.push("never");
  inn.playing.draft = "What a night.";
  const sent = inn.playing.send(undefined);
  await later(2500);
  expect(inn.asked).toHaveLength(0);
  await later(1000);
  expect(inn.asked).toHaveLength(1);
  await stop(inn);
  await sent;
});

test("the user does not wait for it again and again if it is too slow", async () => {
  const inn = await openTalking();
  await inn.direct({ marks: false });
  inn.directions.push("never", "never");
  await whoAnswers(inn);
  for (const isWaitedFor of [false, true]) {
    const before = inn.asked.length;
    inn.directions.length = 0;
    // The first of them is quick again, and only the next one is given time.
    inn.directions.push(...(isWaitedFor ? ["never" as const] : []));
    inn.playing.draft = "What a night.";
    const sent = inn.playing.send(undefined);
    await later(1000);
    expect(inn.asked.length > before).toBe(!isWaitedFor);
    await stop(inn);
    await sent;
  }
});

test("an answer that takes longer than the pause is not waited for", async () => {
  const inn = await open(2);
  await inn.direct();
  inn.directions.push("never", "never", "never");
  inn.playing.talk();
  await later(2500);
  expect(inn.asked).toHaveLength(1);
  await later(2500);
  expect(inn.asked).toHaveLength(2);
  await stop(inn);
});

test("the story goes on without it when it fails, and its page says so", async () => {
  const inn = await open();
  await inn.direct();
  const failure = () => new AiError("unreachable");
  inn.directions.push(failure(), failure());
  inn.playing.talk();
  await later(7000);
  expect(inn.asked).toHaveLength(2);
  expect(inn.playing.failure).toBeUndefined();
  expect(inn.playing.director.problem).toBeTruthy();
  await stop(inn);
});

test("it says that it waits only if somebody has to do something about it", async () => {
  const inn = await open();
  await inn.direct();
  const { director } = inn.playing;
  inn.directions.push(new AiError("unreachable"));
  inn.playing.talk();
  await later(2000);
  expect(director.waits).toBeUndefined();
  inn.directions.push(new AiError("out_of_credit", null, "tiny"));
  await later(4000);
  expect(director.waits).toContain("“tiny”");
  await stop(inn);
  await inn.direct({ model: { service: { own: crypto.randomUUID() }, model: "gone" } });
  expect(director.waits).toContain("not there");
});

test("it is asked nothing before the user allows it, or after they take that back", async () => {
  const inn = await open();
  await inn.direct();
  await inn.story.disallow(inn.decider.ref.service);
  expect(inn.playing.director.asking).toBe(inn.decider);
  inn.playing.talk();
  await later(7000);
  expect(inn.directing).toHaveLength(0);
  await stop(inn);
  await inn.story.allow(inn.decider.ref);
  inn.playing.talk();
  await later(4000);
  expect(inn.directing.length).toBeGreaterThan(0);
  await stop(inn);
});

test("a nudge goes into the next reply only, and what the user pressed goes first", async () => {
  const inn = await open();
  await inn.direct({ nudges: true });
  inn.directions.push(
    { [NEXT]: "Pim", [NEEDS]: "slow down" },
    { [NEXT]: "Osric", [NEEDS]: "raise the tension" },
  );
  inn.playing.talk();
  await later(3500);
  expect(inn.asked[0]).not.toMatch(/slow(er)?\b.*down|slow down/i);
  await later(3000);
  expect(inn.asked[1]).toMatch(/slow/i);
  // None twice in a row.
  expect(inn.directing[1]?.asks.some((ask) => ask.startsWith(NEEDS))).toBe(false);
  inn.playing.push = { own: "Somebody tells a joke about geese" };
  await later(3000);
  expect(inn.asked[2]).toContain("a joke about geese");
  expect(inn.asked[2]).not.toMatch(/raise the tension/i);
  expect(inn.playing.push).toBeUndefined();
  await later(3000);
  expect(inn.asked[3]).not.toContain("a joke about geese");
  await stop(inn);
});

test("it marks a message worth remembering, and no mark of the user's is changed", async () => {
  const inn = await open();
  await inn.direct({ marks: true });
  inn.directions.push({ [PROMISE]: true });
  inn.playing.draft = "Pim, I promise to come back in spring.";
  await inn.playing.send(undefined);
  await later(1000);
  const mine = inn.story.branch.find(({ text }) => text.startsWith("Pim, I promise"))!;
  expect(mine.mark).toBe("promise");
  // The reply did not wait.
  expect(inn.asked).toHaveLength(1);
  expect(inn.directing[0]?.asks.some((ask) => ask.startsWith(NEXT))).toBe(false);
  await stop(inn);
});

test("a message that was changed meanwhile gets no mark", async () => {
  const inn = await open();
  await inn.direct({ marks: true });
  let answer = () => {};
  const waits = new Promise<void>((done) => (answer = done));
  const { decide } = inn.playing.director["options"];
  inn.playing.director["options"].decide = async (...from) => {
    await waits;
    return decide(...from);
  };
  inn.directions.push({ [PROMISE]: true });
  inn.playing.draft = "Pim, I promise to come back in spring.";
  await inn.playing.send(undefined);
  await later(100);
  const mine = inn.story.branch.find(({ text }) => text.startsWith("Pim, I promise"))!;
  await inn.story.edit(mine.id, "I might come back.");
  answer();
  await later(1000);
  expect(inn.story.branch.some(({ mark }) => mark)).toBe(false);
  await stop(inn);
});

/** The number that a form gives to an answer of the question that begins like this. */
function numberOf(form: string, ask: string, name: string): string {
  const question = form.split("\n\nQuestion ").find((part) => part.includes(ask))!;
  const answer = question.split("\n").find((line) => line.includes(` = ${name}`))!;
  return `${question.split(":")[0]}: ${answer.split(" ")[0]}`;
}
const LORE = "Which background knowledge";

/** Has the model that writes the story direct it too. */
const directByWriter = ({ story, model }: Inn) =>
  story.save([], (now) => ({ ...now, director: { ...now.director, model: model.ref } }));

test("a model that writes can direct too, with one form for everything", async () => {
  const inn = await open();
  await directByWriter(inn);
  expect(inn.playing.director.writes).toBe(true);
  inn.fills.push((form) =>
    ["Sure!", numberOf(form, NEXT, "Pim"), numberOf(form, LORE, "The white hare")].join("\n"),
  );
  inn.playing.chosen = inn.who.Marta;
  inn.playing.talk();
  await later(6500);
  await stop(inn);
  expect(speakers(inn)[1]).toContain("Pim");
  // One request for the first reply, about lore too, and that comes in with the next.
  expect(inn.forms[0]).toContain(LORE);
  expect(inn.forms.filter((form) => form.includes(NEXT))).toHaveLength(inn.forms.length);
  expect(inn.asked[0]).not.toContain("a white hare sits in your light");
  expect(inn.asked[1]).toContain("a white hare sits in your light");
  // Nothing that it writes is shown or kept.
  expect(JSON.stringify(inn.story.branch)).not.toContain("Sure!");
  expect(inn.directing).toHaveLength(0);
});

test("the small model picks lore after it has said who is next, and only for a new list", async () => {
  const inn = await open();
  await inn.direct();
  inn.lore.push("The white hare");
  inn.playing.chosen = inn.who.Marta;
  inn.playing.talk();
  await later(3500);
  expect(inn.directing[0]?.asks.some((ask) => ask.startsWith(LORE))).toBe(false);
  expect(inn.loreAsked).toHaveLength(1);
  await later(9000);
  await stop(inn);
  expect(inn.asked[1]).toContain("a white hare sits in your light");
  const lists = inn.loreAsked.map(({ names }) => [...names].sort().join());
  lists.slice(1).forEach((list, at) => expect(list).not.toBe(lists[at]));
});

test("no lore is asked for when the story has that switched off", async () => {
  const inn = await open();
  await inn.direct();
  await inn.story.save([], (now) => ({ ...now, lore_fits: false }));
  inn.playing.talk();
  await later(7000);
  await stop(inn);
  expect(inn.directing.length).toBeGreaterThan(0);
  expect(inn.loreAsked).toHaveLength(0);
});

test("what is no number is no answer, and the page says so", async () => {
  const inn = await open();
  await directByWriter(inn);
  inn.fills.push("I cannot help with that.", "I cannot help with that.", "I cannot help with that.");
  inn.playing.talk();
  await later(7000);
  expect(inn.asked).toHaveLength(2);
  expect(inn.playing.failure).toBeUndefined();
  expect(inn.playing.director.problem).toMatch(/numbers/);
  expect(inn.playing.director.problem).not.toContain("cannot help");
  await stop(inn);
});

test("closing the story ends what it was asked", async () => {
  const inn = await open();
  await inn.direct();
  let ended: unknown;
  inn.playing.director["options"].decide = (_target, _state, _questions, _readers, signal) =>
    new Promise((_, fail) =>
      signal!.addEventListener("abort", () => {
        ended = signal!.aborted;
        fail(signal!.reason);
      }),
    );
  inn.playing.talk();
  await later(3500);
  inn.playing.close();
  await later(0);
  expect(ended).toBe(true);
  expect(inn.playing.director.problem).toBeUndefined();
});

/** Sam wishes for something, and the newest reply was given the hint. */
async function withHint(inn: Inn) {
  const HINT = crypto.randomUUID();
  const sam = inn.persona;
  const hints = [{ id: HINT, text: "somebody hums a dance tune" }];
  const wish = { id: crypto.randomUUID(), text: "To be asked to dance", on: true, covered: false, hints };
  const { collection, parent } = inn.store.items.get(sam.id)!;
  await inn.store.saveAll([{ id: sam.id, collection, parent, content: { ...sam, wishes: [wish] } }]);
  await vi.waitFor(() => expect(JSON.stringify(inn.story.persona)).toContain("asked to dance"));
  const given = inn.story.branch.at(-1)!;
  await inn.story.alter(given.id, (now) => ({ ...now, hints: [{ hint: HINT, what: "given" }] }));
  const noted: unknown[] = [];
  inn.playing.director["options"].hinted = (message, notes) => noted.push(message.text, ...notes);
  return { HINT, noted };
}
const CALM = "Is the scene calm";
const DOES = "What does Sam do in the last message about this";

test("it says what became of a hint, and whether this is the moment for the next", async () => {
  const inn = await open();
  await inn.direct({ marks: false });
  const { HINT, noted } = await withHint(inn);
  const { director } = inn.playing;
  const look = director.look.bind(director);
  const asks: unknown[] = [];
  director.look = (...given) => {
    const found = look(given[0], given[1], given[2], given[3], given[4], given[5], true);
    asks.push(found);
    return found;
  };
  inn.directions.push({ [DOES]: "goes along", [CALM]: true });
  inn.playing.draft = "I know that tune!";
  const sent = inn.playing.send(undefined);
  await later(4000);
  await stop(inn);
  await sent;
  expect(inn.directing[0]!.asks.slice(-2)).toEqual([
    `${DOES}: somebody hums a dance tune?`,
    `${CALM} at the end of the last message?`,
  ]);
  expect(noted).toEqual(["I know that tune!", { hint: HINT, what: "taken_up" }]);
  expect(asks[0]).toMatchObject({ isMoment: true });
  // The wish itself goes nowhere, and no voice reads what the hint is.
  expect(JSON.stringify([inn.directing, inn.asked])).not.toContain("asked to dance");
  expect(JSON.stringify(inn.asked)).not.toContain("dance tune");
});

test("it is not asked about hints together with lore, or when none is there", async () => {
  const inn = await open();
  await directByWriter(inn);
  await withHint(inn);
  inn.playing.draft = "Is the hare back?";
  const sent = inn.playing.send(undefined);
  await later(4000);
  await stop(inn);
  await sent;
  const about = inn.forms.filter((form) => form.includes(DOES));
  expect(about).toHaveLength(1);
  expect(about[0]).not.toContain(LORE);
  expect(inn.forms.filter((form) => form.includes(CALM))).toHaveLength(0);
});

test("while the scene is not calm, it is asked about that at every third message", async () => {
  const inn = await open(1);
  await inn.direct({ marks: false });
  const { director } = inn.playing;
  const look = director.look.bind(director);
  const moments: (boolean | undefined)[] = [];
  director.look = (...given) => {
    const found = look(given[0], given[1], given[2], given[3], given[4], given[5], true);
    void later(0).then(() => moments.push(found?.isMoment));
    return found;
  };
  inn.directions.push(...Array.from({ length: 8 }, () => ({ [NEXT]: "Pim", [CALM]: false })));
  inn.playing.talk();
  await later(12_000);
  await stop(inn);
  const asked = inn.directing.map(({ asks }) => asks.some((ask) => ask.startsWith(CALM)));
  expect(asked.slice(0, 4)).toEqual([true, false, false, true]);
  // It keeps saying no in between.
  expect(moments.slice(0, 4)).toEqual([false, false, false, false]);
});
