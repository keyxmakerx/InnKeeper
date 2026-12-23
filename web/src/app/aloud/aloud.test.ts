import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SavedMessage } from "../../protocol/SavedMessage";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { SpeakingVoice } from "../../protocol/SpeakingVoice";
import { AiError, type OwnService, type speak } from "../ai";
import type { Choice, Records } from "../ai/mine.svelte";
import { isCovered } from "../chat/groups";
import { Aloud, type Tale } from "./aloud.svelte";
import { TRY } from "./try";
import { deviceVoices } from "./mouths";

const settled = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** What was heard, and how to end it. */
let heard: { ends: () => void }[];
let running: boolean;
class PretendContext {
  destination = {};
  get state() {
    return running ? "running" : "suspended";
  }
  resume = () => (running ? Promise.resolve() : new Promise<void>(() => {}));
  close = async () => {};
  decodeAudioData = async () => ({}) as AudioBuffer;
  createBufferSource() {
    const source = {
      buffer: null,
      onended: () => {},
      connect() {},
      stop() {},
      start() {
        heard.push({ ends: () => source.onended() });
      },
    };
    return source;
  }
}

class PretendUtterance {
  voice?: SpeechSynthesisVoice;
  rate = 1;
  lang = "";
  onstart = () => {};
  onend = () => {};
  onerror = (_: unknown) => {};
  constructor(readonly text: string) {}
}
const spoken: PretendUtterance[] = [];
const synthesis = {
  voices: [] as Partial<SpeechSynthesisVoice>[],
  getVoices: () => synthesis.voices,
  speak(utterance: PretendUtterance) {
    spoken.push(utterance);
    utterance.onstart();
    setTimeout(() => utterance.onend(), 1);
  },
  cancel: vi.fn(),
};

beforeEach(() => {
  heard = [];
  running = true;
  spoken.length = 0;
  synthesis.voices = [];
  vi.stubGlobal("AudioContext", PretendContext);
  vi.stubGlobal("speechSynthesis", synthesis);
  vi.stubGlobal("SpeechSynthesisUtterance", PretendUtterance);
});
afterEach(() => vi.unstubAllGlobals());

const VOICES = ["af_heart", "am_michael", "bf_emma"].map(
  (id): SpeakingVoice => ({ id, name: id, language: "en-US" }),
);
const service = { own: "s1" };
const speaker = {
  ref: { service, model: "small-voice" },
  name: "small-voice",
  service: "Lamp",
  target: { own: { base_url: "http://localhost:1/v1" } as OwnService },
} as Choice;

function records() {
  let saved: unknown[] = [];
  const listeners = new Set<Parameters<Records["subscribe"]>[0]>();
  const all = {
    problem: null as Records["problem"],
    list: async () =>
      saved.map((content) => ({ id: "v", collection: "settings", state: "open", content })),
    save: async ({ content }: { content: unknown }) => ((saved = [content]), "v"),
    remove: async () => {},
    subscribe: (listener: Parameters<Records["subscribe"]>[0]) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    lock() {
      all.problem = "closed" as Records["problem"];
      for (const tell of [...listeners]) tell([]);
    },
  };
  return all;
}

const message = (id: string, text: string, more: Partial<SavedMessage> = {}) =>
  ({ id, text, from: { character: "odile" }, hidden: false, ...more }) as SavedMessage;

type Asked = Parameters<typeof speak>;
function setUp({ speakers = [speaker], allowed = true } = {}) {
  const asked: Asked[] = [];
  const store = records();
  const readers = new SvelteSet(allowed ? [service] : []);
  const unsure = new SvelteSet<string>();
  const story = new SvelteMap(
    [line, { ...line, id: "m2" }].map(({ id, text }) => [id, message(id, text)]),
  );
  const tale: Tale = {
    find: (id) => story.get(id),
    id: "t1",
    get readers() {
      return [...readers];
    },
    get unsure() {
      return unsure.size > 0;
    },
    people: [
      { id: "odile", name: "Odile" },
      { id: "sam", name: "Sam" },
    ],
  };
  const ask: typeof speak = async (...all) => (asked.push(all), new ArrayBuffer(8));
  const aloud = new Aloud({
    records: store as unknown as Records,
    models: () => ({ speakers }),
    tale: () => tale,
    language: "en",
    ask,
    askTry: ask,
    list: async () => ({ voices: VOICES, mixes: false }),
  });
  return { aloud, asked, store, readers, unsure, story };
}
const line = { id: "m1", author: "odile", text: "She looks up. “Come in.” The door shuts." };

