// @vitest-environment node
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { Tie } from "../../protocol/Tie";
import { newPiece } from "../../engine";
import { newTie, WHOEVER_PLAYS } from "../characters/ties";
import { openRoleplay } from "../../engine/saved";
import { newPersona } from "../characters/personas";
import { emptyBook } from "../characters/records";
import { Story } from "../chat/story.svelte";
import { loadVault } from "../data/testing";
import type { Screen } from "../shell/address";
import { type Draft, labelOf } from "./drafts.svelte";
import { opener } from "./opener.svelte";
import { type Move, PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, EVENTS, modelsOf, person, section, Store, WHOLE } from "./testing";
import { isAboutTies, isForNarrator, isTooYoung, tellsTheUnaware, tieIn, tieText, tiesIn, withoutTheUnaware } from "./tied";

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
  opener.entry = undefined;
});

const add = (name: string, more: Partial<Piece> = {}) => {
  const piece = { ...person(name), age: 40, ...more };
  store.put("character", piece);
  return piece;
};
const say = async (words: string, ...moves: Move[]) => {
  ai.moves = moves;
  await talk.send(words);
};
const pieceOf = async (id: string) => ((await store.get(id)) as { content: Piece }).content;
const tiesIn_ = async (id: string) => ((await pieceOf(id)).ties ?? []).map(({ to, name, what, line, reader }) => ({ to, name, what, line, reader }));
const draftOf = (name: string): Draft => talk.drafts.all.findLast(({ title }) => title === name)!;
const partsOf = (draft: Draft) => draft.fields.filter(({ what }) => what === "tie").map((one) => [labelOf(one), one.before, one.text]);
const sent = () => JSON.stringify(ai.asked.map(({ messages }) => messages));
const offers = () => JSON.stringify(ai.asked.at(-1)!.tools).includes('"back_line"');
const read = (name: string): Move => ({ search: { words: name } });

test("a brother stands on both pages once both cards are kept", async () => {
  const [marta, tobias] = [add("Marta"), add("Tobias")];
  await say(
    "Make Tobias the brother of Marta",
    { search: { words: "marta" }, "search#2": { words: "tobias" } },
    { "read#1": { ref: "Marta" } },
    { more_of_them: { ref: "Marta", ties: [{ who: "Tobias", what: "brother", line: "Tobias owes Marta a boat.", back: "sister", back_line: "Marta still waits for the boat." }] } },
    "Here.",
  );
  expect(talk.problem).toBe("");
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["Marta", "Tobias"]);
  expect(partsOf(draftOf("Marta"))).toEqual([["Connection: Tobias", "", "brother: Tobias owes Marta a boat."]]);
  expect(partsOf(draftOf("Tobias"))).toEqual([["Connection: Marta", "", "sister: Marta still waits for the boat."]]);
  await talk.drafts.keepAll(draftOf("Marta"));
  expect(await tiesIn_(tobias.id)).toEqual([]);
  await talk.drafts.keepAll(draftOf("Tobias"));
  expect(await tiesIn_(marta.id)).toEqual([{ to: tobias.id, name: "Tobias", what: "brother", line: "Tobias owes Marta a boat.", reader: "everyone" }]);
  expect(await tiesIn_(tobias.id)).toEqual([{ to: marta.id, name: "Marta", what: "sister", line: "Marta still waits for the boat.", reader: "everyone" }]);
  const [field] = draftOf("Marta").fields;
  await talk.drafts.undo(draftOf("Marta"), field!.id);
  expect(await tiesIn_(marta.id)).toEqual([]);
});

const whole = (name: string, more: object = {}) => ({ kind: "character", name, age: 40, line: "Works at the harbour.", ...WHOLE, ...more });

test("without a line for the other side the same one stands on both pages, unless only one of them knows it", async () => {
  for (const name of ["Marta", "Tobias", "Jory"]) add(name);
  const line = "Tobias owes Marta a boat.";
  const ties = [{ who: "Tobias", what: "brother", line, back: "sister" }, { who: "Jory", what: "uncle", line: "Jory is her real father, and only Marta knows.", back: "niece", knows: "character" }];
  await say("Make Tobias the brother and Jory the uncle of Marta", { search: { words: "marta" }, "search#2": { words: "tobias" }, "search#3": { words: "jory" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties } }, "Here.");
  expect(partsOf(draftOf("Tobias"))).toEqual([["Connection: Marta", "", `sister: ${line}`]]);
  expect(partsOf(draftOf("Jory"))).toEqual([["Connection: Marta", "", "niece"]]);
});

