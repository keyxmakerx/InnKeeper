// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import type { LedgerStart } from "../../protocol/LedgerStart";
import type { Piece } from "../../protocol/Piece";
import { playInn } from "../chat/testing";
import stored from "../data/stored/0.1.0-beta.9-keeper-beside.json";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { asStored, besideNow, dressedIn, wantsOutfit } from "./beside";
import { type Draft, labelOf } from "./drafts.svelte";
import type { KeptTalk } from "./kept";
import { opener } from "./opener.svelte";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, Store, WHOLE } from "./testing";

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
let screen: Screen;
const talkWith = (data: Store["data"], choice: string) =>
  new Talk({ data, models: modelsOf([ai.choice(choice)]), has: () => true, screen: () => screen, onsignedout: () => {} });
beforeEach(async () => {
  screen = { name: "start" };
  ai = await PretendAi.start();
  store = new Store();
  talk = talkWith(store.data, HOME);
});
afterEach(() => {
  talk.close();
  ai.stop();
  opener.entry = undefined;
});

const offers = (at = -1) => JSON.stringify(ai.asked.at(at)!.tools).includes('"more_of_them"');
const drafted = (): Draft => answerOf(talk).drafts[0]!;
const parts = (draft = drafted()) => draft.fields.map((one) => [labelOf(one), one.before, one.text]);
const saved = async (id: string) => {
  const item = await store.get(id);
  return (item?.state === "open" ? item.content : undefined) as Piece;
};
const told = () => JSON.stringify(ai.results);

const TRAVEL = "7a1f3c52-9d0e-4b6a-8c11-2f5e9b7d4a30";
const ledger: LedgerStart = {
  lines: [
    { line: { piece: "Boots" }, now: "worn", secret: false },
    { line: { piece: "Knife" }, now: "hidden", secret: true },
    { line: "doing", now: "Sweeping", secret: false },
    { line: { other: "Health" }, now: { now: 7, most: 9 }, secret: false },
    { line: { other: "Letter" }, now: "sewn into the coat", secret: true },
  ],
  outfits: [{ id: TRAVEL, name: "Travel", pieces: [{ name: "Grey cloak", state: "open" }] }],
};
/** Wren, whose page is open and whom the AI has read. */
async function wren(change: (piece: Piece) => Piece = (one) => one) {
  const made = person("Wren");
  const piece = change({ ...made, age: 30, tags: ["inn"], voice: { ...made.voice!, ledger } });
  store.put("character", piece);
  screen = { name: "change", thing: piece.id } as unknown as Screen;
  ai.moves = [{ read: { ref: "character-1" } }, "Read."];
  await talk.send("Look at her");
  return piece;
}
const wish = async (wanted: object, words = "Change that") => {
  ai.moves = [{ more_of_them: { ref: "character-1", ...wanted } }, "Here."];
  await talk.send(words);
};

test("whoever is read is told with outfits, their beginning and the rest", async () => {
  await wren();
  const { text } = ai.results[0] as { text: string };
  expect(text).toContain("## Outfits\nTravel: Grey cloak (open)");
  expect(text).toContain("## How they begin a story\nWears: Boots, Knife (hidden, secret)\nDoing: Sweeping\nHealth: 7 of 9\nLetter: sewn into the coat (secret)");
  expect(text).toContain("How much they say: Usual.");
  expect(text).toContain("Tags: inn");
});

test("the tool is there once somebody is in play, and somebody new can have them if the words are about it", async () => {
  ai.moves = ["Hello."];
  await talk.send("What can you do?");
  expect(offers()).toBe(false);
  store.put("character", person("Wren"));
  ai.moves = [{ search: { words: "wren" } }, "Yes."];
  await talk.send("Is Wren any good?");
  // The name alone offers nothing, or the tool would tell that there is somebody of it.
  expect(offers(-2)).toBe(false);
  expect(offers()).toBe(true);
  ai.moves = ["Yes."];
  talk.startOver();
  await talk.send("Do people have outfits here?");
  expect(offers()).toBe(false);
  expect(JSON.stringify(ai.asked.at(-1)!.tools)).toContain('"outfits"');
});

test("somebody whose name is a spoiler offers nothing", async () => {
  const hidden: Piece = { ...person("Wren"), spoiler: true };
  store.put("character", hidden);
  ai.moves = ["No idea."];
  await talk.send("Is Wren any good?");
  expect(offers()).toBe(false);
});

