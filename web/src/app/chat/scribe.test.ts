import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { splitGroup } from "../../engine";
import type { LorePair } from "../../engine/types/LorePair";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import { initSync } from "../../wasm/inn_wasm";
import { sceneOf } from "./scene";
import { bringLoreUpToDate, type Compared, keepLoreInStep, shortenOne, standing, tellingAll, whoWouldLearn } from "./scribe";
import type { Story } from "./story.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const RUN = "00000000-0000-7000-8000-000000000001";

/** What memory shows for one thing that it wrote down in a round. */
function memory(story: Story, text: string, only?: string[], run = RUN): ShownMemory {
  const wording = { title: "", text, about: [], pieces: [], keywords: [], known_by: only ? { only } : ("everyone" as const) };
  const version = {
    run, written: null, kind: "event" as const, wording, messages: [story.saved!.newest!], stamps: [], claimed: [],
    edited: false, undone: false, adds: false, doubtful: false, withheld: false,
  };
  return { id: crypto.randomUUID(), pinned: false, locked: false, unreadable: false, condensed: false, side: false, lasting: false, untold: [], versions: [version], held: [] };
}

const says = (likely: number[], isMeasured = true) => (pairs: LorePair[]): Promise<Compared> =>
  Promise.resolve({ answers: pairs.map(() => ({ likely })), isMeasured });

async function opened() {
  const { story } = await playInn();
  const lore = story.books.flatMap(({ pieces }) => pieces).find(({ sections }) => sections.some(({ reader, text }) => reader === "everyone" && text))!;
  const section = lore.sections.find(({ reader }) => reader === "everyone")!;
  const text = `${section.text.split(/[.!]/)[0]} ${lore.name}, but that is over now.`;
  const now = () => story.pieceHere(lore.id)!.sections.find(({ id }) => id === section.id)!.text;
  /** What memory holds from now on. */
  const hold = (...held: ShownMemory[]) => {
    story.memories = () => held;
    story.lookAgain();
    return held;
  };
  hold(memory(story, text));
  return { story, text, now, was: section.text, hold };
}

test("lore that the story has overtaken gets a line below it, which can be taken back", async () => {
  const { story, text, now, was } = await opened();
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], says([0, 1, 0]));
  expect(now()).toContain(was);
  expect(now()).toContain(`Since then: ${text}`);
  await story.undoOwn(story.own[0]!.change);
  expect(now()).toBe(was);
  // Nobody is asked about the same again.
  let asked = 0;
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], () => Promise.resolve(((asked += 1), null)));
  expect(asked).toBe(0);
});

test("a model that was not measured only suggests, and a no changes nothing", async () => {
  const { story, text, now, was } = await opened();
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], says([1, 0, 0]));
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], () => Promise.resolve(null));
  await bringLoreUpToDate(story, "another", () => [memory(story, text)], says([0, 1, 0]));
  expect(story.own).toHaveLength(0);
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], says([0, 1, 0], false));
  expect(story.own.map(({ state }) => state)).toEqual(["waits"]);
  expect(now()).toBe(was);
  await story.acceptOwn(story.own[0]!.change);
  expect(now()).toContain("Since then: ");
});

test("a long text is shortened once, and only the others are sent the short one", async () => {
  const { story, who } = await playInn();
  const long = `${"She walks along the river and looks at the water. ".repeat(60)}In 1743 she was a judge.`;
  await story.changeHere(who.Marta.character, (now) => ({
    ...now,
    sections: [{ ...now.sections[0]!, title: "About", text: long, reader: "everyone", locked: false }],
  }));
  const failed = new Set<string>();
  let asked = 0;
  const write = (answer: string) => () => Promise.resolve(((asked += 1), answer));
  await shortenOne(story, failed, write("She walks."));
  await shortenOne(story, failed, write("She walks."));
  expect([asked, failed.size]).toEqual([1, 1]);

  failed.clear();
  const short = `${"Walks by the river. ".repeat(30)}Was a judge in 1743.`;
  await shortenOne(story, failed, write(short));
  await shortenOne(story, failed, write(short));
  expect(asked).toBe(2);
  expect(story.pieces.get(who.Marta.character)!.sections[0]!.text).toBe(long);
  const moment = story.moment(story.saved!.newest)!;
  const told = (voice: (typeof who)["Marta"]) => JSON.stringify(sceneOf(moment, voice, 1));
  expect(told(who.Pim)).toContain("Was a judge in 1743.");
  expect(told(who.Pim)).not.toContain("looks at the water");
  expect(told(who.Marta)).toContain("looks at the water");
  await story.undoOwn(story.own.find(({ now }) => "short" in now)!.change);
  await shortenOne(story, failed, write(short));
  expect(asked).toBe(2);
});

test("what a memory added to lore goes with the memory at once", async () => {
  const { story, text, now, was, hold } = await opened();
  const held = [memory(story, text)];
  // Deleted before it was asked, and while it was.
  let stood: boolean | undefined;
  let here = held;
  await bringLoreUpToDate(story, RUN, () => here, (pairs, stands) => ((here = []), (stood = stands(pairs[0]!)), says([0, 1, 0])(pairs)));
  expect(stood).toBe(false);
  expect(story.own).toHaveLength(0);

  await bringLoreUpToDate(story, RUN, () => held, says([0, 1, 0]));
  await keepLoreInStep(story, held);
  expect(now()).toContain(text);
  const before = standing(story, held);
  const other = hold(memory(story, "Something else."));
  // Before anything is written down, and for every request.
  expect(now()).toBe(was);
  expect(JSON.stringify(story.moment(story.saved!.newest)!.books)).not.toContain("Since then");
  // On another branch the memory may be here, so only the person's own change ends it.
  await keepLoreInStep(story, other);
  hold(...held);
  expect(now()).toContain(text);
  hold(...other);
  await keepLoreInStep(story, other, before);
  hold(...held);
  expect(now()).toBe(was);
  expect(story.own.map(({ state }) => state)).toEqual(["undone"]);
});

