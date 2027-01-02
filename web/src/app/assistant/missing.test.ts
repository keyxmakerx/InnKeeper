// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openScene } from "../../engine";
import { openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { Story } from "../chat/story.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { gapsOf, type Missing, onlyMissing, saidOf, saidOfAll } from "./missing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";

loadVault();

let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
});
afterEach(() => {
  talk?.close();
  ai.stop();
});

const LONG = "Mends nets on the quay and talks to the gulls. ".repeat(14);
const parts = (piece: Piece) => gapsOf(piece).map(({ part }) => part);
/** Somebody with everything but these. */
const tim = (part: Partial<Piece> = {}): Piece => {
  const one = person("Tim", { summary: "Sells eels on the quay.", age: 40, sections: [section("Profile", "Tim sells eels and hates mornings."), section("Personality", "Gruff and kind."), section("Appearance", ""), section("Background", "Born on a barge."), section("Way of talking", "Short words.")], ...part });
  return part.voice === undefined ? { ...one, voice: { ...one.voice!, examples: 'Tim: "Eels."' } } : one;
};

function begin(people: Piece[], open: "scene" | Piece = "scene", home = true) {
  for (const one of people) store.put(one.kind && "voice" in one && one.voice ? "character" : "persona", one);
  const scene = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() }), cast: people.map(({ id }) => ({ piece: id, importance: null, group: null })) };
  if (home) store.put("scene", scene);
  screen = { name: "change", thing: open === "scene" ? scene.id : open.id };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
}
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
/** The same people in an open story, some of them changed there. */
async function beginStory(people: Piece[], readers: object[], change: Record<string, Partial<Piece>> = {}) {
  for (const one of people) store.put("character", one);
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const chat = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "The Harbour", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers, cast: people.map(({ id }) => ({ piece: id, place: "stage" })),
  }));
  store.put("chat", chat);
  const story = new Story(store.data, chat.id);
  await story.open();
  for (const { id, name } of people) if (change[name]) await story.changeHere(id, (now) => ({ ...now, ...change[name] }));
  story.close();
  screen = { name: "write", story: chat.id };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
}
const saved = async ({ id }: Piece) => ((await store.get(id)) as { content: Piece }).content;
const names = (all: readonly Missing[]) => all.map(({ name }) => name);

test("whoever lacks the same is said together", () => {
  const one = (name: string, part: "clothes" | "age"): Missing => ({ id: name, name, gaps: [{ part, title: "" }], isBare: false });
  expect(saidOfAll([one("Robin", "clothes"), one("Osric", "age"), one("Pim", "clothes")])).toBe("Robin and Pim have no clothes in the Ledger yet. Osric has no age yet.");
});

test("an empty section is missing, and one that is not there only on a thin page", () => {
  expect(gapsOf(tim())).toEqual([{ part: "appearance", title: "Appearance" }]);
  const bare = person("Ada");
  expect(parts(bare)).toEqual(["line", "personality", "appearance", "way_of_talking", "profile", "background", "examples", "age"]);
  expect(parts(person("Ada", { summary: "Keeps bees.", age: 30, sections: [section("Notes", LONG)] }))).toEqual(["examples"]);
  expect(parts(person("Ada", { summary: "Keeps bees.", age: 30, sections: [section("Notes", LONG), section("Background", " ")] }))).toEqual(["background", "examples"]);
});

test("a title of one's own counts for what it means", () => {
  const own = tim({ sections: [section("Looks", "Tall."), section("Voice", "Low."), section("History", "Born at sea."), section("Temperament", "Mild."), section("About Tim", "Sells eels.")] });
  expect(parts(own)).toEqual([]);
  expect(gapsOf(tim({ sections: [...own.sections.slice(1), section("Physical description", "")] }))).toEqual([{ part: "appearance", title: "Physical description" }]);
});