test("all of it is drafted beside what stands there, saved part by part, and taken back", async () => {
  const before = await wren();
  await wish({
    outfits: [{ name: "travel", wears: "Grey cloak, wet boots (off)" }, { name: "Festival", wears: "red scarf" }],
    starts: [{ line: "wears", now: "Boots (torn), knife (hidden)" }, { line: "wound", now: "a cut on the hand" }, { line: "Health", now: "3 of 9" }, { line: "letter", now: "burnt" }],
    says: "few_words", speaks_up: 20, importance: "critical", tags: ["inn", "sailor"],
  });
  const draft = drafted();
  expect(parts()).toEqual([
    ["Outfit: Travel", "Grey cloak (open)", "Grey cloak, wet boots (off)"],
    ["Outfit: Festival", "", "red scarf"],
    ["Begins: Wears", "Boots, Knife (hidden, secret)", "Boots (torn), knife (hidden, secret)"],
    ["Begins: Wound", "", "a cut on the hand"],
    ["Begins: Health", "7 of 9", "3 of 9"],
    ["Begins: Letter", "sewn into the coat", "burnt"],
    ["How much they say", "Usual", "Few words"],
    ["Speaks up unasked", `${before.voice!.talkativeness}%`, "20%"],
    ["How important", "Standard", "Critical"],
    ["Tags", "inn", "inn, sailor"],
  ]);
  expect(draft.fields.find(({ title }) => title === "Letter")!.known).toBe("Wren and the narrator alone");
  expect(await saved(before.id)).toEqual(before);

  await talk.drafts.keepAll(draft);
  expect(draft.problem).toBe("");
  const now = await saved(before.id);
  expect(now.voice!.ledger.outfits.map(({ name, pieces }) => [name, pieces.length])).toEqual([["Travel", 2], ["Festival", 1]]);
  expect(now.voice!.ledger.outfits[0]!.id).toBe(TRAVEL);
  expect(now.voice!.ledger.lines.filter(({ secret }) => secret).map(({ now }) => now)).toEqual(["hidden", "burnt"]);
  expect(now).toMatchObject({ importance: "critical", tags: ["inn", "sailor"], voice: { wordiness: "few_words", talkativeness: 20 } });
  expect(now.sections).toEqual(before.sections);

  for (const { id } of draft.fields) await talk.drafts.undo(draft, id);
  expect(draft.problem).toBe("");
  const { drafted_from_private: _, drafted_from_outside: __, ...back } = await saved(before.id);
  expect(back).toMatchObject({ importance: before.importance, tags: before.tags, voice: before.voice });
});

test("one that goes shows what is lost, and comes back as it was", async () => {
  const before = await wren();
  await wish({ outfits: [{ name: "Travel", remove: true }, { name: "Ball", remove: true }], starts: [{ line: "letter", remove: true }] });
  expect(parts()).toEqual([["Outfit: Travel", "Grey cloak (open)", "Taken out"], ["Begins: Letter", "sewn into the coat", "Taken out"]]);
  expect(told()).toContain("There is no “Ball” to take out.");
  const draft = drafted();
  await talk.drafts.keepAll(draft);
  const { ledger: now } = (await saved(before.id)).voice!;
  expect([now.outfits.length, now.lines.length]).toEqual([0, 4]);
  for (const { id } of draft.fields) await talk.drafts.undo(draft, id);
  expect((await saved(before.id)).voice!.ledger).toEqual(ledger);
});

test("an empty text takes nothing out", async () => {
  await wren();
  await wish({ outfits: [{ name: "Travel", wears: "" }], starts: [{ line: "doing", now: "" }], says: "" });
  expect(told()).toContain("Say what to change");
  expect(answerOf(talk).drafts).toHaveLength(0);
});

test("the person's own words on the card are saved the same way, and what does not fit is said", async () => {
  const before = await wren();
  await wish({ outfits: [{ name: "Travel", wears: "cloak" }], speaks_up: 30 });
  const draft = drafted();
  const [outfit, speaks] = draft.fields;
  talk.drafts.change(draft, speaks!.id, "often");
  await talk.drafts.keep(draft, speaks!.id);
  expect(draft.problem).toContain("0% to 100%");
  talk.drafts.change(draft, outfit!.id, "cloak ,hat(off)");
  await talk.drafts.keep(draft, outfit!.id);
  expect((await saved(before.id)).voice!.ledger.outfits[0]!.pieces).toEqual([{ name: "cloak", state: "worn" }, { name: "hat", state: "off" }]);
  await talk.drafts.undo(draft, outfit!.id);
  expect(draft.problem).toBe("");
  expect((await saved(before.id)).voice!.ledger.outfits).toEqual(ledger.outfits);
});