test.each(["character", "narrator"] as const)("an AI that changes only the line leaves it to those who knew it: %s", async (reader) => {
  const tobias = add("Tobias");
  const marta = add("Marta", { ties: [newTie(tobias.id, "Tobias", { what: "brother", line: "He was given away.", reader })] });
  const line = "He was given away at the ferry.";
  await say("Change the line about her brother Tobias on the page of Marta", { search: { words: "marta" }, "search#2": { words: "tobias" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [{ who: "Tobias", what: "brother", line, back: "sister" }] } }, "Here.");
  await talk.drafts.keepAll(draftOf("Marta"));
  await talk.drafts.keepAll(draftOf("Tobias"));
  expect(await tiesIn_(marta.id)).toMatchObject([{ line, reader }]);
  expect(await tiesIn_(tobias.id)).toMatchObject([reader === "narrator" ? { line, reader } : { what: "sister", line: "" }]);
});

test("the same while it is only drafted, until the AI says otherwise", async () => {
  const marta = add("Marta");
  add("Tobias");
  const draft = (more: object): Move => ({ more_of_them: { ref: "Marta", ties: [{ who: "Tobias", what: "brother", ...more }] } });
  const reader = () => draftOf("Marta").fields.find(({ what }) => what === "tie")?.reader;
  await say("Make Tobias the brother of Marta, and he does not know", { search: { words: "marta" }, "search#2": { words: "tobias" } }, { read: { ref: "Marta" } }, draft({ line: "He was given away.", knows: "character" }), "Here.");
  await say("Write the line about her brother anew", draft({ line: "He grew up inland." }), "Here.");
  expect(reader()).toBe("character");
  expect(draftOf("Tobias")).toBeUndefined();
  await say("Now her brother may know it", draft({ line: "He grew up inland.", knows: "everyone" }), "Here.");
  expect(reader()).toBe("everyone");
  expect(await tiesIn_(marta.id)).toEqual([]);
});

const fair = { kind: "scene", name: "The Fair", sections: [{ title: "Situation", text: "Snow falls on the stalls." }, ...EVENTS], cast: ["Mara Quill", "Tomas Reed"] };

test("two people of a new scene are tied together, whoever is written first", async () => {
  await say("Make a scene at a fair with two people", {
    draft: fair,
    "draft#2": whole("Mara Quill", { ties: [{ who: "Tomas Reed", what: "brother", line: "Tomas taught Mara to row.", back: "sister", back_line: "Mara rows better than Tomas." }, { who: "Old Jory", what: "uncle" }] }),
    "draft#3": whole("Tomas Reed"),
  });
  expect(offers()).toBe(true);
  expect(ai.asked).toHaveLength(1);
  const [mara, tomas] = [draftOf("Mara Quill"), draftOf("Tomas Reed")];
  expect(partsOf(tomas)).toEqual([["Connection: Mara Quill", "", "sister: Mara rows better than Tomas."]]);
  // The name that the person gives them on the card is the one that is kept.
  talk.drafts.change(tomas, tomas.fields.find(({ what }) => what === "name")!.id, "Tomas Lind");
  await talk.drafts.keepAll(mara);
  await talk.drafts.keepAll(tomas);
  expect(await tiesIn_(mara.id)).toEqual([
    { to: tomas.id, name: "Tomas Lind", what: "brother", line: "Tomas taught Mara to row.", reader: "everyone" },
    { to: null, name: "Old Jory", what: "uncle", line: "", reader: "everyone" },
  ]);
  expect(await tiesIn_(tomas.id)).toMatchObject([{ to: mara.id, name: "Mara Quill" }]);
});

test("whom two new people are to each other is asked for once, with something else or if the person speaks of it", async () => {
  const asked = () => ai.asked.filter(({ messages }) => String(messages.at(-1)!.content).includes("who the others are to them")).length;
  const both = { draft: fair, "draft#2": whole("Mara Quill"), "draft#3": whole("Tomas Reed") };
  await say("Make a scene at a fair with two people", both);
  expect([ai.asked.length, asked()]).toEqual([1, 0]);
  talk.startOver();
  await say("Make a scene at a fair with two people who know each other", both, { draft: { ref: "draft-9", ties: [{ who: "Tomas Reed", what: "cousin", back: "cousin" }] } });
  expect(asked()).toBe(1);
  expect(partsOf(draftOf("Mara Quill"))).toEqual([["Connection: Tomas Reed", "", "cousin"]]);
  expect(partsOf(draftOf("Tomas Reed"))).toEqual([["Connection: Mara Quill", "", "cousin"]]);
});

test("those that are kept at once stand in the order of the card", async () => {
  add("Tobias");
  const marta = add("Marta");
  await say("Who belongs to Marta? Tobias is a friend, Bea an aunt", { search: { words: "marta" }, "search#2": { words: "tobias" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [{ who: "Tobias", what: "friend" }, { who: "Bea", what: "aunt" }] } }, "Here.");
  const draft = draftOf("Marta");
  await Promise.all(draft.fields.map(({ id }) => talk.drafts.keep(draft, id)));
  expect((await tiesIn_(marta.id)).map(({ name }) => name)).toEqual(["Tobias", "Bea"]);
});

