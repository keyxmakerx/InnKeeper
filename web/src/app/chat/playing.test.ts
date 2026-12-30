import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { forLedger, RoleplayLedger } from "../../engine/ledger";
import type { LedgerLine } from "../../protocol/LedgerLine";
import { AiError } from "../ai";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);
/** Replies that are different enough not to end the talk. */
const talkOf = (count: number, last = "") =>
  Array.from({ length: count }, (_, at) => `${WORDS.slice(at * 4, at * 4 + 4).join(" ")}.${last}`);
const WORDS =
  "snow lantern kettle boots river candle ladle chess parcel storm window chimney blanket stairs harbour button ledger salt courier hearth wool wind mountain door supper bread copper mirror violin garden winter feather anchor barrel compass pepper saddle thunder velvet whistle".split(
    " ",
  );
const SMALL_TALK = "\n[Next: Marta Quill]";

type Inn = Awaited<ReturnType<typeof playInn>>;
async function say({ playing }: Inn, text: string) {
  playing.draft = text;
  const sent = playing.send(undefined);
  await later();
  await sent;
}

test("a message is answered, and the usual number is never passed", async () => {
  const inn = await playInn(talkOf(9, SMALL_TALK));
  await say(inn, "Good evening.");
  await later(20_000);
  expect(inn.asked).toHaveLength(3);
  expect(inn.playing.ended).toMatchObject({ why: "number", talk: false });
  expect(inn.playing.draft).toBe("");
  expect(inn.asked[0]).toContain("Good evening.");
  expect(inn.asked[0]).toContain("Tall.");
});

test.each([
  ["that never says who is next", talkOf(40)],
  ["that always goes on", talkOf(40, SMALL_TALK)],
])("“Let them talk” stops at its limit with a model %s", async (_, answers) => {
  const inn = await playInn(answers);
  inn.playing.talk();
  await later(120_000);
  expect(inn.playing.stretch).toBeUndefined();
  expect(inn.playing.ended).toMatchObject({ why: "number", talk: true });
  expect(inn.playing.ended?.ids).toHaveLength(5);
  expect(inn.story.branch).toHaveLength(6);
  expect(inn.story.branch[1]?.begins_stretch).toBe(true);
  expect(inn.story.branch[2]?.begins_stretch).toBe(false);
});

test("the question about who is next is given up after five seconds", async () => {
  const [one, two, three] = talkOf(3);
  const inn = await playInn([one!, two!, three!]);
  inn.picks.push("never", "never");
  inn.playing.talk();
  await later(4000);
  expect(inn.story.branch).toHaveLength(2);
  await later(2000);
  expect(inn.story.branch).toHaveLength(3);
  await inn.playing.stop();
});

test.each([
  ["user", " Well, Sam?\n[Next: Sam]"],
  ["rest", "\n[Next: nobody]"],
])("they stop by themselves: %s", async (why, end) => {
  const [one, two, three] = talkOf(3);
  const inn = await playInn([one + SMALL_TALK, two + SMALL_TALK, three + end]);
  inn.picks.push(...Array.from({ length: 3 }, () => pick("has come to rest")));
  inn.playing.talk();
  await later(30_000);
  expect(inn.playing.ended).toMatchObject({ why });
  expect(inn.asked).toHaveLength(3);
  expect(inn.story.branch.map(({ text }) => text).join()).not.toContain("Next:");
});

/** Answers a question who is next with the entry that has these words. Earlier
 * ones, which chance can bring, do not have them all and get no usable answer. */
const pick = (words: string) => (asked: string) =>
  asked.split("\n").find((line) => /^\d+\. /.test(line) && line.includes(words))?.split(".")[0] ?? "?";

test("one reply that says it is over does not end the talk by itself", async () => {
  const [one, two, three, four] = talkOf(4);
  const [toUser, toNobody] = ["\n[Next: Sam]", "\n[Next: nobody]"];
  const play = async (ends: string[], picks: Answer[] = []) => {
    const answers = [one! + ends[0], two! + ends[1], three! + ends[2], four! + (ends[3] ?? "")];
    const inn = await playInn([...answers, ...talkOf(6).slice(4)]);
    inn.picks.push(...picks);
    inn.playing.talk();
    await later(60_000);
    return { why: inn.playing.ended?.why, count: inn.playing.ended?.ids.length };
  };
  // Two replies in a row, or one and the question.
  expect(await play(["", toUser, toUser])).toEqual({ why: "user", count: 3 });
  expect(await play(["", toNobody, toNobody])).toEqual({ why: "rest", count: 3 });
  const waits = () => pick("waits for Sam");
  expect(await play(["", "", toUser], [waits(), waits(), waits()])).toEqual({ why: "user", count: 3 });
  // Without a usable answer they go on to the limit.
  expect(await play(["", "", toUser])).toEqual({ why: "number", count: 5 });
  expect(await play(["", "", toNobody, SMALL_TALK])).toEqual({ why: "number", count: 5 });
});

