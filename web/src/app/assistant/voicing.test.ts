// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { OwnService } from "../ai";
import type { Choice } from "../ai/mine.svelte";
import { helperName } from "../aloud/helper";
import { TRY } from "../aloud/try";
import { type Sound, type Source, Voices } from "../aloud/voices.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Draft } from "./drafts.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, person, Store } from "./testing";
import { openRoleplay } from "../../engine/saved";

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
const source: Source = { service: { own: "voices" }, model: "small-voice" };
const speaker = {
  ref: source,
  name: "small-voice",
  service: "Lamp",
  target: { own: { base_url: "http://localhost:1/v1" } as OwnService },
} as Choice;
const VOICES = [
  { id: "af_heart", name: "Heart", language: "en-US" },
  { id: "am_michael", name: "Michael", language: "en-US" },
  { id: "bf_emma", name: "Emma", language: "en-GB" },
];

let ai: PretendAi;
let store: Store;
let talk: Talk;
let voices: Voices;
let screen: Screen;
let said: { voice: string; text: string }[];
let device: Partial<SpeechSynthesisVoice>[];

const marta = person("Marta", { summary: "Keeps the inn." });
const osric = person("Osric", { summary: "A gruff fisherman." });
const sam = person("Sam");

function begin(speakers = [speaker], offered = VOICES) {
  talk = new Talk({
    data: store.data,
    models: modelsOf([ai.choice(HOME)], speakers),
    has: () => true,
    screen: () => screen,
    onsignedout: () => {},
    speech: {
      list: async () => ({ voices: offered, mixes: true }),
      askTry: async (_, { voice, text }) => (said.push({ voice, text }), new ArrayBuffer(8)),
    },
  });
}
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  said = [];
  device = [];
  vi.stubGlobal("speechSynthesis", { getVoices: () => device, cancel: () => {} });
  vi.stubGlobal("AudioContext", class {
    state = "suspended";
    resume = async () => {};
    close = async () => {};
    decodeAudioData = async () => ({});
  });
  for (const one of [marta, osric]) store.put("character", one);
  store.put("persona", sam);
  const story = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(),
    name: "Snowed In",
    personas: [{ id: sam.id, kind: "persona" }],
    playing: sam.id,
    narrator: { style: "voices_everyone" },
    seed: 1,
    readers: [{ own: HOME }],
    cast: [marta, osric].map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", story);
  screen = { name: "play", story: story.id };
  voices = new Voices(store.data);
  await voices.loaded;
});
afterEach(() => {
  talk?.close();
  voices?.close();
  ai.stop();
  vi.unstubAllGlobals();
});

/** Everything that the tools answered to the last question. */
const answered = () =>
  ai.asked.at(-1)!.messages.filter(({ role }) => role === "tool").map(({ content }) => JSON.parse(content));
const has = (who: string): Sound | undefined => voices.soundOf(source, who);
const row = (draft: Draft, title: string) => draft.fields.find((one) => one.title === title)!;
const names = () =>
  (ai.asked.at(-1)!.tools as { function?: { name: string } }[]).map((one) => one.function?.name);
const EVERYBODY = [
  { who: "Marta", voice: "af_heart" },
  { who: "Osric", voice: "Michael", mix: "bf_emma", pace: 0.9 },
  { who: "narrator", voice: "bf_emma" },
];

test("everybody in the story gets a voice in one draft, and nothing is saved before Keep", async () => {
  begin();
  ai.moves = [{ voice: {} }, { voice: { give: EVERYBODY } }, "Listen to them."];
  await talk.send("Give everybody here a voice");
  expect(answered()[0]).toMatchObject({
    mixes: true,
    narrator: "none yet",
    voices: expect.stringContaining("- bf_emma: Emma, British English, a woman’s voice"),
    people: expect.arrayContaining([expect.objectContaining({ name: "Osric", line: "A gruff fisherman.", voice: "none yet" })]),
  });
  expect(talk.drafts.all).toHaveLength(1);
  const [draft] = talk.drafts.all;
  expect(draft!.fields.map(({ title, text }) => [title, text])).toEqual([
    ["Voice of Marta", "Heart, American English"],
    ["Voice of Osric", "Michael, American English, mixed with Emma, pace 90%"],
    ["Voice of the narrator", "Emma, British English"],
  ]);
  expect(has(marta.id)).toBeUndefined();
  expect(said).toEqual([]);

  talk.hear(row(draft!, "Voice of Osric"));
  await vi.waitFor(() => expect(said).toEqual([{ voice: "am_michael+bf_emma", text: TRY }]));

  await Promise.all(draft!.fields.map(({ id }) => talk.drafts.keep(draft!, id)));
  expect(draft!.problem).toBe("");
  await vi.waitFor(() => expect(has("narrator")).toEqual({ voice: "bf_emma", pace: 1 }));
  expect(has(osric.id)).toEqual({ voice: "am_michael+bf_emma", pace: 0.9 });
  // Nothing of it stands on the character, where it could be shared.
  expect(JSON.stringify(await store.get(marta.id))).not.toContain("af_heart");

  await talk.drafts.undo(draft!, row(draft!, "Voice of Marta").id);
  await vi.waitFor(() => expect(has(marta.id)).toBeUndefined());
  expect(has(osric.id)).toBeDefined();
});