test("a connection that is kept as a name leads to them once they are written", async () => {
  await say("Make Mara, whose brother is Tomas", { draft: whole("Mara", { ties: [{ who: "Tomas", what: "brother" }] }) }, "Here.");
  const mara = draftOf("Mara");
  await talk.drafts.keepAll(mara);
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: null, name: "Tomas" }]);
  await say("Now make her brother Tomas too", { draft: whole("Tomas") }, "Here.");
  await talk.drafts.settled();
  const tomas = draftOf("Tomas");
  // Until he is kept it would lead to nobody.
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: null, name: "Tomas" }]);
  await talk.drafts.keepAll(tomas);
  await talk.drafts.settled();
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: tomas.id, name: "Tomas" }]);
  // The app knows what a brother's sister or brother is.
  expect(partsOf(tomas)).toEqual([["Connection: Mara", "", "sibling"]]);
});

test("a connection to somebody new who is never kept stays a name", async () => {
  await say("Make a scene at a fair with two people", { draft: fair, "draft#2": whole("Mara Quill", { ties: [{ who: "Tomas Reed", what: "brother", back: "sister" }] }), "draft#3": whole("Tomas Reed") });
  const [mara, tomas] = [draftOf("Mara Quill"), draftOf("Tomas Reed")];
  // What the person calls him on the card is not told by it.
  talk.drafts.change(tomas, tomas.fields.find(({ what }) => what === "name")!.id, "Tomas Lind");
  await talk.drafts.keepAll(mara);
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: null, name: "Tomas Reed" }]);
  await say("Thanks", "You are welcome.");
  expect(sent()).not.toContain("Lind");
  for (const { id } of tomas.fields) talk.drafts.throwAway(tomas, id);
  await talk.drafts.settled();
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: null, name: "Tomas Reed" }]);
  await talk.drafts.undo(mara, mara.fields.find(({ what }) => what === "tie")!.id);
  expect(await tiesIn_(mara.id)).toEqual([]);
});

test("a kept word about love does not lead to somebody who turns out to be under 18", async () => {
  await say("Make Mara, whose husband is Pip", { draft: whole("Mara", { ties: [{ who: "Pip", what: "husband" }] }) }, "Here.");
  await talk.drafts.keepAll(draftOf("Mara"));
  await say("Now make Pip too", { draft: whole("Pip") }, "Here.");
  const pip = draftOf("Pip");
  // The person changes the age on the card, after the AI wrote it.
  talk.drafts.change(pip, pip.fields.find(({ what }) => what === "age")!.id, "15");
  await talk.drafts.keepAll(pip);
  await talk.drafts.settled();
  expect(await tiesIn_(draftOf("Mara").id)).toMatchObject([{ to: null, name: "Pip" }]);
});

test("in a story they are called and as old as they are there", async () => {
  const [marta, ravel, pip] = [add("Marta"), add("Lord Ravel"), add("Pip")];
  const persona = newPersona("Robin", "");
  store.put("persona", persona);
  const saved = openRoleplay(JSON.stringify({ id: crypto.randomUUID(), name: "Fog", personas: [{ id: persona.id, kind: "persona" }], playing: persona.id, narrator: { style: "voices_everyone" }, seed: 1, readers: [{ own: HOME }], cast: [marta, ravel, pip].map(({ id }) => ({ piece: id, place: "stage" })) }));
  store.put("chat", saved);
  const open = new Story(store.data, saved.id);
  await open.open();
  await open.changeHere(ravel.id, (now) => ({ ...now, name: "Grey Stranger" }));
  await open.changeHere(pip.id, (now) => ({ ...now, age: 15 }));
  open.close();
  screen = { name: "write", story: saved.id };
  await say("Make Grey Stranger a friend of Marta, and Pip her husband", { read: { ref: "story-1" } }, { read: { ref: "story-2" } }, read("marta"), read("grey stranger"), read("pip"),
    { more_of_them: { ref: "Marta", ties: [{ who: "character-3", what: "friend" }] } }, { more_of_them: { ref: "Marta", ties: [{ who: "Pip", what: "husband" }] } }, "Here.");
  expect(partsOf(draftOf("Marta"))).toEqual([["Connection: Grey Stranger", "", "friend"]]);
  expect(JSON.stringify(ai.results)).toContain("under 18");
  expect(sent()).not.toContain("Ravel");
  await talk.drafts.keepAll(draftOf("Marta"));
  const own = JSON.stringify(await store.list("own", saved.id));
  expect(own).toContain('"name":"Grey Stranger","what":"friend"');
  expect(own).not.toContain('"name":"Lord Ravel","what"');
});

