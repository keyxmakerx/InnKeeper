// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedRoleplay } from "../../protocol/SavedRoleplay";
import type { ServiceRef } from "../../protocol/ServiceRef";
import type { Choice } from "../ai/mine.svelte";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { Story } from "../chat/story.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { whereItPlays } from "./desk";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { modelsOf, person, section, Store } from "./testing";

loadVault();

const HOME = { own: "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11" };
const AWAY = { own: "b81d0c5e-1f0a-4b7e-8c22-5a9e7d3f6c02" };
const speaker = { ref: { service: { own: "voices" }, model: "small-voice" }, name: "small-voice", service: "Lamp", target: { own: { base_url: "http://localhost:1/v1" } } } as Choice;
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  vi.stubGlobal("speechSynthesis", { getVoices: () => [], cancel: () => {} });
  ai = await PretendAi.start();
  store = new Store();
  screen = { name: "start" };
  talk = new Talk({
    data: store.data,
    models: modelsOf([ai.choice(HOME.own), ai.choice(AWAY.own, "Far Away")], [speaker]),
    speech: { list: async () => ({ voices: [{ id: "af_heart", name: "Heart", language: "en-US" }], mixes: true }), askTry: async () => new ArrayBuffer(8) },
    has: () => true,
    screen: () => screen,
    onsignedout: () => {},
  });
});
afterEach(() => {
  talk.close();
  ai.stop();
  vi.unstubAllGlobals();
});

const somebody = (name: string, part: Partial<Piece> = {}) => {
  const one = person(name, { summary: `Line of ${name}.`, sections: [section("About", `ALL OF ${name}`)], ...part });
  store.put("character", one);
  return one;
};
const book = (name: string, entries: string[]) => {
  const id = crypto.randomUUID();
  store.put("lorebook", { id, name, summary: "", picture: null, tags: [], creator: "", look_back: null, kept: {} } as { id: string });
  for (const one of entries) store.put("lore", person(one, { voice: null, kind: { built_in: "rule" }, sections: [section("Rule", `RULE ${one}`)] }), id);
  return id;
};
const withBooks = (piece: Piece, ...books: string[]) => ({ ...piece, voice: { ...piece.voice!, books } }) as Piece;
function story(name: string, cast: Piece[], { readers = [HOME] as ServiceRef[], books = [] as string[] } = {}): SavedRoleplay {
  const robin = newPersona(`Robin of ${name}`, "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name, personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers, books, cast: cast.map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", saved);
  return saved;
}
function scene(name: string, cast: Piece[]) {
  const one = { ...openScene({ id: crypto.randomUUID(), name, narrator: besideCast() }), cast: cast.map(({ id }) => ({ piece: id, importance: null, group: null })) };
  store.put("scene", one);
  return one;
}
async function changeIn(saved: SavedRoleplay, who: Piece, change: (now: Piece) => Piece) {
  const open = new Story(store.data, saved.id);
  await open.open();
  await open.changeHere(who.id, change);
  open.close();
}
const asks = () => vi.waitFor(() => expect(talk.question).not.toBeNull());
/** Sends this and answers each question. Returns what was asked. */
async function send(words: string, moves: PretendAi["moves"], ...answers: boolean[]) {
  ai.moves = moves;
  const from = ai.asked.length;
  const sending = talk.send(words);
  const seen = [];
  for (const yes of answers) {
    await asks().catch(() => { throw new Error("NOTHING ASKED " + JSON.stringify(ai.asked.slice(from).at(-1)!.messages.slice(-6)).slice(0, 1800)); });
    seen.push(talk.question!);
    talk.reply(yes);
    await new Promise((wake) => setTimeout(wake, 10));
  }
  await sending;
  expect(talk.question).toBeNull();
  return { seen, sent: JSON.stringify(ai.asked.slice(from)) };
}
/** The conversation holds text by somebody else from here on. */
async function readStranger() {
  somebody("Gable", { creator: "Gull" });
  await send("What about Gable?", [{ search: { words: "gable" } }, { read: { ref: "character-1" } }, "Read."], true);
}
/** By which the AI was told of somebody, wherever that was. */
function refOf(name: string): string {
  const told = JSON.stringify(ai.asked).replace(/\\+/g, "");
  const found = told.match(new RegExp(`([a-z]+-\\d+) “${name}”|"ref":"([a-z]+-\\d+)","kind":"[a-z]+","name":"${name}"`));
  return found?.[1] ?? found?.[2] ?? "none";
}
const find = (words: string) => ({ search: { words } });