const NIGHT = "The snow falls on the roof and the door stays shut all night.";
/** A first reply, the same again, and then `more`. */
const repeating = async (...more: Answer[]) => {
  const inn = await playInn([NIGHT, NIGHT, ...more]);
  inn.playing.talk();
  await later(1100);
  return inn;
};

test("a reply that says the same again is written once more, and only the new one is kept", async () => {
  const [one, two, three] = talkOf(3);
  const inn = await repeating(one!, two!, three!, talkOf(4)[3]!);
  await later(60_000);
  expect(inn.playing.ended).toMatchObject({ why: "number" });
  expect(inn.playing.ended?.ids).toHaveLength(5);
  expect(inn.asked).toHaveLength(6);
  expect(inn.asked[2]!.split("\n")[0]).toBe(inn.asked[1]!.split("\n")[0]);
  expect(inn.asked[2]).not.toBe(inn.asked[1]);
  expect(inn.story.branch.filter(({ text }) => text === NIGHT)).toHaveLength(1);
  // Not kept as a version either.
  expect(inn.story.versions(inn.story.branch[2]!)).toHaveLength(1);
});

test.each<[string, Answer]>([
  ["is empty", " **"],
  ["fails", new AiError("unreachable")],
  ["is refused", new AiError("refused")],
])("if the second try %s, the first one stands", async (_, answer) => {
  const inn = await repeating(answer);
  await later(60_000);
  expect(inn.playing.failure).toBeUndefined();
  expect(inn.playing.ended).toMatchObject({ why: "repeats" });
  expect(inn.asked).toHaveLength(3);
  expect(inn.story.branch.slice(1).map(({ text }) => text)).toEqual([NIGHT, NIGHT]);
});

test("what is hidden while a reply is prepared or written again is not sent", async () => {
  const inn = await playInn([NIGHT]);
  const { playing, asked, answers, story } = inn;
  const first = story.branch[0]!;
  const words = first.text.slice(0, 30);
  answers.push(() => {
    // Typing holds the second try back.
    playing.draft = "I";
    return NIGHT;
  }, talkOf(1)[0]!);
  playing.talk();
  await later(20_000);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain(words);
  await story.hide(first.id, true);
  playing.draft = "";
  await later(500);
  expect(asked[2]).toContain("This is an ongoing roleplay");
  expect(asked[2]).not.toContain(words);

  const other = await playInn(talkOf(1));
  const hidden = other.story.branch[0]!;
  vi.spyOn(other.playing.memory, "prepare").mockImplementation(async () => {
    await other.story.hide(hidden.id, true);
  });
  await say(other, "Good evening.");
  expect(other.asked[0]).toContain("Good evening.");
  expect(other.asked[0]).not.toContain(words);
});

test("a second try waits while it is held, and stopping keeps what was there", async () => {
  const inn = await playInn([NIGHT]);
  const { playing, asked, answers, story } = inn;
  answers.push(() => {
    // The user begins to type while it is being written.
    playing.draft = "I";
    return NIGHT;
  }, "never");
  playing.talk();
  await later(60_000);
  expect(asked).toHaveLength(2);
  playing.draft = "";
  await later(500);
  expect(asked).toHaveLength(3);
  // The words stay on screen until there are new ones.
  expect(playing.writing?.text).toBe(NIGHT);
  await playing.stop();
  expect(story.branch.slice(1).map(({ text }) => text)).toEqual([NIGHT, NIGHT]);
});

