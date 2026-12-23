import { expect, test } from "vitest";
import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import type { Item } from "../data";
import type { ModelRef } from "../../protocol/ModelRef";
import type { Records } from "../ai/mine.svelte";
import { handOut, type Sound, Voices } from "./voices.svelte";

const voice = (id: string, language: string | null = "en-US"): SpeakingVoice => ({
  id,
  name: id,
  language,
});
const nobody = () => undefined;
const names = (given: Record<string, Sound>) =>
  Object.fromEntries(Object.entries(given).map(([who, sound]) => [who, sound.voice]));

test("everybody gets a voice that nobody else has, while there are enough", () => {
  const voices = [voice("zf_one", "zh"), voice("other"), voice("am_michael"), voice("af_heart")];
  const given = handOut(voices, ["narrator", "odile", "bram"], nobody, "en-GB");
  expect(names(given)).toEqual({ narrator: "af_heart", odile: "am_michael", bram: "other" });
  // Then they are shared evenly.
  const five = handOut(voices, ["a", "b", "c", "d", "e"], nobody, "en");
  expect(names(five)).toMatchObject({ d: "af_heart", e: "am_michael" });
});

test("who has a voice keeps it, unless the service no longer has it", () => {
  const voices = [voice("a"), voice("b"), voice("c")];
  const has: Record<string, Sound> = {
    odile: { voice: "a", pace: 1.2 },
    bram: { voice: "gone", pace: 0.8 },
    will: { voice: "a+c", pace: 1 },
    vera: { voice: "a+gone", pace: 1 },
  };
  const given = handOut(voices, ["odile", "bram", "will", "vera"], (who) => has[who], "en");
  expect(given).toEqual({ bram: { voice: "b", pace: 0.8 }, vera: { voice: "c", pace: 1 } });
  // A service that lists nothing can still have what somebody typed in.
  expect(handOut([], ["odile", "bram"], (who) => has[who], "en")).toEqual({});
});

test("voices of the listener's language come first, then English ones", () => {
  const voices = [voice("en"), voice("ja", "ja"), voice("none", null)];
  expect(names(handOut(voices, ["a"], nobody, "ja-JP"))).toEqual({ a: "ja" });
  expect(names(handOut(voices, ["a"], nobody, "de-DE"))).toEqual({ a: "en" });
  expect(names(handOut([voice("none", null)], ["a"], nobody, "de"))).toEqual({ a: "none" });
});

const model = (id: string): ModelRef => ({ service: { own: id }, model: "small-voice" });

function memory(...start: unknown[]) {
  const all = start.map((content, at) => item(`r${at}`, content));
  const listeners = new Set<Parameters<Records["subscribe"]>[0]>();
  const records = {
    problem: null as Records["problem"],
    list: async <T>() => [...all] as Item<T>[],
    save: async ({ id = "new", content }: { id?: string; content: unknown }) => {
      const at = all.findIndex((one) => one.id === id);
      all.splice(at < 0 ? all.length : at, 1, item(id, content));
      for (const tell of listeners) tell([item(id, content)]);
      return id;
    },
    remove: async () => {},
    subscribe: (listener: Parameters<Records["subscribe"]>[0]) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { records: records as unknown as Records & typeof records, all, listeners };
}
const item = (id: string, content: unknown): Item =>
  ({ id, collection: "settings", parent: null, synced: true, state: "open", content }) as Item;
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

test("each service keeps its own voices, in one record beside the other settings", async () => {
  const { records, all } = memory({ about: "something else" });
  const voices = new Voices(records);
  await voices.loaded;
  voices.give(model("one"), { odile: { voice: "a", pace: 1 } });
  voices.give(model("two"), { odile: { voice: "b", pace: 1.5 } });
  voices.give(model("one"), { bram: { voice: "c", pace: 1 } });
  voices.readNew("s1", true);
  voices.setWhole(true);
  voices.use("device");
  await settled();
  expect(all).toHaveLength(2);
  expect(all[0]).toMatchObject({ content: { about: "something else" } });

  const again = new Voices(records);
  await again.loaded;
  expect(again.soundOf(model("one"), "odile")).toEqual({ voice: "a", pace: 1 });
  expect(again.soundOf(model("one"), "bram")).toEqual({ voice: "c", pace: 1 });
  expect(again.soundOf(model("two"), "odile")).toEqual({ voice: "b", pace: 1.5 });
  expect(again.soundOf("device", "odile")).toBeUndefined();
  expect(again.soundOf(model("one"), "constructor")).toBeUndefined();
  expect([again.readsNew("s1"), again.readsNew("s2")]).toEqual([true, false]);
  expect([again.whole, again.source]).toEqual([true, "device"]);
});

test("a record that makes no sense breaks nothing", async () => {
  const cast = { source: model("one"), sounds: { a: null, b: { voice: "x", pace: 99 }, c: 4 } };
  const { records } = memory({
    about: "voices",
    source: { service: 3 },
    whole: "yes",
    stories: [1, "s1"],
    casts: [null, { source: 1 }, cast],
  });
  const voices = new Voices(records);
  await voices.loaded;
  expect([voices.source, voices.whole, voices.readsNew("s1")]).toEqual([null, false, true]);
  expect(voices.soundOf(model("one"), "b")).toEqual({ voice: "x", pace: 1 });
  expect(voices.soundOf(model("one"), "a")).toBeUndefined();
});

test("a change that was not saved is told, and locking forgets everything", async () => {
  const { records, listeners } = memory();
  const voices = new Voices(records);
  await voices.loaded;
  records.save = () => Promise.reject(new Error("full"));
  voices.give("device", { odile: { voice: "a", pace: 1 } });
  await settled();
  expect(voices.unsaved).toBe(true);
  expect(voices.soundOf("device", "odile")).toBeDefined();

  records.problem = "closed" as Records["problem"];
  for (const tell of [...listeners]) tell([]);
  expect(voices.soundOf("device", "odile")).toBeUndefined();
  expect(listeners.size).toBe(0);
});