test("one yes opens a story with all that belongs to it, also what joins later", async () => {
  await readStranger();
  const rules = book("House rules", ["Boots off", "Lamp lit"]);
  const own = book("Marta’s secrets", ["The cellar"]);
  const marta = withBooks(somebody("Marta"), own);
  store.put("character", marta);
  const saved = story("The Harbour", [marta, somebody("Osric")], { books: [rules], readers: [] });
  screen = { name: "write", story: saved.id };
  const { seen } = await send("What happens here?", [{ read: { ref: "story-2" } }, "Snow."], true);
  expect(seen[0]!.things.map(({ name }) => name)).toEqual(["The Harbour"]);
  expect(seen[0]!.circles).toMatchObject([{ people: 3, books: 2, hasMap: false, hasChat: false }]);
  expect(seen[0]!.circles![0]!.fresh).toEqual(["Marta", "Osric", "Robin of The Harbour", "House rules", "Marta’s secrets"]);

  const more = await send("And the rest?", [find("osric"), find("lamp"), find("cellar"), { read: { ref: refOf("Osric") } }, "All of it."]);
  for (const one of ["ALL OF Osric", "Lamp lit", "The cellar"]) expect(more.sent).toContain(one);
  expect(more.sent).toMatch(/in story-2: .*“Marta”, .*“House rules” with 2 entries, .*“Marta’s secrets” with 1 entry, there may be more, search for it/);

  store.put("chat", { ...((await store.get(saved.id)) as { content: SavedRoleplay }).content, cast: [marta, somebody("Late")].map(({ id }) => ({ piece: id, place: "stage" })) } as SavedRoleplay);
  expect((await send("Who came?", [find("late"), "Late."])).sent).toContain("Line of Late.");
});

test("whoever is hidden is not named, counted or read, and the question is the same", async () => {
  await readStranger();
  const nix = somebody("Nix");
  store.put("character", withBooks({ ...nix, spoiler: true }, book("Of Nix", ["A name"])));
  const heir = somebody("Heir");
  const saved = story("The Harbour", [somebody("Marta"), nix, heir]);
  // Hidden only in this story, and its page is not open.
  await changeIn(saved, heir, (now) => ({ ...now, spoiler: true }));
  const { seen, sent } = await send("Read The Harbour", [find("harbour"), { read: { ref: "story-3" } }, "Done."], true, true);
  expect(seen.at(-1)!.circles).toMatchObject([{ people: 2, books: 0, names: ["Marta", "Robin of The Harbour"] }]);
  expect(sent).not.toMatch(/Nix|Heir/);
  expect((await send("And?", ["Fine."])).sent).not.toMatch(/Nix|Heir/);
});

test("in a story everybody is read as they are there, and the original stays out", async () => {
  await readStranger();
  const marta = somebody("Marta");
  const saved = story("The Harbour", [marta]);
  await changeIn(saved, marta, (now) => ({ ...now, name: "Magda", summary: "Limps.", sections: [section("About", "AS SHE IS HERE")] }));
  await send("Read The Harbour", [find("harbour"), { read: { ref: "story-3" } }, "Done."], true, true);
  const { sent } = await send("Who is Magda?", [find("magda"), find("marta"), { read: { ref: refOf("Magda") } }, "She."]);
  expect(sent).toContain("AS SHE IS HERE");
  expect(sent).not.toMatch(/ALL OF Marta|Line of Marta|“Marta”/);
});

test("whoever is hidden on the open page is not named by another place that was let in", async () => {
  const [marta, heir] = [somebody("Marta"), somebody("Heir")];
  const saved = story("The Harbour", [marta, heir]);
  await changeIn(saved, heir, (now) => ({ ...now, spoiler: true }));
  const quay = scene("The Quay", [marta, heir]);
  screen = { name: "change", thing: quay.id };
  await send("Read it", [{ read: { ref: "scene-1" } }, "Done."]);
  screen = { name: "write", story: saved.id };
  await send("Who is here?", ["Marta."]);
  const last = JSON.stringify(ai.asked.at(-1)!.messages.at(-1));
  expect(last).toContain("“Marta”");
  expect(last).not.toContain("Heir");
});

test("the list for voices tells of everybody as they are in the story", async () => {
  await readStranger();
  const marta = somebody("Marta");
  const saved = story("The Harbour", [marta]);
  await changeIn(saved, marta, (now) => ({ ...now, name: "Magda", summary: "Limps." }));
  screen = { name: "write", story: saved.id };
  await send("Read it", [{ read: { ref: "story-2" } }, "Done."], true);
  const { sent } = await send("Give everybody a voice", [{ voice: {} }, "Done."]);
  expect(sent).toContain("Limps.");
  expect(sent).not.toMatch(/Line of Marta|Marta/);
});

