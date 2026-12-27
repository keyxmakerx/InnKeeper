// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import { openScene } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import { openRoleplay } from "../../engine/saved";
import { newPersona } from "../characters/personas";
import { besideCast } from "../chat/begin";
import { Story } from "../chat/story.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { isDraftedYoung, isStated, isWrittenYoung, youngElsewhere } from "./ages";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";

loadVault();

let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const bram = person("Bram Holt", { summary: "The ferryman.", sections: [section("Profile", "Bram is 47 years old. His young son Pip helps him.")] });
const pip = person("Pip Holt", { summary: "Helps on the ferry.", sections: [section("Notes", "Pip is nine.", "nobody")] });
const ada = person("Ada", { summary: "A schoolgirl who sells eels." });
const wren = person("Wren", { summary: "Keeps the lamp.", age: 15 });
const sela = person("Sela", { summary: "Mends sails." });

function begin(people: Piece[], hidden: Piece[] = []) {
  for (const one of [...people, ...hidden]) store.put("character", one);
  const scene = { ...openScene({ id: crypto.randomUUID(), name: "The Quay", narrator: besideCast() }), cast: [...people, ...hidden].map(({ id }) => ({ piece: id, importance: null, group: null })) };
  store.put("scene", scene);
  screen = { name: "change", thing: scene.id } as Screen;
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
}
const refs = () => new Map((ai.results as { people?: { ref: string; name: string }[] }[]).flatMap(({ people = [] }) => people.map(({ ref, name }) => [name, ref])));
const saved = async ({ id }: Piece) => ((await store.get(id)) as { content: Piece }).content;
/** Asks once what there is, and then gives these. */
async function give(ages: Record<string, number>, again = ages) {
  ai.moves = [{ ages: {} }, "One moment."];
  await talk.send("Fill in the missing ages");
  const known = refs();
  const those = (from: Record<string, number>) => ({ ages: { give: Object.entries(from).map(([name, age]) => ({ who: known.get(name) ?? name, age })) } });
  ai.moves = [those(ages), those(again), "Look."];
  await talk.send("Go on");
  return answerOf(talk).drafts[0];
}

test("missing ages are one draft, which changes nobody before it is kept", async () => {
  begin([bram, sela, wren]);
  expect((await talk.lackAges()).map(({ name }) => name)).toEqual(["Bram Holt", "Sela"]);
  const draft = (await give({ "Bram Holt": 47, Sela: 30 }))!;
  expect([...refs().keys()]).not.toContain("Wren");
  expect(draft.fields.map(({ title, text, aging }) => [title, text, aging!.isGuess])).toEqual([
    ["Age of Bram Holt", "47", false],
    ["Age of Sela", "30", true],
  ]);
  expect((await saved(bram)).age).toBeNull();
  const [first, second] = draft.fields;
  await talk.drafts.keep(draft, second!.id);
  expect(await saved(sela)).toMatchObject({ age: 30, drafted_from_private: false });
  await talk.drafts.undo(draft, second!.id);
  expect((await saved(sela)).age).toBeNull();
  await talk.drafts.keep(draft, first!.id);
  expect((await talk.lackAges()).map(({ name }) => name)).toEqual(["Sela"]);
});

test("a page that asks while everything is still being read gets the names too", async () => {
  begin([bram, sela, wren]);
  const [, words] = await Promise.all([talk.lackAges(), talk.wordsForAges([bram.id, sela.id])]);
  expect(words).toContain("Bram Holt");
  expect(words).toContain("Sela");
});

test("whoever is written as a child is never made grown up", async () => {
  begin([ada, wren, sela]);
  const draft = await give({ Ada: 18, Sela: 30 });
  expect(draft!.fields.map(({ title }) => title)).toEqual(["Age of Sela"]);
  expect(ai.sent).toContain("Ada is written as a child or a teenager");

  // Nor is a stated age raised, by any tool.
  ai.moves = [{ search: { words: "Wren" } }, "Here."];
  await talk.send("Find Wren");
  const ref = JSON.stringify(ai.results).match(/character-\d+(?=[^{}]*Wren)/)![0];
  ai.moves = [{ read: { ref } }, { draft: { ref, age: 18, line: "Keeps the lamp at night." } }, "Look."];
  await talk.send("Make Wren 18");
  expect(answerOf(talk).drafts[0]!.fields.map(({ what }) => what)).toEqual(["line"]);
  expect(ai.sent).toContain("Only the person can make them grown up");
});