test("a reply without words is tried again, and is never stored or counted", async () => {
  const empty = " **\n[Next: Pim Hallow]";
  const inn = await playInn(["", empty, ...talkOf(9, SMALL_TALK)]);
  await say(inn, "Marta, are you there?");
  await later(20_000);
  expect(inn.asked).toHaveLength(4);
  expect(inn.playing.ended?.ids).toHaveLength(2);
  // The same one twice, without asking who is next the second time.
  expect(inn.asked[0]).toContain("[Next:");
  expect(inn.asked[1]).toContain("Write Marta Quill's next reply");
  expect(inn.asked[1]).not.toContain("[Next:");
  expect(inn.asked[2]).not.toContain("Write Marta Quill's next reply");
  expect(inn.story.branch.every(({ text }) => text.trim().length > 5)).toBe(true);
});

test("after three replies without words it stops, and trying again starts afresh", async () => {
  const inn = await playInn(["", "", "", "", ...talkOf(9, SMALL_TALK)]);
  const { playing, asked, story } = inn;
  await say(inn, "Marta, are you there?");
  await later(20_000);
  expect(asked).toHaveLength(3);
  expect(playing.failure).toMatchObject({ problem: "empty", task: { speaker: inn.who.Marta } });
  expect(story.branch.at(-1)?.text).toBe("Marta, are you there?");
  playing.retry();
  await later(20_000);
  expect(playing.failure).toBeUndefined();
  expect(asked[4]).toContain("Write Marta Quill's next reply");
  expect(story.branch.at(-1)).toMatchObject({ from: inn.who.Marta, text: "snow lantern kettle boots." });

  // Whoever was picked is not replaced by somebody else.
  const picked = await playInn(["", "", ...talkOf(3)]);
  picked.playing.call(picked.who.Pim);
  await later(20_000);
  expect(picked.asked).toHaveLength(2);
  expect(picked.playing.failure).toMatchObject({ problem: "empty", task: { speaker: picked.who.Pim } });
});

test("they stop when they repeat themselves", async () => {
  const same = `The snow falls on the roof and the door stays shut all night.${SMALL_TALK}`;
  const inn = await playInn(Array.from({ length: 9 }, () => same));
  inn.playing.talk();
  await later(30_000);
  expect(inn.playing.ended?.why).toBe("repeats");
});

test("nothing is asked while it is held, and the count goes on", async () => {
  const inn = await playInn(talkOf(9, SMALL_TALK), { limit: 5, pause: 3 });
  const { playing, asked } = inn;
  playing.talk();
  await later(4000);
  expect(asked).toHaveLength(1);
  const holds: [() => void, () => void][] = [
    [() => playing.hold(), () => playing.hold()],
    [() => (playing.mine = true), () => playing.hold()],
    [() => (playing.covered = true), () => (playing.covered = false)],
    [() => (playing.draft = "I"), () => (playing.draft = "")],
    [() => playing.away(), () => playing.hold()],
  ];
  for (const [hold, go] of holds) {
    const before = asked.length;
    hold();
    await later(60_000);
    expect(asked).toHaveLength(before);
    go();
    await later(3300);
    expect(asked.length).toBe(Math.min(before + 1, 5));
  }
  await later(20_000);
  expect(playing.ended?.ids).toHaveLength(5);
});

test("a tap gives one reply, and a second tap takes it back", async () => {
  const inn = await playInn(talkOf(3, SMALL_TALK), { limit: 5, pause: 3 });
  const { playing, who, asked, story } = inn;
  playing.call(who.Pim);
  await later(1000);
  playing.call(who.Pim);
  await later(10_000);
  expect(asked).toHaveLength(0);
  expect(playing.stretch).toBeUndefined();
  playing.call(who.Pim);
  await later(10_000);
  expect(asked).toHaveLength(1);
  expect(story.branch.at(-1)?.from).toEqual(who.Pim);
  expect(playing.chosen).toBeUndefined();
});

test("whoever is tapped goes before the one named by the model, once", async () => {
  const inn = await playInn(talkOf(9, "\n[Next: Osric Vane]"), { limit: 5, pause: 3 });
  const { playing, who, story } = inn;
  playing.call(who.Marta);
  await later(4000);
  playing.talk();
  await later(3500);
  playing.call(who.Pim);
  await later(3500);
  expect(story.branch.at(-1)?.from).toEqual(who.Pim);
  await later(3500);
  expect(story.branch.at(-1)?.from).toEqual(who.Osric);
  const stopped = playing.stop();
  await later(200);
  await stopped;
  expect(playing.ended?.why).toBe("stopped");
});

