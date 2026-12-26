import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { sceneOf } from "./scene";
import { Story } from "./story.svelte";
import { hasOwnWords, TALK_RULE, talkAs, talkHere } from "./talk-here";
import { WORLDS } from "./talk-worlds";
import { playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const [fantasy, city] = [WORLDS[0]!, WORLDS.find(({ id }) => id === "city")!];

test("how people talk is a rule of one story, which can be changed and rests when it is off", async () => {
  const { story, store, data, who } = await playInn();
  const told = () => JSON.stringify(sceneOf(story.moment(story.saved!.newest)!, who.Marta, 1));
  const is = () => talkHere(story.books).is;
  const before = [...store.items.keys()];
  expect(is()).toBe("off");
  expect(told()).not.toContain(TALK_RULE);
  await talkAs(story, "off");
  expect([...store.items.keys()]).toEqual(before);

  await talkAs(story, fantasy.id);
  expect(is()).toBe(fantasy.id);
  expect(told()).toContain("everyday words in the usual order");
  // It is in this story and in no lorebook, so no other story gets it.
  const made = [...store.items.values()].filter(({ id }) => !before.includes(id));
  expect(made.map(({ collection, parent }) => [collection, parent])).toEqual([["own", story.id]]);

  // Another tab picks another world. There is still only one rule.
  const other = new Story(data, story.id);
  await other.open();
  await talkAs(other, city.id);
  expect(talkHere(other.books).is).toBe(city.id);
  expect(other.own).toHaveLength(1);
  await talkAs(other, "off");
  await other.close();
  await expect.poll(is).toBe("off");
  expect(told()).not.toContain("hang on and never mind");

  await talkAs(story, city.id);
  const { rule } = talkHere(story.books);
  await story.changeHere(rule!.id, (now) => ({ ...now, sections: [{ ...now.sections[0]!, text: "They whisper." }] }));
  expect(is()).toBe("own");
  // No pick writes over what a person wrote.
  await talkAs(story, "off");
  await talkAs(story, fantasy.id);
  expect(told()).toContain("They whisper.");
  expect(hasOwnWords(talkHere(story.books))).toBe(true);
  await story.changeHere(rule!.id, (now) => ({ ...now, sections: [{ ...now.sections[0]!, text: " " }] }));
  await talkAs(story, fantasy.id);
  expect(is()).toBe(fantasy.id);
});

test("each world is short and plain", () => {
  expect(new Set(WORLDS.map(({ id }) => id)).size).toBe(WORLDS.length);
  for (const { text } of WORLDS) {
    // About four characters to a token: it goes along with every reply.
    expect(text.length).toBeLessThan(800);
    expect(text).not.toContain("{{");
  }
});