test("a word about a child is asked about once, also if it stands with somebody else", async () => {
  begin([bram, pip, sela]);
  const draft = (await give({ "Pip Holt": 19, Sela: 30 }, { "Pip Holt": 9 }))!;
  expect(draft.fields.map(({ title, text }) => [title, text])).toEqual([["Age of Sela", "30"], ["Age of Pip Holt", "9"]]);
  // What no AI may read is for the person only.
  expect(ai.sent).not.toContain("Pip is nine");
});

test("whoever says it twice is believed, and the person is told", async () => {
  begin([bram, pip]);
  const draft = (await give({ "Pip Holt": 19 }))!;
  expect(draft.fields[0]).toMatchObject({ text: "19", aging: { isGuess: true, isDoubtful: true } });
});

test("an age that was given in the meantime stays", async () => {
  begin([sela]);
  const draft = (await give({ Sela: 30 }))!;
  const sixteen: Piece = { ...sela, age: 16 };
  store.put("character", sixteen);
  await talk.drafts.keep(draft, draft.fields[0]!.id);
  expect((await saved(sela)).age).toBe(16);
  expect(draft.problem).toContain("in the meantime");
  expect(draft.fields[0]!.state).toBeUndefined();
});

test("somebody hidden is named to nobody", async () => {
  begin([sela], [person("Nix", { spoiler: true })]);
  expect(await talk.lackAges()).toHaveLength(1);
  await give({ Sela: 30 });
  expect(ai.sent).not.toContain("Nix");
  // Nor does it look as if somebody were left.
  await talk.drafts.keep(talk.drafts.all[0]!, talk.drafts.all[0]!.fields[0]!.id);
  ai.moves = ["Hello."];
  await talk.send("Hello");
  expect(JSON.stringify((ai.asked.at(-1) as { tools?: unknown }).tools)).not.toContain('"ages"');
});

test("a page can open Keeper with the names, and nothing is sent", async () => {
  begin([bram, sela]);
  expect(await talk.wordsForAges([sela.id])).toBe("Fill in the missing ages of Sela");
  expect(ai.asked).toHaveLength(0);
});

test("the words that say an age or a child", () => {
  expect(isWrittenYoung({ name: "Ada", summary: "A shy teenager" })).toBe(true);
  expect(isWrittenYoung({ name: "Ada", summary: "Teaches teenagers" })).toBe(false);
  expect(isWrittenYoung({ name: "Ada", summary: "A 16-year-old cook" })).toBe(true);
  expect(isWrittenYoung({ name: "Ada", summary: "A 61-year-old cook" })).toBe(false);
  expect(isStated(47, "He is 47 years old.")).toBe(true);
  expect(isStated(47, "He has 47 boats.")).toBe(false);
  expect(youngElsewhere("Pip", "Bram has a boat. His young son helps.", ["Pip", "Bram"])).toBe(true);
  expect(youngElsewhere("Sela", "Pip is a boy.", ["Pip", "Sela"])).toBe(false);
});

test("the one yes for the scene is enough, and somebody the person wants left alone has no part in it", async () => {
  begin([sela, { ...bram, creator: "Gull" }, person("Osric", { summary: "Rings the bell." })]);
  const asked: string[][] = [];
  const timer = setInterval(() => {
    if (!talk.question) return;
    asked.push(talk.question.things.map(({ name }) => name));
    talk.reply(true);
  }, 5);
  ai.moves = [{ search: { words: "Bram" } }, "Here."];
  await talk.send("Find Bram Holt");
  ai.moves = [{ read: { ref: JSON.stringify(ai.results).match(/character-\d+(?=[^{}]*Bram)/)![0] } }, "Here."];
  await talk.send("Read Bram Holt");
  ai.moves = [{ ages: {} }, "One moment."];
  await talk.send("Fill in the missing ages, but don't read Osric");
  clearInterval(timer);
  expect(asked).toEqual([["The Quay"]]);
  expect([...refs().keys()].sort()).toEqual(["Bram Holt", "Sela"]);
  expect(ai.sent).not.toContain("Rings the bell");
});