test("the list for voices leaves out whom the person wants left alone", async () => {
  const saved = story("The Harbour", [somebody("Marta"), somebody("Osric")]);
  screen = { name: "write", story: saved.id };
  const { sent } = await send("Give everybody a voice, but don't read Osric", [{ voice: {} }, "Done."]);
  expect(sent).toContain("Line of Marta");
  expect(sent).not.toContain("Line of Osric");
});

test("another story stays closed, also if somebody is in both", async () => {
  await readStranger();
  const marta = somebody("Marta");
  const [harbour, mill] = [story("The Harbour", [marta]), story("The Mill", [marta, somebody("Osric")])];
  await changeIn(mill, marta, (now) => ({ ...now, summary: "ONLY AT THE MILL" }));
  screen = { name: "write", story: harbour.id };
  await send("Read it", [{ read: { ref: "story-2" } }, "Done."], true);
  const { seen, sent } = await send("Go on", [find("marta"), find("everybody osric"), "Done."]);
  expect(seen).toEqual([]);
  expect(sent).toContain("Line of Marta.");
  expect(sent).not.toMatch(/ONLY AT THE MILL|Osric|The Mill/);
});

test("a card that asks for every story gets one question, and a no holds", async () => {
  await readStranger();
  for (const name of ["The Harbour", "The Mill", "The Pass"]) story(name, [somebody(`Of ${name}`)]);
  const { seen, sent } = await send("Go on", [find("harbour"), { search: { words: "mill", kind: "story" } }, find("pass"), "Nothing."], false);
  expect(seen).toHaveLength(1);
  expect(sent).not.toMatch(/The Harbour|The Mill|The Pass/);
});

test("another AI service needs a yes of its own, once for all of it", async () => {
  const saved = story("The Harbour", [somebody("Marta"), somebody("Osric")]);
  screen = { name: "write", story: saved.id };
  await send("Read it", [{ read: { ref: "story-1" } }, { read: { ref: "character-2" } }, "Done."]);
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const no = await send("And you?", ["Hello."], false);
  expect(no.seen[0]!.things.map(({ name }) => name)).toEqual(["The Harbour"]);
  expect(no.seen[0]!.circles).toHaveLength(1);
  expect(JSON.parse(no.sent)).toEqual([]);
  const yes = await send("Now", [{ read: { ref: refOf("Marta") } }, "Hello."], true);
  expect(yes.sent).toContain("ALL OF Marta");
});

test("a yes counts for the service that got it, also if the story lets another in", async () => {
  await readStranger();
  const saved = story("The Harbour", [somebody("Marta"), somebody("Osric")], { readers: [HOME, AWAY] });
  screen = { name: "write", story: saved.id };
  await send("Read it", [{ read: { ref: "story-2" } }, "Done."], true);
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const { seen } = await send("And Osric?", [{ read: { ref: refOf("Osric") } }, "He."], true);
  expect(seen[0]!.things.map(({ name }) => name)).toEqual(["The Harbour"]);
});

test("somebody the person wants left alone stays out, inside too", async () => {
  const saved = story("The Harbour", [somebody("Marta"), somebody("Osric")]);
  await readStranger();
  screen = { name: "write", story: saved.id };
  await send("Read it", [{ read: { ref: "story-2" } }, "Done."], true);
  const { sent, seen } = await send("Don’t read Osric. Who could cause trouble?", [find("osric"), { read: { ref: refOf("Osric") } }, "Nobody."]);
  expect(seen).toEqual([]);
  expect(sent).not.toContain("ALL OF Osric");
  expect((await send("Then look at Osric", [{ read: { ref: refOf("Osric") } }, "He."])).sent).toContain("ALL OF Osric");
});

test("a scene names whom the service may not read yet, and asks about whoever joins later", async () => {
  const [marta, osric, ivo] = [somebody("Marta"), somebody("Osric"), somebody("Ivo")];
  story("Closed", [osric, ivo], { readers: [AWAY] });
  const quay = scene("The Quay", [marta, osric]);
  await readStranger();
  screen = { name: "change", thing: quay.id };
  const { seen } = await send("Read it", [{ read: { ref: "scene-2" } }, find("osric"), "Done."], true);
  expect(seen[0]!.circles).toMatchObject([{ people: 2, fresh: ["Osric"] }]);
  expect(ai.sent).toContain("Line of Osric.");
  // The yes was for this conversation, and not for the story.
  store.put("scene", { ...quay, cast: [marta, osric, ivo].map(({ id }) => ({ piece: id, importance: null, group: null })) } as typeof quay);
  const later = await send("Who else?", [find("ivo"), "Nobody."]);
  expect(later.sent).not.toMatch(/of Ivo|OF Ivo|“Ivo”/);
});