test("what changed meanwhile is not written over", async () => {
  const before = await wren();
  await wish({ outfits: [{ name: "Travel", wears: "cloak" }] });
  const now: Piece = { ...before, voice: { ...before.voice!, ledger: { ...ledger, outfits: [{ ...ledger.outfits[0]!, pieces: [{ name: "Coat", state: "worn" }] }] } } };
  store.put("character", now);
  const draft = drafted();
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toContain("changed since");
  expect(draft.fields[0]).toMatchObject({ before: "Coat", state: undefined });
});

test("a feeling is a secret, and nobody under 18 begins in a courting mood", async () => {
  await wren((one) => ({ ...one, age: 15 }));
  await wish({ starts: [{ line: "feeling", now: "flirty" }] });
  expect(told()).toContain("under 18");
  await wish({ starts: [{ line: "feeling", now: "tired" }] });
  expect(drafted().fields[0]).toMatchObject({ title: "Feeling", isSecret: true });
  await talk.drafts.keepAll(drafted());
  expect(drafted().problem).toBe("");
});

test("somebody whom it has not read is read first", async () => {
  const piece = { ...person("Wren"), voice: { ...person("Wren").voice!, ledger } };
  store.put("character", piece);
  screen = { name: "change", thing: piece.id } as unknown as Screen;
  await wish({ outfits: [{ name: "Travel", wears: "cloak" }] });
  expect(answerOf(talk).drafts).toHaveLength(0);
  expect(told()).toContain("Grey cloak (open)");
});

test("somebody new gets them too, also by name", async () => {
  ai.moves = [
    { draft: { kind: "character", name: "Tomas", line: "Mends lamps.", age: 40 } },
    { more_of_them: { ref: "Tomas", outfits: [{ name: "Work", wears: "overalls" }], starts: [{ line: "carries", now: "a lamp" }] } },
    "Here.",
  ];
  await talk.send("Make Tomas, who mends lamps");
  const draft = drafted();
  expect(parts(draft).slice(-2)).toEqual([["Outfit: Work", "", "overalls"], ["Begins: Carries", "", "a lamp"]]);
  await talk.drafts.keepAll(draft);
  expect((await saved(draft.id)).voice!.ledger.outfits[0]).toMatchObject({ name: "Work", pieces: [{ name: "overalls", state: "worn" }] });
});

test("somebody new has them in one answer if the words speak of them", async () => {
  ai.moves = [{ draft: { kind: "character", name: "Tomas", line: "Mends lamps.", age: 40, outfits: [{ name: "Work", wears: "overalls" }], starts: [{ line: "carries", now: "a lamp" }] } }, "Here."];
  await talk.send("Make Tomas, who mends lamps, with a work outfit");
  expect(offers(0)).toBe(false);
  expect(JSON.stringify(ai.asked[0]!.tools)).toContain('"outfits"');
  expect(parts(drafted()).slice(-2)).toEqual([["Outfit: Work", "", "overalls"], ["Begins: Carries", "", "a lamp"]]);
});

test("somebody new is dressed in the same answer, and nobody is asked for it", async () => {
  ai.moves = [
    {
      draft: { ...fair.draft, wears: "bunting" },
      "draft#2": { ...fair["draft#2"], wears: "grey cloak, wet boots" },
      "draft#3": fair["draft#3"],
    },
  ];
  await talk.send("Make a scene at a fair with two people");
  expect(ai.asked).toHaveLength(1);
  expect(JSON.stringify(ai.asked[0]!.tools)).toContain('"wears"');
  const wears = talk.drafts.all.flatMap(({ title, fields }) => fields.flatMap(({ what, text }) => (what === "starts" ? [[title, text]] : [])));
  expect(wears).toEqual([["Mara Quill", "grey cloak, wet boots"]]);
  expect(told()).not.toContain("has outfits and a beginning");
  const mara = talk.drafts.all.find(({ title }) => title === "Mara Quill")!;
  await talk.drafts.keepAll(mara);
  expect((await saved(mara.id)).voice!.ledger.lines.map(({ line }) => line)).toEqual([{ piece: "grey cloak" }, { piece: "wet boots" }]);
});