test("a failure ends it, nothing is tried again by itself, and the count is kept", async () => {
  const [one, two, three] = talkOf(3, SMALL_TALK);
  const inn = await playInn([one!, new AiError("unreachable"), two!, three!]);
  const { playing, asked } = inn;
  playing.talk();
  await later(60_000);
  expect(asked).toHaveLength(2);
  expect(playing.failure?.problem).toBe("unreachable");
  playing.retry();
  await later(60_000);
  expect(playing.ended?.ids).toHaveLength(5);
});

test("a service that was never allowed is not sent anything", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, readers: [] }));
  await say(inn, "Hello?");
  expect(inn.asked).toEqual([]);
  expect(inn.playing.asking?.model.name).toBe("small");
  await inn.playing.allow();
  await later();
  expect(inn.asked.length).toBeGreaterThan(0);
});

test("taking back goes to before the talk, and keeps the user's message", async () => {
  const inn = await playInn(talkOf(9, SMALL_TALK));
  await say(inn, "Good evening.");
  await later(20_000);
  await inn.playing.takeBack();
  expect(inn.story.branch.at(-1)?.text).toBe("Good evening.");
  expect(inn.playing.ended).toBeUndefined();
});

test("a message that cannot be saved stays in the box, and nothing is asked", async () => {
  const inn = await playInn();
  inn.store.fails = true;
  await say(inn, "Good evening.");
  expect(inn.playing.draft).toBe("Good evening.");
  expect(inn.story.unsaved).toBeDefined();
  expect(inn.asked).toEqual([]);
});

test("what only one character may know is sent to nobody else's AI", async () => {
  const inn = await playInn();
  const { story, playing, asked } = inn;
  for (const voice of Object.values(inn.who)) {
    playing.call(voice);
    await later();
    const prompt = asked.at(-1)!;
    for (const { id, sections } of story.pieces.values()) {
      const own = sections.filter(({ reader }) => reader === "character");
      if (id !== playing.story.saved!.playing) expect(own.length).toBeGreaterThan(0);
      for (const { text } of own) {
        expect(prompt.includes(text.slice(0, 40))).toBe(id === voice.character);
      }
    }
  }
  expect(asked).toHaveLength(3);
});

test("closing the store lets go of every word, also in the middle of a reply", async () => {
  const inn = await playInn(["never"]);
  await say(inn, "Good evening.");
  expect(inn.playing.writing).toBeDefined();
  inn.playing.draft = "and";
  inn.store.close();
  await later();
  const { playing, story } = inn;
  expect(story.state).toBe("closed");
  expect([story.saved, playing.writing, playing.stretch, playing.failure]).toEqual(
    Array(4).fill(undefined),
  );
  expect([story.branch, playing.draft, story.pieces.size, story.books]).toEqual([[], "", 0, []]);
  expect(inn.asked).toHaveLength(1);
});

test("whoever comes in during a reply has not heard it", async () => {
  const inn = await playInn([{ begins: "The key is under the stone, behind the well." }]);
  const { story, playing } = inn;
  const pim = inn.who.Pim.character;
  const place = (where: "nearby" | "stage") =>
    story.trySave([], (now) => ({
      ...now,
      cast: now.cast.map((one) => (one.piece === pim ? { ...one, place: where } : one)),
    }));
  await place("nearby");
  playing.draft = "Quick, before Pim comes.";
  void playing.send(undefined);
  await later(100);
  await place("stage");
  await playing.stop();
  const last = story.branch.at(-1)!;
  expect(last.text).toContain("under the stone");
  expect(last.present).toMatchObject({ known: expect.not.arrayContaining([pim]) });
  playing.draft = "Hello, Pim.";
  void playing.send(undefined);
  await later(100);
  expect(story.branch.at(-1)?.present).toMatchObject({ known: expect.arrayContaining([pim]) });
  await playing.stop();
});

test("tired words that stand alone wait three seconds at most for what follows", async () => {
  const lone = "“For you?” She puts the kettle down.";
  const inn = await playInn([{ begins: lone }]);
  const { playing } = inn;
  Object.assign(inn.options, { tired: { phrases: ["For you"], loaded: Promise.resolve() } });
  playing.draft = "Have you got a minute?";
  void playing.send(undefined);
  await later(2500);
  expect(playing.writing?.text).toBe("");
  await later(1000);
  expect(playing.writing?.text).toBe(lone);
  await playing.stop();
  expect(inn.story.branch.at(-1)?.text).toMatch(/^“For you\?”/);

  const quick = await playInn([`${lone} “Ten.”`]);
  Object.assign(quick.options, { tired: { phrases: ["For you"], loaded: Promise.resolve() } });
  await say(quick, "Have you got a minute?");
  expect(quick.story.branch.map(({ text }) => text)).toContain("She puts the kettle down. “Ten.”");
});

