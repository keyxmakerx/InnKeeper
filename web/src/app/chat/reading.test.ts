import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Playing } from "./playing.svelte";
import { Reading } from "./reading.svelte";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const TEXT = "The kettle sings and somebody laughs in the kitchen. ".repeat(4).trim();

function begin(speed = 20) {
  const reading = new Reading(() => speed);
  reading.show("a");
  return { reading, seen: (text = TEXT) => reading.textOf("a", text) };
}

test("a reply that is there at once appears word by word, and then there is time to read it", async () => {
  const { reading, seen } = begin();
  reading.come("a", TEXT);
  expect(seen()).toBe("The ");
  await later(2000);
  expect(seen().length).toBeGreaterThan(50);
  expect(seen().length).toBeLessThan(75);
  expect(seen()).toMatch(/\s$/);
  await later(6000);
  expect(seen()).toBe(TEXT);
  expect(reading.isAppearing("a")).toBe(false);
  // 211 letters at 20 a second.
  expect(reading.rest).toBeGreaterThan(2000);
  await later(3000);
  expect(reading.rest).toBe(0);
});

test("one that comes slower than it is read is shown as it comes, and has been read by then", async () => {
  const { reading, seen } = begin();
  for (let to = 10; to < TEXT.length; to += 10) {
    reading.come("a", TEXT.slice(0, to));
    await later(1000);
    expect(seen(TEXT.slice(0, to))).toBe(TEXT.slice(0, to));
  }
  expect(reading.rest).toBe(0);
});

test("all of it can be seen at once, with what is still to come", () => {
  const { reading, seen } = begin();
  reading.come("a", TEXT.slice(0, 100));
  reading.all();
  expect(seen(TEXT.slice(0, 100))).toBe(TEXT.slice(0, 100));
  reading.come("a", TEXT);
  expect(seen()).toBe(TEXT);
  expect(reading.rest).toBeGreaterThan(9000);
  reading.end();
  expect(reading.rest).toBe(0);
});

test("“All at once” waits for nothing, and other messages are never cut", () => {
  const { reading, seen } = begin(Infinity);
  reading.come("a", TEXT);
  expect([seen(), reading.rest]).toEqual([TEXT, 0]);
  const slow = begin().reading;
  slow.come("a", TEXT);
  expect(slow.textOf("b", TEXT)).toBe(TEXT);
});

test("without spaces it appears sign by sign", async () => {
  const { reading, seen } = begin();
  const text = "雪が静かに降っている。".repeat(8);
  reading.come("a", text);
  await later(1000);
  expect(seen(text).length).toBeGreaterThan(5);
  expect(seen(text).length).toBeLessThan(20);
});

test("only the words that finish a reply appear, and another try begins anew", async () => {
  const reading = new Reading(() => 20);
  reading.show("a", "Once upon a ");
  reading.come("a", `Once upon a ${TEXT}`);
  expect(reading.textOf("a", `Once upon a ${TEXT}`)).toBe("Once upon a The ");
  await later(1000);
  reading.come("a", "Never again, says Marta.");
  expect(reading.textOf("a", "Never again, says Marta.")).toBe("Never ");
});

// In a story

const SAID = `${TEXT}\n[Next: Marta Quill]`;
const OTHER = "Snow taps against every window while old boots dry beside a dying fire. ".repeat(3).trim();

async function play(answers: Answer[], pause = 3) {
  const inn = await playInn(answers, { limit: 5, pause });
  inn.playing.close();
  const playing = new Playing({ ...inn.options, speed: () => 20 });
  await playing.open();
  playing.draft = "Good evening.";
  const sent = playing.send(undefined);
  await later(200);
  await sent;
  const { story, reading } = playing;
  /** What the newest reply says on the screen. */
  const seen = () => {
    const now = playing.writing;
    if (now && !now.coming) return reading.textOf(now.id, now.text);
    const { id, text } = story.branch.at(-1)!;
    return reading.textOf(id, text);
  };
  return { ...inn, playing, story, reading, seen };
}

test("a quick reply is saved at once, and the next is asked for once it has been read", async () => {
  const { asked, story, seen } = await play([SAID, OTHER]);
  expect(story.branch.at(-1)!.text).toBe(TEXT);
  expect(seen().length).toBeLessThan(20);
  await later(8000);
  expect(asked).toHaveLength(1);
  await later(4000);
  expect(asked).toHaveLength(2);
});

test("whoever reads faster goes on at once", async () => {
  const { asked, playing, seen } = await play([SAID, OTHER]);
  await later(500);
  playing.goAhead();
  expect(seen()).toBe(TEXT);
  await later(300);
  expect(asked).toHaveLength(2);
  // Only that once.
  expect(playing.here.hurried).toBe(false);
});

test("a model that thinks for long does so while the last reply is being read", async () => {
  const slow = (text: string, ms: number) => ({
    waits: new Promise<string>((done) => setTimeout(() => done(text), ms)),
  });
  const { asked, answers, playing, story, seen } = await play([slow(SAID, 6000)]);
  answers.push(slow(OTHER, 16_000));
  await later(6000);
  expect(story.branch.at(-1)!.text).toBe(TEXT);
  expect(asked).toHaveLength(1);
  await later(5500);
  expect(asked).toHaveLength(2);
  // The last reply stays until the first word of the next one.
  expect(playing.writing?.coming).toBe(true);
  await later(2500);
  expect(seen()).toBe(TEXT);
  expect(playing.upNext).toEqual(playing.writing?.from);
  await later(4000);
  expect(playing.writing?.coming ?? false).toBe(false);
  expect(story.branch.at(-1)!.text).toBe(OTHER);
  expect(seen()).not.toBe(OTHER);
});