test("what somebody new wears is made to fit", () => {
  expect(dressedIn("grey cloak, boots (wet)")).toBe("grey cloak, boots (wet)");
  expect(dressedIn("Flour-dusted apron over a grey wool shirt with rolled sleeves, a scarf tied over her long dark hair, no hat, boots, boots")).toBe("Flour-dusted apron, grey wool shirt, scarf, boots");
  expect(dressedIn("a heavy ring of kitchen keys at her belt, a long coat of the finest black lamb's wool")).toBe("heavy ring of kitchen keys, long coat");
  expect(["none", "Nothing yet", ""].map(dressedIn)).toEqual(["", "", ""]);
  expect(dressedIn(Array.from({ length: 20 }, (_, at) => `ring ${at}`).join(", ")).split(", ")).toHaveLength(12);
});

const fair = {
  draft: { kind: "scene", name: "The Fair", sections: [{ title: "Situation", text: "Snow falls on the stalls." }, ...EVENTS], cast: ["Mara Quill", "Tomas Reed"] },
  "draft#2": { kind: "character", name: "Mara Quill", age: 40, line: "Rows the ferry.", ...WHOLE },
  "draft#3": { kind: "character", name: "Tomas Reed", age: 41, line: "Mends lamps.", ...WHOLE },
};
const asked = () => ai.asked.flatMap(({ messages }) => messages.at(-1)!.content).filter((one) => String(one).includes("nobody has one under outfits"));

test("an outfit that was wished for with a new scene is asked for once if nobody has it", async () => {
  ai.moves = [fair, { more_of_them: { ref: "Mara Quill", outfits: [{ name: "Party", wears: "red scarf" }] } }];
  await talk.send("Make a scene at a fair with two people, and give one of them a party outfit");
  expect(asked()).toHaveLength(1);
  expect(asked()[0]).toContain("Tomas Reed, ref ");
  const outfits = talk.drafts.all.flatMap(({ title, fields }) => fields.flatMap(({ what, text }) => (what === "outfit" ? [[title, text]] : [])));
  expect(outfits).toEqual([["Mara Quill", "red scarf"]]);
  expect(talk.problem).toBe("");

  // Nothing is asked about it with the next wish.
  ai.moves = ["You are welcome."];
  await talk.send("Thanks, a nice outfit");
  expect(asked()).toHaveLength(1);
});

test("nobody is asked about an outfit twice, or without a wish for one", async () => {
  ai.moves = [fair, "All is done."];
  await talk.send("Make a scene at a fair with two people, and give one of them a party outfit");
  expect(asked()).toHaveLength(1);
  talk.close();
  talk = talkWith(store.data, HOME);
  const before = ai.asked.length;
  ai.moves = [fair];
  await talk.send("Make a scene at a fair with two people who wear warm clothes");
  expect(ai.asked).toHaveLength(before + 1);
  expect(["a party outfit", "with a wardrobe", "no events, but an outfit"].map(wantsOutfit)).toEqual([true, true, true]);
  expect(["no outfits please", "don't give them any outfit", "in warm clothes"].map(wantsOutfit)).toEqual([false, false, false]);
});

test("whoever begins in an outfit wears its pieces", async () => {
  await wren();
  await wish({ outfits: [{ name: "Work", wears: "overalls, tall boots (wet)" }], starts: [{ line: "wears", now: "her work outfit, cap, overalls" }] });
  expect(parts()).toEqual([["Outfit: Work", "", "overalls, tall boots (wet)"], ["Begins: Wears", "Boots, Knife (hidden, secret)", "overalls, tall boots (wet), cap"]]);
  await wish({ starts: [{ line: "wears", now: "travel clothes" }] });
  expect(parts().at(-1)!.at(-1)).toBe("Grey cloak (open)");
});

test("a persona gets outfits and a beginning, and none of the rest", async () => {
  const piece: Piece = { ...person("Sam"), voice: null };
  store.put("persona", piece);
  screen = { name: "change", thing: piece.id } as unknown as Screen;
  ai.moves = [{ read: { ref: "persona-1" } }, { more_of_them: { ref: "persona-1", outfits: [{ name: "Rain", wears: "coat" }], says: "talkative" } }, "Here."];
  await talk.send("Give me a coat");
  expect(parts()).toEqual([["Outfit: Rain", "", "coat"]]);
  expect(told()).toContain("none of the rest");
  await talk.drafts.keepAll(drafted());
  expect((await saved(piece.id)).voice!.ledger.outfits).toHaveLength(1);
});