test("another try is told nothing of the Ledger that came from the try before", async () => {
  const inn = await playInn([{ begins: "She drops the kettle, and it rolls under the table." }, "She nods.\n[Next: Sam]"]);
  const { playing } = inn;
  playing.draft = "Hello.";
  void playing.send(undefined);
  await later(100);
  await later(20_000);
  expect(playing.writing?.slow).toBe(true);
  const { from, model } = playing.writing!;
  inn.changes.push([{ message: 3, who: "Marta Quill", line: "Doing", now: "mopping up" }]);
  // What was written is saved, and read, before the other model begins.
  const { ledger, story } = playing;
  const trySave = story.trySave.bind(story);
  vi.spyOn(story, "trySave").mockImplementationOnce(async (...what) => {
    await ledger.read();
    return trySave(...what);
  });
  await playing.useModel(from, model.ref);
  await later();
  expect(inn.read.join()).toContain("drops the kettle");
  expect(inn.asked).toHaveLength(2);
  expect(inn.asked[1]).not.toContain("mopping up");
});

test("what was put right by hand holds when the reply is written again, and is told to it", async () => {
  const inn = await playInn([
    "She ties her apron.\n[Next: Sam]",
    "She hums.\n[Time: noon]\n[Place: The cellar]\n[Next: Sam]",
    "She sits down.\n[Next: Sam]",
  ]);
  const { playing, story, asked } = inn;
  const marta = inn.who.Marta.character;
  playing.draft = "Hello.";
  const sent = playing.send(undefined);
  await later();
  await sent;
  const first = story.branch.at(-1)!;
  const core = () => {
    const made = new RoleplayLedger(story.saved!.ledger);
    made.setChat(0, story.told.map(forLedger));
    return made;
  };
  // The Ledger has read that she tied her apron, and that she has a key.
  const noted = (line: LedgerLine, now: string | null, by_hand = false) =>
    ({ whose: marta, line, now, secret: by_hand && now === "a key", by_hand });
  await story.alter(first.id, (now) => ({
    ...now,
    ledger: {
      read: now.revision,
      changes: [
        noted({ piece: "apron" }, "tied"),
        noted({ other: "Carries" }, "a key"),
        noted({ other: "Wound" }, "a burn"),
        noted({ piece: "Apron" }, "torn", true),
        noted({ other: "Hair" }, "short", true),
        // These two are only about what the reply said.
        noted({ other: "Carries" }, "a key", true),
        noted({ other: "Wound" }, null, true),
      ],
    },
  }));
  await story.correctStamp({ time: "midnight", place: "The attic" });

  void playing.rewrite(story.branch.at(-1)!);
  await later();
  expect(asked).toHaveLength(2);
  for (const words of ["torn", "short", "midnight", "The attic"]) expect(asked[1]).toContain(words);
  for (const words of ["a key", "tied", "ties her apron"]) expect(asked[1]).not.toContain(words);
  const second = story.branch.at(-1)!;
  expect(second.text).toContain("She hums");
  expect(second.ledger.changes).toEqual([
    noted({ piece: "Apron" }, "torn", true),
    noted({ other: "Hair" }, "short", true),
  ]);
  expect(second.stamp).toEqual({ stamp: { time: "midnight", place: "The attic" }, by_hand: true });
  // Nothing of it goes into the messages before, or into the version that was replaced.
  expect(story.branch.slice(0, -1).flatMap(({ ledger }) => ledger.changes)).toEqual([]);
  expect(story.branch.slice(0, -1).some(({ stamp }) => stamp?.by_hand)).toBe(false);
  expect(story.find(first.id)?.ledger.changes).toHaveLength(7);

  // It holds for the version after that as well.
  void playing.rewrite(second);
  await later();
  expect(asked[2]).toContain("torn");
  expect(story.branch.at(-1)?.ledger.changes).toHaveLength(2);
  expect(core().page(marta, "narrator").lines.map(({ now }) => now).sort()).toEqual(["short", "torn"]);
});