test("nobody hidden is told by what somebody else says of them, and a tie for no AI is never spoken of", async () => {
  const [gull, wolf] = [add("Gull", { spoiler: true }), add("Wolf")];
  const ties: Tie[] = [
    newTie(gull.id, "Gull", { what: "killer", line: "Gull sank the boat." }),
    newTie(crypto.randomUUID(), "Nobody Known", { what: "ghost" }),
    newTie(wolf.id, "Wolf", { what: "friend", line: "Wolf mends Marta's nets.", reader: "narrator" }),
    newTie(null, "Aunt Bea", { what: "aunt" }),
    newTie(null, "Lord Grey", { what: "blackmails Marta", reader: "nobody" }),
    newTie(null, WHOEVER_PLAYS, { what: "old friend" }),
  ];
  const marta = add("Marta", { ties });
  await say("Who is Marta related to?", read("marta"), { read: { ref: "Marta" } }, "An aunt.");
  const text = sent();
  expect(text).toContain("friend: Wolf mends Marta's nets. (only the narrator knows)");
  expect(text).toContain("Aunt Bea, aunt");
  expect(text).toContain("whoever the person plays, old friend");
  for (const word of ["Gull", "killer", "Nobody Known", "ghost", "Lord Grey", "blackmails"]) expect(text).not.toContain(word);

  // It hears the same whether a name leads to somebody hidden, to one for no AI, or nowhere.
  const answers: string[] = [];
  for (const who of ["Gull", "Lord Grey", "Somebody Else"]) {
    const before = ai.results.length;
    await say("Change the ties of Marta", { more_of_them: { ref: "Marta", ties: [{ who, what: "friend" }] } }, "Done.");
    answers.push(JSON.stringify(ai.results.slice(before)));
  }
  expect(new Set(answers.map((one) => one.replace(/Gull|Lord Grey|Somebody Else/g, "X"))).size).toBe(1);
  const draft = draftOf("Marta");
  expect(draft.fields.map(({ title, before, to, twin }) => [title, before, to, twin])).toEqual([["Gull", "", undefined, undefined], ["Lord Grey", "", undefined, true], ["Somebody Else", "", undefined, undefined]]);
  await talk.drafts.keepAll(draft);
  expect((await pieceOf(marta.id)).ties!.slice(0, 6)).toEqual(ties);
});

test("no word about love where one of the two is under 18, also after a change on the card", async () => {
  add("Marta");
  add("Pip", { age: 15 });
  await say("Make Pip and Marta married", { search: { words: "marta" }, "search#2": { words: "pip" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [{ who: "Pip", what: "husband", back: "wife" }] } }, "No.");
  expect(answerOf(talk).drafts).toEqual([]);
  await say("Then Pip is a neighbour of Marta", { more_of_them: { ref: "Marta", ties: [{ who: "Pip", what: "neighbour" }] } }, "Here.");
  const draft = draftOf("Marta");
  talk.drafts.change(draft, draft.fields[0]!.id, "lover");
  await talk.drafts.keepAll(draft);
  expect(draft.problem).toContain("under 18");
  expect(draft.fields[0]!.state).toBeUndefined();
});

test("an age that comes with the same answer counts for the word about love too", async () => {
  add("Marta");
  await say("Make Pip, who is close to Marta, and to Tomas", { search: { words: "marta" } }, { draft: whole("Pip", { age: 15, ties: [{ who: "Marta", what: "lover", back: "lover" }] }) }, "Here.");
  expect(draftOf("Pip").fields.filter(({ what }) => what === "tie")).toEqual([]);
  // Nor from the other side, if that one was written first.
  await say("Make Bea and her friend", { draft: whole("Bea", { ties: [{ who: "Tomas", what: "lover", back: "lover" }] }), "draft#2": whole("Tomas", { age: 16 }) }, "Here.");
  expect(draftOf("Tomas").fields.filter(({ what }) => what === "tie")).toEqual([]);
});

test("somebody who was there is changed only if the person speaks of such things", async () => {
  add("Marta");
  await say("Look for Marta", read("marta"), "There.");
  await say("Add two more people: a cook and a baker", { draft: whole("Osric", { ties: [{ who: "Marta", what: "boss", back: "cook", back_line: "Osric cooks for Marta." }] }), "draft#2": whole("Bea") }, "Here.");
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["Osric", "Bea"]);
  expect(partsOf(draftOf("Osric"))).toEqual([["Connection: Marta", "", "boss"]]);
});

test("a home brings its lore along, is taken out again, and comes back", async () => {
  const book = { ...emptyBook(), name: "Harbour" };
  const mill = { ...newPiece({ built_in: "place" }, []), name: "Old Mill" };
  store.put("lorebook", book);
  store.put("lore", mill, book.id);
  const marta = add("Marta");
  await say("Marta lives in the Old Mill", { search: { words: "mill" }, "search#2": { words: "marta" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [{ who: "Old Mill", what: "lives here" }] } }, "Here.");
  await talk.drafts.keepAll(draftOf("Marta"));
  expect(await pieceOf(marta.id)).toMatchObject({ links: [mill.id], ties: [{ to: mill.id, what: "lives here" }] });
  const { id } = (await pieceOf(marta.id)).ties![0]!;
  // Whoever is played is no place.
  await say("Marta lives somewhere", { more_of_them: { ref: "Marta", ties: [{ who: "{{user}}", what: "lives here" }] } }, "Done.");
  expect(JSON.stringify(ai.results.at(-1))).toContain("needs the name of the place");
  await say("Marta has no home any more", { more_of_them: { ref: "Marta", ties: [{ who: "Old Mill", remove: true }] } }, "Here.");
  const draft = draftOf("Marta");
  const off = draft.fields.findLast(({ what }) => what === "tie")!;
  expect(off.off).toBe(true);
  await talk.drafts.keep(draft, off.id);
  expect(await pieceOf(marta.id)).toMatchObject({ links: [], ties: [] });
  await talk.drafts.undo(draft, off.id);
  expect(await pieceOf(marta.id)).toMatchObject({ links: [mill.id], ties: [{ id, to: mill.id, what: "lives here" }] });
});

