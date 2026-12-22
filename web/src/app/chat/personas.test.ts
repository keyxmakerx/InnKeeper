import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { meanwhileOf, playAs, withMeanwhile } from "./personas";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => void vi.useRealTimers());

const later = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);

/** Sam is played, and Mara is there to be. */
async function two() {
  const inn = await playInn();
  const mara = newPersona("Mara", "A tall courier with a red scarf.");
  await inn.store.saveAll([{ id: mara.id, collection: "persona", parent: null, content: mara }]);
  const say = async (text: string) => {
    inn.playing.draft = text;
    const sent = inn.playing.send(undefined);
    await later(20_000);
    await sent;
  };
  const change = (to: Parameters<typeof inn.story.save>[1]) => inn.story.trySave([], to);
  await change((now) => ({ ...now, turns: { ...now.turns, most: 1 } }));
  return { ...inn, sam: inn.persona, mara, say, change };
}

test("whoever is no longer played stands by, and each message keeps its name", async () => {
  const { story, sam, mara, say, change, asked } = await two();
  await say("Marta, hello.");
  await change((now) => playAs(now, mara.id));
  expect(story.persona?.name).toBe("Mara");
  expect(meanwhileOf(story.saved!, sam.id)).toBe("stands_by");
  await say("Marta, me too.");
  const own = story.branch.filter(({ from }) => typeof from === "object" && "persona" in from);
  expect(own.map(({ name }) => name)).toEqual(["Sam", "Mara"]);
  expect(asked.at(-1)).toContain("red scarf");
  expect(own[1]!.present).toMatchObject({ known: expect.arrayContaining([sam.id, mara.id]) as string[] });
  // Nobody is there twice.
  const { known } = own[1]!.present as { known: string[] };
  expect(new Set(known).size).toBe(known.length);
  // And back again.
  await change((now) => playAs(now, sam.id));
  expect(story.saved!.personas).toHaveLength(2);
  expect(story.stage).toContain(mara.id);
  expect(story.stage).not.toContain(sam.id);
});

test("no AI writes for one who stands by, unless the user taps them", async () => {
  const { story, playing, sam, mara, change } = await two();
  await change((now) => ({
    ...playAs(now, mara.id),
    turns: { ...now.turns, order: "list" },
  }));
  playing.talk();
  await later(120_000);
  const speakers = () =>
    story.branch.flatMap(({ from }) => (typeof from === "object" && "character" in from ? [from.character] : []));
  expect(speakers().length).toBeGreaterThan(2);
  expect(speakers()).not.toContain(sam.id);
  playing.call({ character: sam.id });
  await later(10_000);
  expect(speakers().at(-1)).toBe(sam.id);
});

test("an AI that plays one of them gets their private words, and nobody else's does", async () => {
  const { story, playing, sam, mara, change, asked, store, who } = await two();
  const [open] = sam.sections;
  const secret = { ...open!, id: crypto.randomUUID(), reader: "character", text: "Sam stole the ring." };
  const content = { ...sam, sections: [...sam.sections, secret] };
  await store.saveAll([{ id: sam.id, collection: "persona", parent: null, content }]);
  await change((now) => withMeanwhile(playAs(now, mara.id), sam.id, "ai"));
  playing.call({ character: sam.id });
  await later(10_000);
  expect(asked.at(-1)).toContain("Sam stole the ring.");
  playing.call(who.Marta);
  await later(10_000);
  expect(asked.at(-1)).not.toContain("Sam stole the ring.");
  expect(story.branch).toHaveLength(3);
});

test("one who leaves hears nothing, and comes back as before", async () => {
  const { story, sam, mara, say, change } = await two();
  await change((now) => withMeanwhile(playAs(now, mara.id), sam.id, "leaves"));
  await say("Marta, he is gone.");
  expect(JSON.stringify(story.branch.at(-1)!.present)).not.toContain(sam.id);
  await change((now) => playAs(now, sam.id));
  await change((now) => playAs(now, mara.id));
  expect(meanwhileOf(story.saved!, sam.id)).toBe("leaves");
});