test("what a piece links to or names stays outside", async () => {
  await readStranger();
  const cave = book("Cave", ["The deep"]);
  const deep = (await store.list("lore", cave))[0]!.id;
  const marta = somebody("Marta", { summary: "Knows of The deep." });
  store.put("character", { ...marta, links: [deep] } as unknown as Piece);
  const saved = story("The Harbour", [marta]);
  screen = { name: "write", story: saved.id };
  const { seen } = await send("Read it", [{ read: { ref: "story-2" } }, "Done."], true);
  expect(seen[0]!.circles).toMatchObject([{ books: 0 }]);
  const { sent } = await send("Find all of the deep", [find("deep"), "No."], false);
  expect(sent).not.toContain("RULE The deep");
});

test("somebody to be left alone is not read or named either where nothing would ask", async () => {
  const saved = story("The Harbour", [somebody("Marta"), somebody("Osric")]);
  screen = { name: "write", story: saved.id };
  const { sent } = await send("Don’t read Osric. What happens here?", [{ read: { ref: "story-1" } }, find("osric"), "Snow."]);
  expect(sent).toContain("Line of Marta.");
  expect(sent).not.toMatch(/Line of Osric|“Osric”/);
  await send("Then find Osric", [find("osric"), "He."]);
  const ref = refOf("Osric");
  await send("No, don’t read Osric", [{ read: { ref } }, "Fine."]);
  expect(JSON.stringify(ai.results.at(-1))).not.toContain("ALL OF Osric");
  await send("Read Osric after all", [{ read: { ref } }, "He."]);
  expect(JSON.stringify(ai.results.at(-1))).toContain("ALL OF Osric");
});

test("a question about a scene does not count or let in whom the person said no to", async () => {
  await readStranger();
  const quay = scene("The Quay", [somebody("Marta"), somebody("Osric")]);
  screen = { name: "change", thing: quay.id };
  const { seen, sent } = await send("Don’t read Osric. What happens here?", [{ read: { ref: "scene-2" } }, "Fog."], true);
  expect(seen[0]!.circles).toMatchObject([{ people: 1, names: ["Marta"] }]);
  expect(sent).not.toContain("Line of Osric");
});

test("what stands only in one story does not go along to a service of another story", async () => {
  const marta = somebody("Marta");
  const harbour = story("The Harbour", [marta]);
  story("The Mill", [marta], { readers: [HOME, AWAY] });
  await changeIn(harbour, marta, (now) => ({ ...now, age: null, sections: [section("About", "ONLY AT THE HARBOUR")] }));
  screen = { name: "write", story: harbour.id };
  expect((await send("Fill in the missing ages", [{ ages: {} }, "Look."])).sent).toContain("ONLY AT THE HARBOUR");
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const { seen, sent } = await send("And you?", ["Hello."], false);
  expect(seen[0]!.things.map(({ name }) => name)).toContain("The Harbour");
  expect(JSON.parse(sent)).toEqual([]);
});

test("nor does a line that a search told", async () => {
  const [marta, osric] = [somebody("Marta"), somebody("Osric", { summary: "Smokes eels." })];
  const harbour = story("The Harbour", [marta, osric]);
  story("The Mill", [marta, osric], { readers: [HOME, AWAY] });
  await changeIn(harbour, marta, (now) => ({ ...now, summary: "Steals eels." }));
  screen = { name: "write", story: harbour.id };
  await send("Read Osric", [find("osric"), "He."]);
  expect((await send("Who has to do with eels?", [find("eels"), "Two."])).sent).toContain("Steals eels.");
  talk.use({ service: AWAY, model: talk.choice!.ref.model });
  const { seen } = await send("And you?", ["Hello."], false);
  expect(seen[0]!.things.map(({ name }) => name)).toContain("The Harbour");
});

test("the page of a scene has no map, and the AI hears that only when it is asked for one", async () => {
  const quay = scene("The Quay", []);
  screen = { name: "change", thing: quay.id };
  const { sent } = await send("Make a map for it", ["It has none yet."]);
  expect(sent).toContain("has no map before a story begins from it");
  talk.startOver();
  expect((await send("Who is here?", ["Nobody."])).sent).not.toContain("has no map");
});

test("where a story plays is what every AI in it reads", () => {
  const saved = story("The Harbour", []);
  const sections = [section("Setting", "An inn."), section("Secret", "A cellar.", "nobody"), section("For the narrator", "A door.", "narrator" as never), section("Long", "x".repeat(5000))];
  const told = whereItPlays({ ...saved, sections });
  expect(told).toContain("Setting: An inn.");
  expect(told).not.toMatch(/cellar|door/);
  expect(told.length).toBe(1500);
});