test("the tools know of ties only when the words are about it", async () => {
  add("Marta", { sections: [section("Profile", "Rows.")] });
  await say("Give Marta a red coat", read("marta"), "Done.");
  expect(offers()).toBe(false);
  await say("Who are her friends?", "Nobody.");
  expect(offers()).toBe(true);
});

test("what a text says", () => {
  for (const [text, tie] of [
    ["brother: Owes her: a boat", { what: "brother", line: "Owes her: a boat" }],
    ["brother", { what: "brother", line: "" }],
    [`She ${"x".repeat(70)}`, { what: "", line: `She ${"x".repeat(70)}` }],
  ] as const) {
    expect(tieIn(text)).toEqual(tie);
    expect(tieText(tie)).toBe(text);
  }
  expect([tieIn(""), tieIn("x".repeat(201)), tieIn(`a: ${"x".repeat(201)}`), tieIn(`${"x".repeat(61)}: a`)]).toEqual([undefined, undefined, undefined, undefined]);
  expect(tiesIn([{ who: "Bea" }, { what: "aunt" }, "x", { who: "Bea", what: "aunt: old", knows: "nobody" }])).toEqual([{ who: "Bea", what: "aunt old", line: "" }]);
  expect(tiesIn([{ who: "Old Mill", what: "home" }])).toEqual([{ who: "Old Mill", what: "lives here", line: "" }]);
  expect(["make Tobias her brother", "who is related to whom", "where does she live? She lives in the mill"].map(isAboutTies)).toEqual([true, true, true]);
  expect(["a red coat", "change the opening"].map(isAboutTies)).toEqual([false, false]);
  expect([isTooYoung({ what: "crush", line: "" }, [{ age: 17 }]), isTooYoung({ what: "friend", line: "Bea is in love with Pip." }, [{ age: 17 }]), isTooYoung({ what: "sister", line: "" }, [{ age: 9 }]), isTooYoung({ what: "wife", line: "" }, [{ age: null }, { age: 40 }])]).toEqual([true, true, false, false]);
  expect(isTooYoung({ what: "secretly in love with her", line: "" }, [{ age: 17 }])).toBe(true);
});

const robin = (age: number | null) => {
  const piece = { ...newPersona("Robin", ""), age };
  store.put("persona", piece);
  return piece;
};
const storyWith = (piece: Piece, cast: Piece, readers = [{ own: HOME }]) => {
  const one = openRoleplay(JSON.stringify({ id: crypto.randomUUID(), name: "Fog", personas: [{ id: piece.id, kind: "persona" }], playing: piece.id, narrator: { style: "voices_everyone" }, seed: 1, readers, cast: [{ piece: cast.id, place: "stage" }] }));
  store.put("chat", one);
  return one;
};
const inLove = { who: "{{user}}", what: "neighbour", line: "Marta is in love with {{user}}." };

test("nobody is in love with whoever is played, if that can be somebody under 18", async () => {
  robin(30);
  const young = robin(16);
  add("Marta");
  // The service may read that persona, so it hears why.
  await say("Marta is a neighbour of mine", read("marta"), { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [inLove] } }, "No.");
  expect(answerOf(talk).drafts).toEqual([]);
  expect(JSON.stringify(ai.results.at(-1))).toContain("under 18");
  await say("Then only a neighbour, no relation", { more_of_them: { ref: "Marta", ties: [{ who: "{{user}}", what: "neighbour" }] } }, "Here.");
  const draft = draftOf("Marta");
  const { id } = draft.fields[0]!;
  talk.drafts.change(draft, id, "neighbour: Marta is in love with {{user}}.");
  await talk.drafts.keep(draft, id);
  expect(draft.problem).toBe("Somebody you play is under 18, and this page counts in every story. Write it another way.");
  const older = { ...young, age: 19 };
  store.put("persona", older);
  await talk.drafts.keep(draft, id);
  expect(draft.problem).toBe("");
  expect(draft.fields[0]!.state).toBe("kept");
});