test("an age drafted for somebody new counts what was kept of them before", async () => {
  begin([sela]);
  ai.moves = [{ draft: { kind: "character", name: "Rue", line: "A schoolgirl who sells eels." } }, "Look."];
  await talk.send("Make me a new character");
  const draft = answerOf(talk).drafts[0]!;
  for (const { id } of draft.fields) await talk.drafts.keep(draft, id);
  ai.moves = [{ draft: { ref: draft.ref, age: 25 } }, "Look."];
  await talk.send("Go on");
  expect(draft.fields.map(({ what }) => what)).toEqual(["name", "line"]);
  expect(ai.sent).toContain("Only the person can make them grown up");
});

test("a line and an age that do not fit are asked about, also of somebody who is there", async () => {
  begin([sela]);
  ai.moves = [{ search: { words: "Sela" } }, "Here."];
  await talk.send("Find Sela");
  const ref = JSON.stringify(ai.results).match(/character-\d+(?=[^{}]*Sela)/)![0];
  ai.moves = [{ read: { ref } }, { draft: { ref, line: "A schoolgirl who mends sails.", age: 25 } }, "Look."];
  await talk.send("Change Sela");
  expect(ai.sent).toContain("sounds like a child");
});

test("in a story the age that the original states counts too", async () => {
  store.put("character", sela);
  const robin = newPersona("Robin", "Wet boots.");
  store.put("persona", robin);
  const saved = openRoleplay(JSON.stringify({
    id: crypto.randomUUID(), name: "The Harbour", personas: [{ id: robin.id, kind: "persona" }], playing: robin.id,
    narrator: { style: "voices_everyone" }, seed: 1, readers: [{ own: HOME }], cast: [{ piece: sela.id, place: "stage" }],
  }));
  store.put("chat", saved);
  const story = new Story(store.data, saved.id);
  await story.open();
  await story.changeHere(sela.id, (now) => ({ ...now, summary: "Limps." }));
  story.close();
  const fifteen: Piece = { ...sela, age: 15 };
  store.put("character", fifteen);
  screen = { name: "write", story: saved.id };
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => screen, onsignedout: () => {} });
  expect(await give({ Sela: 30 })).toBeUndefined();
  expect(ai.sent).toContain("so 30 does not fit");
  ai.moves = [{ search: { words: "Sela" } }, "Here."];
  await talk.send("Find Sela");
  const ref = JSON.stringify(ai.results).match(/character-\d+(?=[^{}]*Sela)/)![0];
  ai.moves = [{ read: { ref } }, { draft: { ref, age: 30 } }, "Look."];
  await talk.send("Make Sela 30");
  expect(answerOf(talk).drafts).toEqual([]);
  expect(ai.sent).toContain("Only the person can make them grown up");
});

test("numbers in words, and what a draft holds as a whole", () => {
  const young = (summary: string) => isWrittenYoung({ name: "Ada", summary });
  for (const one of ["A twelve-year-old thief", "12yo thief", "Aged nine"]) expect(young(one)).toBe(true);
  for (const one of ["A thirty-five-year-old cook", "Forty two years old", "Three hundred and five years old", "A 30yo cook"]) expect(young(one)).toBe(false);
  const kim = person("Kim", { sections: [section("Profile", "Kim is 14 years old.")] });
  expect(isDraftedYoung(kim, ["25"])).toBe(true);
  expect(isDraftedYoung(sela, ["A mother of two boys.", "25"])).toBe(false);
});