test("whoever cuts in has heard what was on the screen, and nothing that was not", async () => {
  const { playing, story, answers } = await play([{ begins: TEXT }]);
  await later(3000);
  const { id, text } = playing.writing!;
  const heard = playing.reading.textOf(id, text);
  expect(heard.length).toBeLessThan(TEXT.length);
  answers.push("Hush.");
  playing.draft = "Quiet!";
  const sent = playing.send(undefined);
  await later(500);
  await sent;
  const reply = story.find(id)!;
  expect([reply.text, reply.ended]).toEqual([heard.trim(), "interrupted"]);
});

/** Marta took long, so the next is asked early. It is quick, and there before she has been read. */
async function early() {
  const slow = new Promise<string>((done) => setTimeout(() => done(SAID), 9000));
  const inn = await play([{ waits: slow }, OTHER]);
  await later(13_000);
  expect(inn.asked).toHaveLength(2);
  expect(inn.playing.coming).toMatchObject({ coming: true, text: OTHER });
  expect(inn.story.branch.at(-1)!.text).toBe(TEXT);
  return inn;
}

test("a reply that waits for the last one to be read is dropped if the user speaks first", async () => {
  const { playing, story, answers } = await early();
  playing.draft = "Quiet!";
  await later(20_000);
  expect(playing.coming).toBeDefined();
  answers.push("Hush.");
  const sent = playing.send(undefined);
  await later(500);
  await sent;
  expect(playing.coming).toBeUndefined();
  expect(story.branch.map(({ text }) => text)).not.toContain(OTHER);
  expect(story.branch.at(-1)!.text).toBe("Hush.");
});

test("Pause holds it, and so does what covers the story", async () => {
  const { playing, story } = await early();
  playing.hold();
  await later(20_000);
  expect(story.branch.at(-1)!.text).toBe(TEXT);
  playing.covered = true;
  playing.hold();
  await later(5000);
  expect(story.branch.at(-1)!.text).toBe(TEXT);
  playing.covered = false;
  await later(500);
  expect(story.branch.at(-1)!.text).toBe(OTHER);
});

test("whoever is picked speaks in its place, and picking the same one changes nothing", async () => {
  const { playing, story, answers, asked } = await early();
  playing.call(playing.coming!.from);
  expect(playing.chosen).toBeUndefined();
  expect(playing.coming).toBeDefined();
  answers.push("The wind howls.");
  playing.call("narrator");
  await later(12_000);
  expect(asked.length).toBeGreaterThan(2);
  expect(story.branch.map(({ text }) => text)).not.toContain(OTHER);
  const after = story.branch.findIndex(({ text }) => text === TEXT) + 1;
  expect(story.branch[after]).toMatchObject({ from: "narrator", text: "The wind howls." });
  expect(playing.chosen).toBeUndefined();
});

test.each(["speaker", "listener"])("it is dropped if the %s leaves while it is held", async (who) => {
  const { playing, story, answers, asked } = await early();
  const { character } = playing.coming!.from as { character: string };
  const isGone = (piece: string) => (piece === character) === (who === "speaker");
  const gone = story.saved!.cast.map(({ piece }) => piece).filter(isGone);
  expect(gone.length).toBeGreaterThan(0);
  answers.push("The wind howls.");
  playing.covered = true;
  await story.trySave([], (now) => ({
    ...now,
    cast: now.cast.map((one) => (isGone(one.piece) ? { ...one, place: "away" } : one)),
  }));
  await later(20_000);
  // Nobody else is asked while it is held.
  expect([playing.coming, asked.length]).toEqual([undefined, 2]);
  playing.covered = false;
  await later(20_000);
  const since = story.branch.slice(story.branch.findIndex(({ text }) => text === TEXT) + 1);
  expect(since.map(({ text }) => text)).not.toContain(OTHER);
  for (const { from, present } of since) {
    expect(gone).not.toContain((from as { character?: string }).character);
    expect(gone.filter((one) => (present as { known: string[] }).known.includes(one))).toEqual([]);
  }
});

test("a change that is neither about who is there nor about turns costs no reply", async () => {
  const { playing, story } = await early();
  playing.covered = true;
  await story.trySave([], (now) => ({ ...now, talk: { ...now.talk, limit: now.talk.limit + 1 } }));
  await later(500);
  playing.covered = false;
  await later(8000);
  expect(story.branch.map(({ text }) => text)).toContain(OTHER);
});

test("Stop drops it and ends the talk", async () => {
  const { playing, story } = await early();
  const stopped = playing.stop();
  await later(500);
  await stopped;
  expect([playing.stretch, playing.coming, playing.writing]).toEqual([undefined, undefined, undefined]);
  expect(story.branch.at(-1)!.text).toBe(TEXT);
});

test("“Go on” brings it at once", async () => {
  const { playing, story } = await early();
  playing.goAhead();
  await later(300);
  expect(story.branch.at(-1)!.text).toBe(OTHER);
});

test.each(["Hm", "[Hm"])("the first letters of a reply that nobody has seen are not kept: %s", async (begins) => {
  const slow = new Promise<string>((done) => setTimeout(() => done(SAID), 9000));
  const { playing, story, answers, asked } = await play([{ waits: slow }, { begins }]);
  await later(13_000);
  expect(asked).toHaveLength(2);
  expect(playing.coming).toBeDefined();
  answers.push("Hush.");
  playing.draft = "Quiet!";
  const sent = playing.send(undefined);
  await later(500);
  await sent;
  expect(story.branch.slice(-3).map(({ text }) => text)).toEqual([TEXT, "Quiet!", "Hush."]);
});