test("in a story only whom the person plays there counts", async () => {
  const [grown, young] = [robin(30), robin(16)];
  const marta = add("Marta");
  for (const [persona, isKept] of [[grown, true], [young, false]] as const) {
    const story = storyWith(persona, marta);
    talk.startOver();
    screen = { name: "write", story: story.id };
    opener.entry = marta.id;
    const tied = [{ who: "{{user}}", what: "neighbour" }];
    await say("Marta is a neighbour of mine", { read: { ref: "character-2" } }, { more_of_them: { ref: "character-2", ties: tied } }, "Here.");
    const draft = draftOf("Marta");
    expect(draft.only?.id).toBe(story.id);
    const { id } = draft.fields[0]!;
    talk.drafts.change(draft, id, "crush");
    await talk.drafts.keep(draft, id);
    expect([draft.problem.includes("under 18"), draft.fields[0]!.state]).toEqual(isKept ? [false, "kept"] : [true, undefined]);
  }
});

test("with a scene that was just drafted, whom the person picked to play counts", async () => {
  const [grown, young] = [robin(30), robin(16)];
  await say("Make a scene at a fair with two people", { draft: fair, "draft#2": whole("Mara Quill", { ties: [{ who: "{{user}}", what: "neighbour" }] }), "draft#3": whole("Tomas Reed") });
  const mara = draftOf("Mara Quill");
  const { id } = mara.fields.find(({ what }) => what === "tie")!;
  talk.drafts.change(mara, id, "lover");
  draftOf("The Fair").plays = young.id;
  await talk.drafts.keep(mara, id);
  expect(mara.problem).toContain("under 18");
  draftOf("The Fair").plays = grown.id;
  await talk.drafts.keep(mara, id);
  expect(mara.problem).toBe("");
});

test("a name that was kept with love does not lead to somebody under 18", async () => {
  await say("Make Mara, whose wife is Pip", { draft: whole("Mara", { ties: [{ who: "Pip", what: "wife" }] }) }, "Here.");
  const mara = draftOf("Mara");
  await talk.drafts.keepAll(mara);
  await say("Now make a child called Pip, a friend", { draft: whole("Pip", { age: 12 }) }, "Here.");
  await talk.drafts.settled();
  expect(draftOf("Pip")).toBeDefined();
  expect(await tiesIn_(mara.id)).toMatchObject([{ to: null, name: "Pip" }]);
  // Nor does the other side come onto the child's card.
  expect(partsOf(draftOf("Pip"))).toEqual([]);
});

test("of somebody young whom it may not hear about it hears nothing, and the press still refuses", async () => {
  const answers: string[] = [];
  for (const why of ["nobody", "hidden", "not for this service"]) {
    talk.startOver();
    const marta = add("Marta");
    const young = why === "nobody" ? undefined : robin(16);
    if (young && why === "hidden") store.put("persona", { ...young, spoiler: true } as Piece);
    if (young && why !== "hidden") storyWith(young, add("Osric"), []);
    await say("Marta is a neighbour of mine", read("marta"), { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties: [inLove] } }, "Here.");
    answers.push(JSON.stringify(ai.results).replace(/(character|draft)-\d+/g, "$1"));
    expect(sent()).not.toContain("Robin");
    const draft = draftOf("Marta");
    expect(partsOf(draft)).toHaveLength(1);
    await talk.drafts.keepAll(draft);
    expect(draft.problem.includes("under 18")).toBe(why !== "nobody");
    for (const id of [marta.id, ...(young ? [young.id] : [])]) await store.remove(id);
  }
  expect(answers[0]).toContain("draft");
  expect(new Set(answers).size).toBe(1);
});

test("who may know a connection counts for the other side too when it is changed", async () => {
  const [jory, tobias] = [add("Jory"), add("Tobias")];
  const was = [newTie(jory.id, "Jory", { what: "brother", line: "Jory hides the will.", reader: "character" }), newTie(tobias.id, "Tobias", { what: "brother", line: "Tobias took the boat.", reader: "narrator" })];
  const marta = add("Marta", { ties: was });
  const ties = [
    { who: "Jory", what: "brother", line: "Jory burned the will, and Marta saw it.", knows: "everyone" },
    { who: "Tobias", what: "brother", line: "Tobias sank the boat.", back: "sister" },
  ];
  await say("Change how Marta is connected to her brothers Jory and Tobias", { search: { words: "marta" }, "search#2": { words: "jory" }, "search#3": { words: "tobias" } }, { read: { ref: "Marta" } }, { more_of_them: { ref: "Marta", ties } }, "Here.");
  await talk.drafts.keepAll(draftOf("Marta"));
  expect((await tiesIn_(marta.id)).map(({ reader }) => reader)).toEqual(["character", "narrator"]);
  expect(draftOf("Jory")).toBeUndefined();
  await talk.drafts.keepAll(draftOf("Tobias"));
  expect(await tiesIn_(tobias.id)).toMatchObject([{ line: "Tobias sank the boat.", reader: "narrator" }]);
});

