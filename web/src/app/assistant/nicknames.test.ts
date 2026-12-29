// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import type { Field } from "./apply";
import type { Draft } from "./drafts.svelte";
import { readDrafts } from "./plain";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, Store } from "./testing";
import { givesNickname, nicknameIn } from "./words";

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
beforeEach(async () => {
  screen = { name: "start" };
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
});
afterEach(() => {
  talk.close();
  ai.stop();
});
const drafted = (): Draft => answerOf(talk).drafts[0]!;
const boxOf = (draft: Draft) => draft.fields.find(({ what }) => what === "nicknames");
const saved = async ({ id }: { id: string }) => ((await store.get(id)) as { content: Piece }).content;
const toolSent = () => JSON.stringify(ai.asked[0]!.tools);
/** What the tools answered, as the last request holds it. */
const told = () => ai.asked.at(-1)!.messages.flatMap(({ role, content }) => (role === "tool" ? [content] : [])).join("\n");

test("a nickname that the person wrote goes into its box, and is saved once kept", async () => {
  ai.moves = [{ draft: { kind: "character", name: "Tomas", nicknames: ["Sparky"] } }, "Here."];
  await talk.send("Make Tomas, an electrician. Everybody calls him Sparky.");
  expect(toolSent()).toContain('"nicknames"');
  const draft = drafted();
  expect(boxOf(draft)?.text).toBe("Sparky");
  expect((await store.list("character")).length).toBe(0);
  await talk.drafts.keep(draft, boxOf(draft)!.id);
  expect((await saved(draft)).nicknames).toEqual(["Sparky"]);
  await talk.drafts.undo(draft, ([...draft.fields, ...draft.decided].find(({ what }) => what === "nicknames") as Field).id);
  expect((await saved(draft)).nicknames ?? []).toEqual([]);
});

test("without one, the AI is not told of the box, and one that it makes up is left out", async () => {
  ai.moves = [{ draft: { kind: "character", name: "Tomas", line: "Mends lamps.", nicknames: ["Sparky"] } }, "Here."];
  await talk.send("Make Tomas, an electrician");
  expect(toolSent()).not.toContain('"nicknames"');
  expect(boxOf(drafted())).toBeUndefined();
  expect(told()).toContain("the person wrote themselves");
});

test("a secret or false name does not go where everybody hears it", async () => {
  ai.moves = [{ draft: { kind: "character", name: "Anna", line: "Sells maps.", nicknames: ["Mara"] } }, "Here."];
  await talk.send("Make Anna. She goes by Anna, but her real name is Mara.");
  expect(boxOf(drafted())).toBeUndefined();
  expect(told()).toContain("belongs in “Secrets”");
});

test("those that are there stay", async () => {
  const tomas = { ...person("Tomas"), nicknames: ["Red"] };
  store.put("character", tomas);
  screen = { name: "character", id: tomas.id } as unknown as Screen;
  ai.moves = [{ search: { words: "Tomas" } }, "One moment."];
  await talk.send("Look at Tomas");
  const ref = (ai.results[0]!.found as { ref: string }[])[0]!.ref;
  ai.moves = [{ draft: { ref, nicknames: ["Sparky", "red"] } }, "Here."];
  await talk.send("Tomas is also known as Sparky or Red");
  const draft = drafted();
  expect(boxOf(draft)?.text).toBe("Red, Sparky");
  await talk.drafts.keep(draft, boxOf(draft)!.id);
  expect(await saved(tomas)).toMatchObject({ nicknames: ["Red", "Sparky"] });
});

test("a nickname goes to nobody but people", async () => {
  ai.moves = [{ draft: { kind: "place", name: "The Quay", line: "Wet.", nicknames: ["Sparky"] } }, "Here."];
  await talk.send("Make a place, the Quay. The locals call it Sparky.");
  expect(boxOf(drafted())).toBeUndefined();
});

test("a model without tools writes them on a line", () => {
  const [draft] = readDrafts("DRAFT character\nName: Tomas\nNicknames: Sparky, Tom\n## Profile\nMends lamps.\nEND").drafts;
  expect(draft!.wanted.nicknames).toEqual(["Sparky", " Tom"]);
});

test.each([
  ["Everybody calls him Sparky", "Sparky", "given"],
  ["His real name is Tomas, everybody calls him Sparky", "Sparky", "given"],
  ["Alle nennen ihn Funke", "Funke", "given"],
  ["Her nicknames are Red and Little Fox", "Little Fox", "given"],
  ["Everybody calls him Sparky", "Spark", undefined],
  ["Sparky is his dog", "Sparky", undefined],
  ["She goes by Anna, a false name", "Anna", "hidden"],
  ["Only I call her Fox, it is a secret", "Fox", "hidden"],
])("in “%s”, %s is %s", (words, name, how) => {
  expect(nicknameIn(name, [words])).toBe(how);
});

test("most messages give none", () => {
  for (const one of ["Make a baker", "What is his name?", "Give Ivo a scar"]) expect(givesNickname(one)).toBe(false);
});