test("what changes while a question waits is not asked with its old text", async () => {
  const inn = async () => {
    const { story, hold } = await opened();
    const book = story.books.find(({ pieces }) => pieces.length > 0)!;
    const [first, second] = book.pieces.filter((one) => one.sections.some(({ reader }) => reader === "everyone"));
    const says = "The old tower by the river keeps a brass bell. ";
    for (const piece of [first!, second!]) {
      await story.changeHere(piece.id, (now) => ({
        ...now, spoiler: false, sections: [{ ...now.sections[0]!, text: `${now.name}. ${says}`, reader: "everyone", locked: false }],
      }));
    }
    const held = hold(memory(story, "The old tower by the river fell and its brass bell is lost."));
    return { story, hold, held };
  };
  type Inn = Awaited<ReturnType<typeof inn>>;
  /** Asks one after another, and does this once the first was asked. */
  const askedWith = async ({ story, held }: Inn, act: (waits: string) => unknown, memories = () => held) => {
    const asked: string[] = [];
    await bringLoreUpToDate(story, RUN, memories, async (pairs, stands) => {
      expect(pairs).toHaveLength(2);
      const answers: Compared["answers"] = [];
      for (const pair of pairs) {
        const isAsked = stands(pair);
        if (isAsked) asked.push(pair.piece);
        answers.push(isAsked ? { likely: [0, 1, 0] } : null);
        if (answers.length === 1) await act(pairs[1]!.piece);
      }
      return { answers, isMeasured: true };
    });
    return asked;
  };
  const section = (story: Story, id: string, part: object) =>
    story.changeHere(id, (now) => ({ ...now, sections: now.sections.map((one) => ({ ...one, ...part })) }));

  const calm = await inn();
  expect(await askedWith(calm, () => {})).toHaveLength(2);
  expect(calm.story.own.filter(({ by }) => by === "ai")).toHaveLength(2);

  const changes: ((story: Story, id: string) => unknown)[] = [
    (story, id) => section(story, id, { reader: "nobody" }),
    (story, id) => section(story, id, { text: "" }),
    (story, id) => section(story, id, { text: "The old tower by the river has a new brass bell." }),
    (story, id) => story.changeHere(id, (now) => ({ ...now, spoiler: true })),
    (story) => story.save([], (now) => ({ ...now, tidying: "off" })),
  ];
  for (const change of changes) {
    const one = await inn();
    expect(await askedWith(one, (id) => change(one.story, id))).toHaveLength(1);
  }

  // The group parts, and nothing of it is written either.
  const parts = await inn();
  const away = parts.story.saved!.cast.find(({ place }) => place === "stage")!.piece;
  const lena = crypto.randomUUID();
  const split = await askedWith(parts, () =>
    parts.story.save([], (now) =>
      splitGroup(
        {
          ...now,
          personas: [...now.personas, { id: lena, kind: "player" }],
          cast: [...now.cast, { ...now.cast.find(({ piece }) => piece === away)!, piece: lena }],
        },
        [lena, away],
        crypto.randomUUID(),
      ),
    ),
  );
  expect(parts.story.saved!.elsewhere).toHaveLength(1);
  expect(split).toHaveLength(1);
  expect(parts.story.own.some(({ by }) => by === "ai")).toBe(false);

  // A line from an earlier memory stands in the lore that waits, and that memory goes.
  const line = await inn();
  const early = memory(line.story, "The old tower by the river has a new brass bell.", undefined, "00000000-0000-7000-8000-000000000002");
  let all = line.hold(early, ...line.held);
  await bringLoreUpToDate(line.story, early.versions[0]!.run!, () => all, says([0, 1, 0]));
  const texts: string[] = [];
  await bringLoreUpToDate(line.story, RUN, () => all, (pairs, stands) => {
    expect(JSON.stringify(pairs)).toContain("has a new brass bell");
    all = line.hold(...line.held);
    texts.push(...pairs.filter(stands).map(({ state, in_words }) => state + in_words));
    return Promise.resolve(null);
  });
  expect(texts.join()).not.toContain("has a new brass bell");
});

test("while the memories are not here, no line of theirs is", async () => {
  const { story, now, was, text, hold } = await opened();
  await bringLoreUpToDate(story, RUN, () => [memory(story, text)], says([0, 1, 0]));
  expect(now()).toContain(text);
  hold();
  expect(now()).toBe(was);
});

test("what somebody new does not know waits again, says who, and a yes tells them", async () => {
  const { story, text, now, was, hold } = await opened();
  const { cast, personas } = story.saved!;
  const all = [...cast.map(({ piece }) => piece), ...personas.map(({ id }) => id)];
  await bringLoreUpToDate(story, RUN, () => hold(memory(story, text, all)), says([0, 1, 0]));
  expect(now()).toContain(text);
  const held = hold(memory(story, text, all.slice(1)));
  expect(now()).toBe(was);
  await keepLoreInStep(story, held);
  expect(story.own.map(({ state }) => state)).toEqual(["waits"]);
  const { change } = story.own[0]!;
  expect(whoWouldLearn(story, change, held)).toEqual([all[0]]);
  // A yes alone is not enough.
  await story.acceptOwn(change);
  expect(now()).toBe(was);
  expect(tellingAll(story, change, held)).toEqual([
    { type: "set_knows", memory: held[0]!.id, run: RUN, who: all[0], knows: true },
  ]);
  hold(memory(story, text, all));
  expect(now()).toContain(text);
  expect(tellingAll(story, change, [])).toBeNull();
});