test("over the limit of tokens nobody is asked to go on for events and ties alone, and the cards stay", async () => {
  // Long enough that the second time it is asked for them goes over the limit.
  const wish = `Make a scene at a fair with two people who know each other. ${"Snow falls on the stalls. ".repeat(1700)}`;
  const plain = { ...fair, sections: fair.sections.slice(0, 1) };
  ai.moves = [{ search: { words: "fair" } }, { draft: plain, "draft#2": whole("Mara Quill"), "draft#3": whole("Tomas Reed") }, "Done.", "Done.", "Done."];
  await talk.send(wish);
  expect(talk).toMatchObject({ taken: null, problem: "", busy: false });
  expect(ai.asked).toHaveLength(3);
  expect(sent()).toContain("Nobody says yet who the others are to them");
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(["The Fair", "Mara Quill", "Tomas Reed"]);
});

test("who knows a connection to a mere name stays when it leads to somebody of that name", async () => {
  add("Jory");
  add("Marta", { ties: [newTie(null, "Jory", { what: "father", line: "Jory is her real father.", reader: "character" })] });
  const anew = { more_of_them: { ref: "Marta", ties: [{ who: "Jory", what: "father", line: "Jory is Marta's true father." }] } };
  await say("Word Marta's relation to her father Jory better", { search: { words: "marta" }, "search#2": { words: "jory" } }, { read: { ref: "Marta" } }, anew, "Here.");
  expect(draftOf("Marta").fields.map(({ reader }) => reader)).toEqual(["character"]);
  expect(draftOf("Jory")).toBeUndefined();
});

test("only words that leave it to the narrator alone count", () => {
  for (const one of ["He is her father, which only the narrator knows.", "only the narrator may know that", "Known only to the narrator: the key is false.", "Nobody but the narrator knows who rang.", "Her real name (narrator only)", "this is just for the narrator"])
    expect(isForNarrator(one), one).toBe(true);
  for (const one of ["The narrator knows the way to the harbour.", "Only Marta knows where the key is.", "She has told nobody that he is her father.", "Not only the narrator knows it.", "He is only the narrator of the play.", "The narrator only smiles.", "Nobody knows who rang."])
    expect(isForNarrator(one), one).toBe(false);
});

const results = () => JSON.stringify(ai.asked);
const SECRET = "Snow falls. Tomas is Mara's father, which only the narrator knows.";
const telling = { ...fair, sections: [{ title: "Situation", text: SECRET }, ...EVENTS] };
const situation = () => draftOf("The Fair")?.fields.find(({ title }) => title === "Situation")?.text;

test("what only the narrator may know stays out of what others read, and is asked for anew once", async () => {
  ai.moves = [{ draft: telling, "draft#2": whole("Mara Quill"), "draft#3": whole("Tomas Reed") }, { draft: { ref: "draft-1", sections: [{ title: "Situation", text: "Snow falls on the stalls." }, { title: "Truth", text: SECRET, reader: "narrator" }] } }, "Here."];
  await talk.send("Make a scene at a fair with two people. Only the narrator may know that he is her father");
  expect(results()).toContain("would tell others what only the narrator may know");
  expect(situation()).toBe("Snow falls on the stalls.");
  expect(draftOf("The Fair").fields.find(({ title }) => title === "Truth")).toMatchObject({ text: SECRET, reader: "narrator" });
  expect(sent()).toContain("this one tie gets knows narrator, and no other");
  expect(talk.problem).toBe("");
});

test("if it still says it the part stays out, and the person reads why", async () => {
  ai.moves = [{ draft: telling, "draft#2": whole("Mara Quill"), "draft#3": whole("Tomas Reed") }, { draft: { ref: "draft-1", sections: [{ title: "Situation", text: SECRET }] } }, "Here."];
  await talk.send("Make a scene at a fair with two people");
  expect(situation()).toBeUndefined();
  expect(results()).toContain("so it stays out. Do not draft it again.");
  expect(talk.problem).toBe("Keeper left out “Situation” of The Fair, because others in the story would have read there what only the narrator may know. Ask for it again, or write it yourself.");
  // Nobody said so this time.
  expect(sent()).not.toContain("this one tie gets knows narrator");
});

test("a part that a character cannot do without is not asked for again either", async () => {
  const mara = whole("Mara Quill");
  ai.moves = [{ draft: { ...mara, sections: mara.sections.map((one) => (one.title === "Profile" ? { ...one, text: SECRET } : one)) } }, "Here."];
  await talk.send("Make a woman who sells fish");
  expect(ai.asked).toHaveLength(2);
  expect(results()).not.toContain("cannot be played like this yet");
  expect(talk.problem).toContain("left out “Profile” of Mara Quill");
});

test("a secret that one of them keeps, and a narrator who knows something, change nothing", async () => {
  const text = "The narrator knows every stall. Mara keeps from everybody that she sank the boat.";
  ai.moves = [{ draft: { ...fair, sections: [{ title: "Situation", text }, ...EVENTS] }, "draft#2": whole("Mara Quill"), "draft#3": whole("Tomas Reed") }, "Here."];
  await talk.send("Make a scene at a fair with two people");
  expect(situation()).toBe(text);
  expect(talk.problem).toBe("");
});