test("what no AI may read, what is locked and what was left empty is no gap, and secrets never are", () => {
  const with_ = (one: Piece["sections"][number]) => parts(tim({ sections: [...tim().sections.filter(({ title }) => title !== "Appearance"), one] }));
  expect(with_(section("Appearance", "", "nobody"))).toEqual([]);
  expect(with_(section("Looks", "A scar under the hat.", "nobody"))).toEqual([]);
  expect(with_({ ...section("Appearance", ""), locked: true })).toEqual([]);
  expect(with_(section("Secrets", ""))).toEqual(["appearance"]);
  expect(parts(tim({ left_empty: ["appearance"] }))).toEqual([]);
});

test("the line says what is missing, and not more than anybody reads", () => {
  const said = (piece: Piece) => saidOf({ id: piece.id, name: piece.name, gaps: gapsOf(piece), isBare: false });
  expect(said(tim())).toBe("Tim has no Appearance yet.");
  expect(said(tim({ age: null }))).toBe("Tim has no Appearance and no age yet.");
  expect(said(person("Ada"))).toBe("Ada has no line under the name, no Personality, no Appearance, and 5 more empty parts.");
});

test("only what is empty is taken from what the AI wrote", () => {
  const { fitting, problems } = onlyMissing(
    { name: "Tom", line: "New.", age: "22", examples: "New.", sections: [{ title: "Looks", text: "Tall." }, { title: "Profile", text: "New." }, { title: "Secrets", text: "New." }] },
    tim({ age: null }),
    ["appearance", "age"],
  );
  expect(fitting).toEqual({ sections: [{ title: "Appearance", text: "Tall." }] });
  // No page says that age.
  expect(problems.join()).toContain("Ask the person");
  expect(onlyMissing({ age: "52", sections: [] }, tim({ age: null, summary: "A man of 52 years, aged 52." }), ["age"]).fitting.age).toBe("52");
});

test("whoever is hidden is not named, nor is whom one plays, and no AI is asked", async () => {
  const me = newPersona("Me", "");
  begin([tim(), tim({ name: "Nix", spoiler: true }), me]);
  expect(names(await talk.lacking())).toEqual(["Tim"]);
  expect(ai.asked).toHaveLength(0);
});

test("for ages alone a scene has another button, but a page has not", async () => {
  const old = tim({ age: null, sections: [...tim().sections.filter(({ title }) => title !== "Appearance"), section("Appearance", "Tall.")] });
  begin([old]);
  expect(await talk.lacking()).toEqual([]);
  screen = { name: "change", thing: old.id };
  expect(names(await talk.lacking())).toEqual(["Tim"]);
});

test("a press drafts what is missing in one request, and touches nothing else", async () => {
  const one = tim();
  begin([one], one, false);
  const ref = "character-1";
  ai.moves = [{ draft: { ref, name: "Tom", line: "Another.", sections: [{ title: "Appearance", text: "Tall and wet." }, { title: "Profile", text: "Another." }] } }, "Too much."];
  await talk.fillIn(await talk.lacking());
  expect(ai.asked).toHaveLength(1);
  expect(ai.sent).toContain("Missing there: section “Appearance”");
  expect(ai.sent).toContain("hates mornings");
  const [draft] = answerOf(talk).drafts;
  expect(draft!.fields.map(({ what, title, text }) => [what, title, text])).toEqual([["section", "Appearance", "Tall and wet."]]);
  expect((await saved(one)).sections).toEqual(one.sections);
  // It waits on the card now, and is not offered twice.
  expect(await talk.lacking()).toEqual([]);
  talk.drafts.throwAway(draft!, draft!.fields[0]!.id);
  expect(await talk.lacking()).toEqual([]);
});

test("nobody is left out if the AI drafts them one after the other", async () => {
  const [one, two] = [tim(), tim({ name: "Una" })];
  begin([one, two]);
  const looks = (ref: string) => ({ draft: { ref, sections: [{ title: "Appearance", text: `Tall, ${ref}.` }] } });
  ai.moves = [looks("character-2"), looks("character-3"), "Too much."];
  await talk.fillIn(await talk.lacking());
  expect(answerOf(talk).drafts).toHaveLength(2);
  expect(ai.asked).toHaveLength(2);
});

