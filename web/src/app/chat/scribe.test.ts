import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { LorePair } from "../../engine/types/LorePair";
import type { ShownMemory } from "../../engine/types/ShownMemory";
import { initSync } from "../../wasm/inn_wasm";
import { sceneOf } from "./scene";
import { bringLoreUpToDate, type Compared, shortenOne } from "./scribe";
import type { Story } from "./story.svelte";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const RUN = "00000000-0000-7000-8000-000000000001";

/** What memory shows for one thing that it wrote down in a round. */
function memory(story: Story, text: string, run = RUN): ShownMemory {
  const wording = { title: "", text, about: [], pieces: [], keywords: [], known_by: "everyone" as const };
  const version = {
    run, kind: "event" as const, wording, messages: [story.saved!.newest!], stamps: [], claimed: [],
    edited: false, undone: false, adds: false, doubtful: false, withheld: false,
  };
  return { id: crypto.randomUUID(), pinned: false, locked: false, condensed: false, side: false, untold: [], versions: [version], held: [] };
}

const says = (likely: number[], isMeasured = true) => (pairs: LorePair[]): Promise<Compared> =>
  Promise.resolve({ answers: pairs.map(() => ({ likely })), isMeasured });

async function opened() {
  const { story } = await playInn();
  const lore = story.books.flatMap(({ pieces }) => pieces).find(({ sections }) => sections.some(({ reader, text }) => reader === "everyone" && text))!;
  const section = lore.sections.find(({ reader }) => reader === "everyone")!;
  const text = `${section.text.split(/[.!]/)[0]} ${lore.name}, but that is over now.`;
  const now = () => story.pieceHere(lore.id)!.sections.find(({ id }) => id === section.id)!.text;
  return { story, text, now, was: section.text };
}

test("lore that the story has overtaken gets a line below it, which can be taken back", async () => {
  const { story, text, now, was } = await opened();
  await bringLoreUpToDate(story, RUN, [memory(story, text)], says([0, 1, 0]));
  expect(now()).toContain(was);
  expect(now()).toContain(`Since then: ${text}`);
  await story.undoOwn(story.own[0]!.change);
  expect(now()).toBe(was);
  // Nobody is asked about the same again.
  let asked = 0;
  await bringLoreUpToDate(story, RUN, [memory(story, text)], () => Promise.resolve(((asked += 1), null)));
  expect(asked).toBe(0);
});

test("a model that was not measured only suggests, and a no changes nothing", async () => {
  const { story, text, now, was } = await opened();
  await bringLoreUpToDate(story, RUN, [memory(story, text)], says([1, 0, 0]));
  await bringLoreUpToDate(story, RUN, [memory(story, text)], () => Promise.resolve(null));
  await bringLoreUpToDate(story, "another", [memory(story, text)], says([0, 1, 0]));
  expect(story.own).toHaveLength(0);
  await bringLoreUpToDate(story, RUN, [memory(story, text)], says([0, 1, 0], false));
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