test("each part is read in the voice of whoever says it", async () => {
  const { aloud, asked } = setUp();
  aloud.toggle(line);
  expect(aloud.now).toBe("m1");
  await settled();
  expect(asked).toHaveLength(2);
  expect(aloud.part?.who).toBe("narrator");
  heard[0]!.ends();
  await settled(1200);
  expect(aloud.part?.who).toBe("odile");
  heard[1]!.ends();
  await settled(1200);
  heard[2]!.ends();
  await settled();
  expect(aloud.now).toBeUndefined();
  expect(asked.map(([, { text, voice }]) => [voice, text])).toEqual([
    ["af_heart", "She looks up."],
    ["am_michael", "Come in."],
    ["af_heart", "The door shuts."],
  ]);
  expect(asked.every(([, , readers]) => readers[0] === service)).toBe(true);
});

test("no service gets a word while something in the story does not open", async () => {
  const { aloud, asked, unsure } = setUp();
  unsure.add("a record");
  aloud.toggle(line);
  await settled();
  expect(asked).toHaveLength(0);
  expect(aloud.problem).toContain("does not open");
  unsure.clear();
  aloud.toggle(line);
  await settled();
  expect(asked).toHaveLength(2);
});

test("a yes that is taken back while it reads holds for the next part", async () => {
  const { aloud, asked, readers } = setUp();
  aloud.toggle(line);
  await settled();
  expect(asked).toHaveLength(2);
  readers.clear();
  heard[0]!.ends();
  await settled(1200);
  expect(asked.map(([, , given]) => given.length)).toEqual([1, 1, 0]);
});

test("without a yes for this story nothing is sent, and the page opens", async () => {
  const { aloud, asked, readers } = setUp({ allowed: false });
  aloud.toggle(line);
  await settled();
  expect([asked.length, aloud.open, aloud.waiting]).toEqual([0, true, line]);
  expect(aloud.now).toBeUndefined();
  // Trying a voice sends the made-up sentence and nothing else.
  await aloud.handOut();
  aloud.try("odile", aloud.soundOf("odile")!);
  await settled();
  expect(asked.map(([, { text }]) => text)).toEqual([TRY]);
  expect(TRY).not.toContain("Odile");
  aloud.stop();

  readers.add(service);
  aloud.goOn();
  await settled();
  expect(aloud.open).toBe(false);
  expect(asked[1]![1].text).toBe("She looks up.");
});

test("a tap stops it, and so do locking and leaving", async () => {
  const { aloud, asked, store } = setUp();
  aloud.toggle(line);
  await settled();
  const [, , , signal] = asked[0]!;
  aloud.toggle(line);
  expect(aloud.now).toBeUndefined();
  expect(signal?.aborted).toBe(true);
  aloud.toggle(line);
  aloud.follow({ ...line, id: "m2" });
  await settled();
  const before = asked.length;
  store.lock();
  expect(aloud.now).toBeUndefined();
  aloud.toggle(line);
  aloud.follow(line);
  await settled();
  expect(asked).toHaveLength(before);
});

test("new replies wait until the one being read is over", async () => {
  const { aloud, story } = setUp();
  const short = { id: "m1", author: "odile", text: "“Yes.”" };
  for (const id of ["m1", "m2"]) story.set(id, message(id, short.text));
  aloud.follow(short);
  aloud.follow({ ...short, id: "m2" });
  await settled();
  expect(aloud.now).toBe("m1");
  heard[0]!.ends();
  await settled();
  expect(aloud.now).toBe("m2");
});

test("when it fails, it says so in words of ours", async () => {
  const { aloud } = setUp();
  const failing = new Aloud({
    records: records() as unknown as Records,
    models: () => ({ speakers: [speaker] }),
    tale: () => aloud.tale,
    list: async () => ({ voices: VOICES, mixes: false }),
    ask: async () => Promise.reject(new AiError("model_gone")),
  });
  failing.toggle(line);
  await settled();
  expect(failing.now).toBeUndefined();
  expect(failing.problem).toBe("This voice is no longer there. Pick another one.");
});

test("while the browser still wants a tap, that is said and not waited for", async () => {
  running = false;
  const { aloud } = setUp();
  aloud.follow(line);
  await settled(1100);
  expect(aloud.problem).toContain("Tap to hear it");
});

const DEVICE = [
  { voiceURI: "far", name: "Far away", lang: "en-US", localService: false },
  { voiceURI: "near", name: "Near", lang: "en-US", localService: true },
];

test("only the device's own voices count, and need no yes", async () => {
  synthesis.voices = DEVICE;
  expect(deviceVoices().map(({ id }) => id)).toEqual(["near"]);
  const { aloud, asked, story } = setUp({ speakers: [], allowed: false });
  expect(aloud.source).toBe("device");
  story.set("m1", message("m1", "“Come in.”"));
  aloud.toggle({ ...line, text: "“Come in.”" });
  await settled();
  expect(spoken.map(({ text, voice }) => [text, voice?.voiceURI])).toEqual([["Come in.", "near"]]);
  expect(asked).toEqual([]);
});

test("a voice that is no longer on the device is not swapped for one far away", async () => {
  synthesis.voices = DEVICE;
  const { aloud } = setUp({ speakers: [], allowed: false });
  await aloud.handOut();
  synthesis.voices = [DEVICE[0]!];
  aloud.toggle(line);
  await settled();
  expect(spoken).toEqual([]);
  expect(aloud.problem).toBe("This voice is no longer there. Pick another one.");
});