test("a voice that was changed since is decided again, and Undo gives back the old one", async () => {
  voices.give(source, { [marta.id]: { voice: "bf_emma", pace: 1.2 } });
  await voices.settled();
  begin();
  ai.moves = [{ voice: {} }, { voice: { give: [{ who: "Marta", voice: "af_heart" }] } }, "There."];
  await talk.send("Another voice for Marta");
  const [draft] = talk.drafts.all;
  const [field] = draft!.fields;
  expect(field).toMatchObject({ before: "Emma, British English, pace 120%", text: "Heart, American English, pace 120%" });
  voices.give(source, { [marta.id]: { voice: "am_michael", pace: 1 } });
  await voices.settled();
  await talk.drafts.keep(draft!, field!.id);
  expect(draft!.problem).toContain("changed since");
  expect(draft!.fields[0]).toMatchObject({ before: "Michael, American English" });
  expect(has(marta.id)?.voice).toBe("am_michael");
  await talk.drafts.keep(draft!, field!.id);
  await vi.waitFor(() => expect(has(marta.id)?.voice).toBe("af_heart"));
  await talk.drafts.undo(draft!, field!.id);
  await vi.waitFor(() => expect(has(marta.id)).toEqual({ voice: "am_michael", pace: 1 }));
});

test("nobody sounds like somebody else, and only voices and people that are there count", async () => {
  begin();
  const give = [
    { who: "Marta", voice: "af_heart" },
    { who: "Osric", voice: "af_heart" },
    { who: "narrator", voice: "siren" },
    { who: "Nobody", voice: "bf_emma" },
    { who: "Sam", voice: "bf_emma", pace: 9 },
  ];
  ai.moves = [{ voice: {} }, { voice: { give } }, "Hm."];
  await talk.send("Voices please");
  expect(talk.drafts.all[0]!.fields.map(({ title }) => title)).toEqual(["Voice of Marta"]);
  const { problems } = answered()[1] as { problems: string[] };
  expect(problems.join(" ")).toMatch(/no voice siren.*No character Nobody.*0\.5 to 2.*Osric would sound like Marta/s);
});

test("somebody hidden is not told of, and gets the answer of nobody", async () => {
  store.put("character", { ...osric, spoiler: true } as Piece);
  begin();
  ai.moves = [{ voice: {} }, { voice: { give: [{ who: "Osric", voice: "af_heart" }] } }, "Hm."];
  await talk.send("Give everybody a voice");
  expect(JSON.stringify(answered()[0])).not.toContain("Osric");
  expect(answered()[1]).toEqual({ problem: expect.stringContaining("No character Osric. Search first.") });
  expect(talk.drafts.all).toEqual([]);
});

test("who is only open on the page is read first, so that no name is told by a voice", async () => {
  screen = { name: "change", thing: marta.id };
  begin();
  const give = [{ who: "character-1", voice: "af_heart" }];
  ai.moves = [{ voice: {} }, { voice: { give } }, { read: { ref: "character-1" } }, { voice: { give } }, "Listen."];
  await talk.send("Give her a voice");
  expect(answered()[1]).toEqual({ problem: expect.stringContaining("Read character-1 first.") });
  expect(JSON.stringify(answered().slice(0, 2))).not.toContain("Marta");
  expect(talk.drafts.all.map(({ id, fields }) => [id, fields.map(({ title }) => title)])).toEqual([[marta.id, ["Voice"]]]);
});