test("more than fits is not drafted", async () => {
  await wren();
  const many = Array.from({ length: 13 }, (_, at) => `piece ${at}`).join(", ");
  await wish({ outfits: [{ name: "Big", wears: many }], starts: Array.from({ length: 12 }, (_, at) => ({ line: `Line ${at}`, now: "x" })) });
  expect(told()).toContain("At most 12 pieces");
  // Clothes and three lines are there.
  expect(parts().filter(([name]) => name!.startsWith("Begins"))).toHaveLength(8);
});

test("in an open story outfits count there, and the rest is sent where it belongs", async () => {
  const { story, data, who, store: records } = await playInn();
  talk.close();
  const [service] = story.saved!.readers;
  if (!service || !("own" in service)) throw new Error("no service");
  const marta = who.Marta.character;
  screen = { name: "write", story: story.id } as unknown as Screen;
  opener.entry = marta;
  talk = talkWith(data as never, service.own);
  ai.moves = [
    { read: { ref: "character-2" } },
    { more_of_them: { ref: "character-2", outfits: [{ name: "Market", wears: "shawl" }], starts: [{ line: "wound", now: "a cut" }], importance: "minor" } },
    "Here.",
  ];
  await talk.send("Give her a second outfit");
  expect(offers()).toBe(true);
  expect(ai.sent).toContain("already, so its Ledger");
  expect(parts()).toEqual([["Outfit: Market", "", "shawl"]]);
  expect(told()).toContain("use correct for that");
  expect(told()).toContain("on the page of the story");
  await talk.drafts.keepAll(drafted());
  expect(drafted().problem).toBe("");
  const item = records.items.get(marta);
  const outfits = (item?.state === "open" ? (item.content as Piece) : undefined)!.voice!.ledger.outfits;
  expect(outfits.some(({ name }) => name === "Market")).toBe(false);
});

test("names with a comma and states with brackets do not come apart", () => {
  const piece = person("Wren");
  const odd = { ...piece, voice: { ...piece.voice!, ledger: { lines: [], outfits: [{ id: TRAVEL, name: "Odd", pieces: [{ name: "Coat, long", state: "torn (left)" }] }] } } };
  const now = besideNow(odd, { what: "outfit", title: "odd" })!;
  expect(now).toBe("Coat long (torn left)");
  expect(asStored({ what: "outfit", title: "Odd" }, now)).toBe(now);
});

test("a conversation that beta 9 kept opens as it was, and all that it drafted can be kept", async () => {
  // Never edit that file, as `data/stored.test.ts` says.
  const [piece, { id, content }] = structuredClone(stored) as unknown as [{ content: Piece }, { id: string; content: KeptTalk }];
  talk.close();
  store.put("character", piece.content);
  store.put("settings", { ...content, id });
  talk = talkWith(store.data, HOME);
  await talk.loaded;
  expect(talk.drafts.all.map((one) => JSON.parse(JSON.stringify(one.toKeep())) as unknown)).toEqual(content.drafts);
  for (const one of talk.drafts.all) {
    await talk.drafts.keepAll(one);
    expect(one.problem).toBe("");
  }
  const [wren, tomas] = [await saved(piece.content.id), await saved(content.drafts[1]!.id)];
  expect(wren).toMatchObject({ importance: "critical", tags: ["inn", "bridge"], voice: { wordiness: "few_words", talkativeness: 20 } });
  const { outfits, lines } = wren.voice!.ledger;
  expect(outfits.map(({ name, pieces }) => [name, pieces.length])).toEqual([["Travel", 2], ["Festival", 1]]);
  expect(outfits[0]!.id).toBe(piece.content.voice!.ledger.outfits[0]!.id);
  expect(lines.map(({ now, secret }) => [now, secret])).toEqual([["torn", false], ["hidden", true], ["burnt", true]]);
  expect(tomas).toMatchObject({ name: "Tomas", age: 40, voice: { ledger: { outfits: [{ name: "Work" }], lines: [{ now: "a lamp" }] } } });
});