test("a connection that says so is drafted on neither side unless the narrator alone knows it", async () => {
  const tie = { who: "Tomas Reed", what: "father", line: "Only the narrator knows that Tomas is her father.", back: "daughter" };
  ai.moves = [{ draft: whole("Mara Quill", { ties: [tie] }), "draft#2": whole("Tomas Reed") }, "Here.", "Here."];
  await talk.send("Make a woman and a man who know each other");
  expect([draftOf("Mara Quill"), draftOf("Tomas Reed")].flatMap(({ fields }) => fields.filter(({ what }) => what === "tie"))).toEqual([]);
  expect(talk.problem).toContain("“Connection: Tomas Reed” of Mara Quill");
  ai.moves = [{ more_of_them: { ref: "Mara Quill", ties: [{ ...tie, knows: "narrator" }] } }, "Here."];
  await talk.send("Connect her to her father. Only the narrator may know that");
  expect([draftOf("Mara Quill"), draftOf("Tomas Reed")].flatMap(({ fields }) => fields.flatMap(({ what, reader }) => (what === "tie" ? [reader] : [])))).toEqual(["narrator", "narrator"]);
  expect(talk.problem).toBe("");
});

test("words that say what somebody does not know are told from a plain riddle, and from somebody else's page", () => {
  const ofIdra = (text: string) => tellsTheUnaware(text, ["Idra the elder sister"]);
  for (const one of [
    "She does not know that Aldric the groom, now working in the stables, is her real father.",
    "She half remembers a man singing in a stable and does not know that Aldric is her father.",
    "Idra doesn't yet know that the letter is false.",
    "She keeps a key. She has no idea that it opens the mill.",
    "She does not know her brother is alive.",
  ])
    expect(ofIdra(one), one).toBe(true);
  for (const one of [
    "She does not know who killed the miller.",
    "She does not know his name.",
    "She doesn't know her way around, and is often lost.",
    "She knows that Aldric is her father.",
    "Aldric is a groom. He does not know that she saw him.",
    "She hides it from Mirren, who does not know that the letter is false.",
    "The two are her daughters, and neither knows it.",
  ])
    expect(ofIdra(one), one).toBe(false);
});

test("a new secret that somebody does not know themselves goes to the narrator alone", async () => {
  const text = "She does not know that Tomas is her father.";
  const withSecret = (part: object) => ({ ...whole("Mara Quill"), sections: [...whole("Mara Quill").sections.filter(({ title }) => title !== "Secrets"), { title: "Secrets", text, reader: "character", ...part }] });
  ai.moves = [{ draft: withSecret({}) }, "Here."];
  await talk.send("Make a woman who sells fish");
  const secret = () => draftOf("Mara Quill").fields.find(({ title }) => title === "Secrets");
  expect(secret()).toMatchObject({ text, reader: "narrator" });
  // It takes no other request.
  expect(ai.asked).toHaveLength(1);
  expect(talk.problem).toBe("");

  talk.startOver();
  ai.moves = [{ draft: withSecret({ text: "She sank the boat." }) }, "Here."];
  await talk.send("Make a woman who sells fish");
  expect(secret()).toMatchObject({ reader: "character" });
});

test("in any other part only that sentence stays out", async () => {
  const mara = whole("Mara Quill");
  const profile = (text: string) => ({ ...mara, sections: mara.sections.map((one) => (one.title === "Profile" ? { ...one, text } : one)) });
  ai.moves = [{ draft: profile("Mara sells fish. She does not know that Tomas is her father. She sings when she\nworks.") }, "Here."];
  await talk.send("Make a woman who sells fish");
  expect(draftOf("Mara Quill").fields.find(({ title }) => title === "Profile")).toMatchObject({ text: "Mara sells fish. She sings when she\nworks." });
  expect(JSON.stringify(ai.asked.at(-1))).toContain("do not know themselves");
  expect(talk.problem).toBe("");

  // And what goes on about it.
  const names = ["Mara Quill"];
  for (const who of ["She", "Mara"])
    for (const on of ["He has never told her.", "Tomas pays her rent in secret.", "Nobody has told her. That is why he left."])
      expect(withoutTheUnaware(`Mara sells fish. ${who} does not know that Tomas is her father. ${on} She sings. He buys fish.`, names)).toBe("Mara sells fish. She sings. He buys fish.");
  expect(withoutTheUnaware("Mara sells fish. He is unaware that Ada is his sister. His hat is red.", names)).toContain("His hat is red.");

  // With nothing else in it, the part stays out as a whole.
  talk.startOver();
  ai.moves = [{ draft: profile("She does not know that Tomas is her father.") }, "Here."];
  await talk.send("Make a woman who sells fish");
  expect(draftOf("Mara Quill").fields.find(({ title }) => title === "Profile")).toBeUndefined();
  expect(talk.problem).toContain("left out “Profile” of Mara Quill");
});