test("the name of a voice that not everybody has goes to no AI, and the person sees it", async () => {
  const clones = [
    { id: "ilse-clone", name: "Grandma Ilse", language: "en-US" },
    { id: "af_sarah", name: "Ilse again", language: "ilse" },
    { id: "am_ilse", name: "am_ilse", language: "de" },
  ];
  voices.give(source, {
    narrator: { voice: "ilse-clone+af_sarah", pace: 1 },
    [osric.id]: { voice: "typed-ilse", pace: 1 },
    [marta.id]: { voice: "am_ilse", pace: 1 },
  });
  await voices.settled();
  begin([speaker], clones);
  const give = [
    { who: "Marta", voice: "Voice 1" },
    { who: "Osric", voice: "voice 1" },
    { who: "Sam", voice: "Voice 3", mix: "Sarah" },
    { who: "narrator", voice: "Grandma" },
  ];
  ai.moves = [{ voice: {} }, { voice: { give } }, "Listen."];
  await talk.send("Give everybody a voice");
  expect(answered()[0]).toMatchObject({
    voices: "- Voice 1: American English\n- af_sarah: Sarah, a woman’s voice\n- Voice 3: German",
    narrator: "Voice 1, mixed with Sarah",
    people: expect.arrayContaining([
      expect.objectContaining({ name: "Marta", voice: "Voice 3" }),
      expect.objectContaining({ name: "Osric", voice: "another voice" }),
    ]),
  });
  const [draft] = talk.drafts.all;
  const field = row(draft!, "Voice of Marta");
  expect(field).toMatchObject({ before: "am_ilse, German", text: "Grandma Ilse, American English" });
  await talk.drafts.keep(draft!, field.id);
  expect(has(marta.id)?.voice).toBe("ilse-clone");
  talk.drafts.throwAway(draft!, row(draft!, "Voice of Sam").id);
  ai.moves = [{ voice: {} }, { read: { ref: draft!.ref } }, { voice: { give: [{ who: "Osric", voice: "ilse-clone" }] } }, "Done."];
  await talk.send("And now?");
  expect(JSON.stringify(answered())).toContain('"voice":"Voice 1"');
  // It typed the last one itself, and got the answer of a voice that is not there.
  expect(answered().at(-1).problem).toContain("There is no voice ilse-clone.");
  expect(ai.sent.replaceAll("ilse-clone", "")).not.toMatch(/ilse|again(?!st)|typed/i);
  expect(ai.asked.slice(0, -1).map((one) => JSON.stringify(one)).join()).not.toMatch(/ilse/i);
});

test("our helper's voices are known by name", () => {
  const files = readFileSync(new URL("../../../../voice/files.sha256", import.meta.url), "utf8");
  const ids = [...files.matchAll(/voices\/(\w+)\.bin/g)].map(([, id]) => id!);
  expect(ids).toHaveLength(54);
  expect(ids.filter((id) => !helperName(id))).toEqual([]);
  expect(helperName("am_ilse")).toBeUndefined();
});

test("an AI hears nothing of the device's own voices, and has no tool without a service", async () => {
  device = [{ voiceURI: "ada", name: "Ada’s Personal Voice", lang: "en-US", localService: true }];
  begin([]);
  ai.moves = ["Hello."];
  await talk.send("Hello");
  expect(names()).not.toContain("voice");
  ai.moves = [{ voice: {} }, "Hm."];
  await talk.send("Voices");
  expect(ai.sent).not.toMatch(/Ada|ada/);
  talk.close();

  // The device was picked, though there is a service.
  voices.use("device");
  await voices.settled();
  begin();
  ai.moves = ["Hello.", "Hello."];
  await talk.send("Hello");
  await talk.send("Hello again");
  expect(names()).not.toContain("voice");
});

test("a new character gets a voice with their name", async () => {
  begin();
  ai.moves = [
    { draft: { kind: "character", name: "Pim", line: "Runs errands." } },
    { voice: {} },
    { voice: { give: [{ who: "draft-1", voice: "am_michael" }] } },
    "Here is Pim.",
  ];
  await talk.send("Make Pim, with a voice");
  expect(talk.drafts.all).toHaveLength(1);
  const [draft] = talk.drafts.all;
  await talk.drafts.keep(draft!, row(draft!, "Voice").id);
  expect(draft!.problem).toBe("");
  expect(draft!.exists).toBe(true);
  await vi.waitFor(() => expect(has(draft!.id)?.voice).toBe("am_michael"));
});

test("what cannot be saved is said, and what is stored goes on counting", async () => {
  begin();
  ai.moves = [{ voice: {} }, { voice: { give: [{ who: "Marta", voice: "af_heart" }] } }, "There."];
  await talk.send("A voice for Marta");
  const [draft] = talk.drafts.all;
  const save = store.save;
  store.save = async () => {
    throw new Error("full");
  };
  await talk.drafts.keep(draft!, draft!.fields[0]!.id);
  expect(draft!.problem).toContain("could not be saved");
  expect(draft!.fields[0]!.state).toBeUndefined();
  store.save = save;
  await talk.drafts.keep(draft!, draft!.fields[0]!.id);
  expect(draft!.problem).toBe("");
  await vi.waitFor(() => expect(has(marta.id)?.voice).toBe("af_heart"));
});