test("a service that was picked and is gone is not swapped for another", async () => {
  const { aloud, asked } = setUp();
  await aloud.voices.loaded;
  aloud.voices.use({ service: { own: "gone" }, model: "small-voice" });
  aloud.toggle(line);
  await settled();
  expect([asked.length, aloud.open, aloud.source]).toEqual([0, true, undefined]);
});

test("a new reply is read by itself only where that is switched on", async () => {
  const { aloud, asked, story } = setUp();
  const reply = (id: string, written: number, more: Partial<SavedMessage> = {}) =>
    message(id, "“Yes.”", { written, present: { known: ["odile", "sam"] }, ...more });
  // Sam's group has split up, and Wren is with the others.
  const covered = isCovered({ personas: [], playing: "sam" } as unknown as SavedRoleplay);
  const came = (one: SavedMessage) => {
    story.set(one.id, one);
    aloud.came(one, covered);
  };
  await aloud.voices.loaded;
  came(reply("old", 5));
  came(reply("off", 6));
  expect(aloud.now).toBeUndefined();
  aloud.voices.readNew("t1", true);
  // Another version from before, the listener's own words, and what is not of the story.
  came(reply("old", 5));
  came(reply("mine", 7, { from: { persona: "sam" } }));
  came(reply("hidden", 8, { hidden: true }));
  came(reply("aside", 9, { out_of_character: { reader: "everyone", standing: false } }));
  came(reply("elsewhere", 10, { present: { known: ["odile", "wren"] } }));
  await settled();
  expect([aloud.now, asked.length]).toEqual([undefined, 0]);
  came(reply("new", 11));
  expect(aloud.now).toBe("new");
});

const CHANGES: [string, (story: Map<string, SavedMessage>, id: string) => void][] = [
  ["hidden", (story, id) => story.set(id, message(id, line.text, { hidden: true }))],
  ["deleted", (story, id) => story.set(id, message(id, "", { hidden: true }))],
  ["edited", (story, id) => story.set(id, message(id, "She looks away."))],
  ["taken off the page", (story, id) => story.delete(id)],
];

test.each(CHANGES)("a message that is %s is not read on", async (_, change) => {
  const { aloud, asked, story } = setUp();
  aloud.toggle(line);
  await settled();
  // The first part is heard, and the second is made.
  expect([asked.length, heard.length]).toEqual([2, 1]);
  change(story, "m1");
  await settled();
  expect([aloud.now, aloud.problem]).toEqual([undefined, undefined]);
  expect(asked.every(([, , , signal]) => signal?.aborted)).toBe(true);
  heard[0]!.ends();
  await settled(1200);
  expect([asked.length, heard.length]).toEqual([2, 1]);
});

test.each(CHANGES)("a message that is %s while it waits is passed over", async (_, change) => {
  const { aloud, asked, story } = setUp();
  story.set("m3", message("m3", "“Good night.”"));
  aloud.toggle(line);
  aloud.follow({ ...line, id: "m2" });
  aloud.follow({ id: "m3", author: "odile", text: "“Good night.”" });
  await settled();
  change(story, "m2");
  change(story, "m1");
  await settled();
  expect(aloud.now).toBe("m3");
  expect(asked.slice(2).map(([, { text }]) => text)).toEqual(["Good night."]);
});

test("nothing goes out for a message that changed right before a part is sent", async () => {
  const { aloud, asked, story } = setUp();
  aloud.toggle(line);
  await settled();
  // In the same moment, before anybody could be told.
  heard[0]!.ends();
  story.set("m1", message("m1", line.text, { hidden: true }));
  await settled(1200);
  expect(asked).toHaveLength(2);
});

test("a message that waits for the page with the voices is looked at again", async () => {
  const { aloud, asked, readers, story } = setUp({ allowed: false });
  aloud.toggle(line);
  await settled();
  expect(aloud.waiting).toEqual(line);
  story.set("m1", message("m1", line.text, { hidden: true }));
  readers.add(service);
  aloud.goOn();
  await settled();
  expect([asked.length, aloud.now]).toEqual([0, undefined]);
});

test("the device's own voice stops too", async () => {
  synthesis.voices = DEVICE;
  const { aloud, story } = setUp({ speakers: [], allowed: false });
  // It is still talking.
  vi.spyOn(synthesis, "speak").mockImplementationOnce((said) => void spoken.push(said));
  aloud.toggle(line);
  await settled();
  expect(spoken).toHaveLength(1);
  synthesis.cancel.mockClear();
  story.set("m1", message("m1", line.text, { hidden: true }));
  await settled(1200);
  expect(synthesis.cancel).toHaveBeenCalled();
  expect([spoken.length, aloud.now]).toEqual([1, undefined]);
});