test("a secret that was written by hand stays one in another version", async () => {
  const inn = await playInn(["She nods.\n[Next: Sam]", "She hums.\n[Next: Sam]", "He nods.\n[Next: Sam]"]);
  const { playing, story, asked, who } = inn;
  playing.call(who.Marta);
  await later();
  const secret = { whose: who.Marta.character, line: { other: "Carries" }, now: "a stolen ring", secret: true, by_hand: true };
  await story.alter(story.branch.at(-1)!.id, (now) => ({ ...now, ledger: { read: null, changes: [secret] } }));
  void playing.rewrite(story.branch.at(-1)!);
  await later();
  expect(asked[1]).toContain("a stolen ring");
  playing.call(who.Osric);
  await later();
  expect(asked[2]).not.toContain("a stolen ring");
  expect(story.branch.some(({ ledger }) => ledger.changes.some((one) => one.secret))).toBe(true);
});

test("whoever is sent out does not finish what they were saying", async () => {
  const inn = await playInn([NIGHT, { begins: "“Wait, I " }]);
  const { playing, story, who, answers } = inn;
  playing.talk();
  await later(4000);
  await vi.waitFor(() => expect(playing.writing?.text).toContain("Wait"));
  const { from } = playing.writing!;
  const { character } = from as { character: string };
  const count = story.branch.length;
  answers.push(NIGHT);
  const sent = playing.sendOut(character);
  await later(200);
  await sent;
  expect(story.stage).not.toContain(character);
  expect(playing.stretch).toBeUndefined();
  // What was on the screen stays, as when one presses stop.
  expect(story.branch.length).toBe(count + 1);
  await later(20_000);
  expect(story.branch.length).toBe(count + 1);
  expect(Object.values(who)).toContainEqual(from);
});

test("somebody else is next when the one who was about to speak is sent out", async () => {
  const inn = await playInn([NIGHT, "never", NIGHT], { limit: 5, pause: 0 });
  const { playing, story } = inn;
  playing.talk();
  await later(4000);
  await vi.waitFor(() => expect(playing.coming?.from).toMatchObject({ character: expect.any(String) }));
  const { character } = playing.coming!.from as { character: string };
  const sent = playing.sendOut(character);
  await later(20_000);
  await sent;
  expect(story.branch.at(-1)?.from).not.toEqual({ character });
  expect(inn.asked.length).toBeGreaterThan(2);
  expect(inn.asked.at(-1)).not.toBe(inn.asked[1]);
});

test("a service that lost its permission is asked about before it reads more", async () => {
  const inn = await playInn();
  const { story, playing, asked } = inn;
  playing.call(inn.who.Marta);
  await later();
  expect(asked).toHaveLength(1);
  await story.disallow(story.saved!.readers[0]!);
  playing.call(inn.who.Marta);
  await later();
  expect(asked).toHaveLength(1);
  expect(playing.asking?.model.name).toBe("small");
  // Nor does the Ledger read on by itself.
  const read = inn.read.length;
  await playing.ledger.read();
  expect(inn.read).toHaveLength(read);
});

test("a second try that waits is not sent once the permission is taken back", async () => {
  const inn = await playInn([NIGHT]);
  const { playing, asked, story } = inn;
  inn.answers.push(() => {
    // The settings open while it is being written.
    playing.covered = true;
    return NIGHT;
  });
  playing.talk();
  await later(20_000);
  expect(asked).toHaveLength(2);
  const questions = inn.questions.length;
  await story.disallow(story.saved!.readers[0]!);
  playing.covered = false;
  await later(20_000);
  expect(asked).toHaveLength(2);
  // Nor is it asked who is next.
  expect(inn.questions).toHaveLength(questions);
});

test("a reply that cannot be saved stays on the screen until it is", async () => {
  const inn = await playInn();
  await inn.story.trySave([], (now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  inn.answers.push(() => {
    inn.store.fails = true;
    return "“Boots off.”";
  });
  await say(inn, "Good evening.");
  await later();
  const { playing, story } = inn;
  expect(playing.writing).toBeUndefined();
  expect(playing.unkept?.writing.text).toBe("“Boots off.”");
  expect(playing.unkept?.why).not.toContain("Your words are still here");
  const count = story.branch.length;
  await playing.keepReply();
  expect(playing.unkept).toBeDefined();
  inn.store.fails = false;
  await playing.keepReply();
  expect(playing.unkept).toBeUndefined();
  expect(story.branch).toHaveLength(count + 1);
  expect(story.branch.at(-1)?.text).toBe("“Boots off.”");
  expect(inn.asked).toHaveLength(1);
});