test("what the person keeps to themselves is not told, also not that it is there", async () => {
  const one = tim({ sections: [...tim().sections, section("Voice", "Lisps when he lies.", "nobody"), section("Way of talking", "")] });
  begin([one], one, false);
  ai.moves = ["Hm."];
  await talk.fillIn(await talk.lacking());
  expect(ai.sent).not.toContain("Lisps");
  expect(ai.sent).toContain("Missing there: section “Appearance”");
});

test("“Leave empty” is remembered on the character, and says nothing more in this conversation", async () => {
  const one = tim();
  begin([one, tim({ name: "Una" }), tim({ name: "Vic" }), tim({ name: "Wim" })]);
  const all = await talk.lacking();
  expect(all).toHaveLength(4);
  await talk.leaveEmpty(all.slice(0, 3));
  expect(await saved(one)).toEqual({ ...one, left_empty: ["appearance"] });
  expect(names(await talk.lacking())).toEqual(["Wim"]);
  expect(talk.isFull).toBe(true);
  expect(ai.asked).toHaveLength(0);
  talk.startOver();
  expect(talk.isFull).toBe(false);
});

test("“Undo” takes away only what that press added", async () => {
  const one = tim({ age: null, left_empty: ["age"] });
  begin([one]);
  await talk.leaveEmpty(await talk.lacking());
  expect((await saved(one)).left_empty).toEqual(["age", "appearance"]);
  await talk.undoEmpty();
  expect(await saved(one)).toEqual(one);
  expect(names(await talk.lacking())).toEqual(["Tim"]);
  expect([talk.isFull, talk.left]).toEqual([false, undefined]);
});

test("after “Undo” an older version can open them again", async () => {
  const one = tim();
  begin([one]);
  await talk.leaveEmpty(await talk.lacking());
  await talk.undoEmpty();
  expect(await saved(one)).not.toHaveProperty("left_empty");
});

test("what could not be saved is said, and the line stays", async () => {
  const one = tim();
  begin([one]);
  const all = await talk.lacking();
  const save = vi.spyOn(store, "saveAll").mockRejectedValue(new Error("offline"));
  await talk.leaveEmpty(all);
  expect(talk.problem).toBe("It could not be saved. Try again.");
  expect([talk.isFull, talk.left]).toEqual([false, undefined]);
  expect(await saved(one)).toEqual(one);
  save.mockRestore();
  await talk.leaveEmpty(all);
  expect([talk.problem, talk.isFull]).toEqual(["", true]);
});

test("in a story it is as they are there, and nobody hidden there is named", async () => {
  const [one, una, nix] = [tim(), tim({ name: "Una" }), tim({ name: "Nix" })];
  const full = tim().sections.map((it) => ({ ...it, text: it.text || "Tall." }));
  await beginStory([one, una, nix], [{ own: HOME }], { Una: { sections: full }, Nix: { spoiler: true } });
  const all = await talk.lacking();
  expect(names(all)).toEqual(["Tim"]);
  await talk.leaveEmpty(all);
  expect((await saved(one)).left_empty).toEqual(["appearance"]);
  expect(await talk.lacking()).toEqual([]);
  // The same in every other story.
  screen = { name: "change", thing: one.id };
  expect(await talk.lacking()).toEqual([]);
});

test("a story that the AI may not read is asked about first, and a no sends nothing", async () => {
  const one = tim();
  await beginStory([one], []);
  const all = await talk.lacking();
  const press = async (yes: boolean) => {
    const filling = talk.fillIn(all);
    await vi.waitFor(() => expect(talk.question).not.toBeNull());
    talk.reply(yes);
    await filling;
  };
  await press(false);
  expect(ai.asked).toHaveLength(0);
  expect(talk.problem).toContain("may not read it");
  talk.startOver();
  ai.moves = [{ draft: { ref: "character-2", sections: [{ title: "Appearance", text: "Tall." }] } }];
  await press(true);
  expect(ai.sent).toContain("hates mornings");
  // It counts in this story, like every change that is asked for in it.
  expect(answerOf(talk).drafts[0]?.only?.name).toBe("The Harbour");
});
