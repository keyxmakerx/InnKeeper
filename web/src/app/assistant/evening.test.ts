// @vitest-environment node
// What went wrong in an evening of wishes with large models.
import { afterEach, beforeEach, expect, test } from "vitest";
import { openScene } from "../../engine";
import type { Piece } from "../../protocol/Piece";
import { besideCast } from "../chat/begin";
import { loadVault } from "../data/testing";
import { PretendAi } from "./pretendAi";
import { Talk } from "./talk.svelte";
import { answerOf, modelsOf, person, section, Store } from "./testing";
import { tidy } from "./tidy";
import { asksToMake, saysDraft } from "./words";

loadVault();
const HOME = "3f0c2f0e-8f5b-4c0e-9a51-0d6c3f0b7a11";
let ai: PretendAi;
let store: Store;
let talk: Talk;
beforeEach(async () => {
  ai = await PretendAi.start();
  store = new Store();
  talk = new Talk({ data: store.data, models: modelsOf([ai.choice(HOME)]), has: () => true, screen: () => ({ name: "start" }), onsignedout: () => {} });
});
afterEach(() => {
  talk.close();
  ai.stop();
});

const say = async (words: string, ...moves: unknown[]) => {
  ai.moves = moves as never;
  await talk.send(words);
};
const told = () => JSON.stringify(ai.asked.at(-1)!.messages);
const open = () => answerOf(talk).drafts.flatMap(({ fields }) => fields.filter(({ state }) => !state).map(({ title, what }) => title || what));
const somebody = (name: string, part: Partial<Piece> = {}) => {
  const one = person(name, { summary: "Mends nets.", sections: [section("Profile", "Mends nets on the quay, and sings."), section("Appearance", "Wears a red coat.")], ...part });
  store.put("character", one);
  return one;
};
const scene = (name: string, cast: Piece[]) =>
  {
  const one = { ...openScene({ id: crypto.randomUUID(), name, narrator: besideCast() }), cast: cast.map(({ id }) => ({ piece: id, importance: null, group: null })) };
  store.put("scene", one);
};
const again = { title: "Profile", text: "Mends nets, and that is all." };

test("a part is not written anew by an AI that does not have it before it", async () => {
  const vera = somebody("Vera");
  await say("Look for Vera", { search: { words: "vera" } }, "Found.");
  await say("Change her Profile", { draft: { ref: "character-1", sections: [again] } }, "Here.", "She stays as she was.");
  // Nothing of it shows, and it is told the text as it stands, once more if it leaves it at that.
  expect(answerOf(talk).drafts).toHaveLength(0);
  expect(told()).toMatch(/Nothing is drafted, and the person sees nothing. You did not see “Profile” as it stands now/);
  expect(told()).toContain("Mends nets on the quay, and sings.");
  expect(told()).toContain("Still as it was: “Profile” of character-1");
  // With the text before it, it may, and the person sees the old text beside the new one.
  const kept = { title: "Profile", text: "Mends nets on the quay, and hums." };
  await say("Change her Profile", { draft: { ref: "character-1", sections: [again] } }, "Here.", { draft: { ref: "character-1", sections: [kept] } }, "Here.");
  const [draft] = answerOf(talk).drafts;
  expect(draft!.fields.map(({ title, before, text }) => ({ title, before, text }))).toEqual([{ title: "Profile", before: "Mends nets on the quay, and sings.", text: kept.text }]);
  await talk.drafts.keep(draft!, draft!.fields[0]!.id);
  const now = ((await store.data.get(vera.id)) as { content: Piece } | undefined)!.content;
  expect(now.sections.map(({ text }) => text)).toEqual([kept.text, "Wears a red coat."]);
});

test("nobody reads that something is drafted when nothing is", async () => {
  somebody("Vera");
  await say("Look for Vera", { search: { words: "vera" } }, "Found.");
  await say("Change her Profile", { draft: { ref: "character-1", sections: [again] } }, "I drafted her Profile again.", "I drafted it again, whole.", { draft: { ref: "character-1", sections: [{ title: "Profile", text: "Mends nets on the quay, and hums." }] } }, "Here.");
  expect(told()).toContain("Nothing shows: words alone make no card");
  expect(open()).toEqual(["Profile"]);
  await say("Change her Profile once more", { draft: { ref: "character-1", sections: [again] } }, { draft: { ref: "character-1", sections: [{ title: "Profile", text: "Mends nets." }] } }, "Here.");
  expect(told()).not.toContain("words alone");
});

test("what came with a part that it did not see is drafted, and that part stays", async () => {
  const vera = somebody("Vera");
  await say("Look for Vera", { search: { words: "vera" } }, "Found.");
  await say("Say that she mends nets all day", { draft: { ref: "character-1", line: "Mends nets all day.", sections: [again] } }, "Here.", "Only the line is new.");
  expect(open()).toEqual(["line"]);
  const [draft] = answerOf(talk).drafts;
  await talk.drafts.keep(draft!, draft!.fields[0]!.id);
  const now = ((await store.data.get(vera.id)) as { content: Piece } | undefined)!.content;
  expect(now.summary).toBe("Mends nets all day.");
  expect(now.sections).toEqual(vera.sections);
});

test("where the text may not be read, its part stays and nothing goes round in circles", async () => {
  somebody("Vera");
  await say("Look for Vera", { search: { words: "vera" } }, "Found.");
  await say("Don't read Vera, but change her Profile", { draft: { ref: "character-1", line: "Mends nets all day.", sections: [again] } }, "Here.");
  expect(open()).toEqual(["line"]);
  expect(told()).toContain("You may not read it, so you cannot change it");
  expect(told()).not.toContain("on the quay");
});

test("what it has just read or written it has before it, and a section for no AI is not spoken of", async () => {
  const vera = somebody("Vera");
  const withDiary = { ...vera, sections: [...vera.sections, section("Diary", "Nobody reads this.", "nobody")] };
  store.put("character", withDiary);
  const wish = (text: string) => ({ draft: { ref: "character-1", sections: [{ title: "Profile", text }, { title: "Diary", text: "New." }] } });
  await say("Change Vera", { search: { words: "vera" } }, { read: { ref: "character-1" } }, wish("Mends nets, badly."), wish("Mends nets, and sings badly."), "Here.");
  expect(open()).toEqual(["Profile", "Diary"]);
  expect(told()).not.toMatch(/You did not see/);
});

test("new clothes bring no word about the rest of the page", async () => {
  somebody("Vera", { sections: [section("Appearance", "Always in the red coat.")] });
  await say("Look at Vera", { search: { words: "vera" } }, { read: { ref: "character-1" } }, "Read.");
  await say("Give her outfits", { more_of_them: { ref: "character-1", starts: [{ line: "Wears", now: "red coat" }] } }, "Here.");
  const [draft] = answerOf(talk).drafts;
  for (const { id } of [...draft!.fields]) await talk.drafts.keep(draft!, id);
  await say("She begins in a blue jacket", { more_of_them: { ref: "character-1", starts: [{ line: "Wears", now: "blue jacket" }] } }, "Here.");
  expect(open()).toContain("Wears");
  expect(told()).not.toContain("You took words out");
});

test("a word about a card for deleting that is not there is answered with the tool", async () => {
  somebody("Vera");
  await say("Delete everything I built", "The card is on the screen.", { clear_out: { group: { kind: "everything" } } }, "Look through it.");
  expect(JSON.stringify(ai.asked.at(-1)!.messages)).toContain("No card for deleting shows");
  expect(answerOf(talk).clearings).toHaveLength(1);
  expect(talk.said.map(({ text }) => text).join()).not.toContain("on the screen");
  // Only once, and not if it asks back.
  const before = ai.asked.length;
  await say("Delete my old scene", "I can't find it.", "There is no scene like that.");
  expect(ai.asked).toHaveLength(before + 2);
  await say("Delete my old scene", "Let me ask: which one?");
  expect(ai.asked).toHaveLength(before + 3);
});

test.each([["No, keep them", 0], ["Never mind", 0], ["Yes, all of them", 1]])("after “%s” on a button, it is told of a missing card only if they still want one", async (answer, cards) => {
  somebody("Vera");
  await say("Delete my characters", { offer: { answers: [answer, "Something else"] } }, "All of them?");
  ai.moves = ["I'll do that.", { clear_out: { group: { kind: "character" } } }, "Look."] as never;
  await talk.press(answer);
  expect(answerOf(talk).clearings).toHaveLength(cards);
});

test("a scene and everyone in it are not looked for by words", async () => {
  const [vera, ivo] = [somebody("Vera Marsh"), somebody("Ivo")];
  scene("The Bathhouse", [vera, ivo]);
  await say("Delete my old scene, the bathhouse one, and everyone in it", { search: { kind: "scene", words: "bathhouse" } }, { clear_out: { group: { kind: "any", words: "marsh" } } }, { clear_out: { refs: ["scene-1"] } }, "Look.");
  expect(told()).toContain("words find only names");
  const [card] = answerOf(talk).clearings;
  expect(card!.rows.map(({ name }) => name)).toEqual(["The Bathhouse"]);
  expect((await card!.toLookThrough())!.length).toBeGreaterThan(0);
  // It may insist, and then the person sees on the card what it found.
  await say("Delete the scene with the Marshes", { clear_out: { group: { kind: "any", words: "marsh" } } }, { clear_out: { group: { kind: "any", words: "marsh" } } }, "Look.");
  expect(answerOf(talk).clearings[0]!.rows.map(({ name }) => name)).toEqual(["Vera Marsh"]);
});

test("a wish that is put as a question is a wish", async () => {
  expect(asksToMake("can you add voice stuff per character?")).toBe(true);
  for (const no of ["wait what did you just change?", "Can you tell me what you changed?", "What can I add?"]) expect(asksToMake(no), no).toBe(false);
  somebody("Vera");
  await say("Look at Vera", { search: { words: "vera" } }, { read: { ref: "character-1" } }, "Read.");
  await say("can you add how she sounds?", "I've added it, and the draft is on your screen.", { draft: { ref: "character-1", sections: [{ title: "Way of talking", text: "Low and slow." }] } }, "Here.");
  expect(open()).toEqual(["Way of talking"]);
});

test("several people under one made-up ref are not written over each other", async () => {
  const one = (name: string) => ({ kind: "character", ref: "draft-1", name, line: `${name} mends nets.`, sections: [{ title: "Profile", text: `${name} lives on the quay.` }] });
  const all = ["Vera", "Ivo", "Odile"];
  await say("Make me three people from the quay", { draft: one("Vera"), "draft#2": one("Ivo"), "draft#3": one("Odile") }, "Here.");
  expect(answerOf(talk).drafts.map(({ title }) => title)).toEqual(all);
  // Once it was told the ref, another name is a new name.
  await say("Call the first one Mara", { draft: { kind: "character", ref: "draft-1", name: "Mara" } }, "Here.");
  expect(talk.drafts.all.map(({ title }) => title)).toEqual(["Mara", "Ivo", "Odile"]);
});

test("somebody kept does not turn into somebody new", async () => {
  const one = (name: string) => ({ draft: { kind: "character", name, line: `${name} works on the night train.`, sections: [{ title: "Profile", text: `${name} walks the train.` }] } });
  await say("Make me a doctor on the night train", one("Amsel"), "Here.");
  const [amsel] = answerOf(talk).drafts;
  for (const { id } of [...amsel!.fields]) await talk.drafts.keep(amsel!, id);
  await say("Add a funny conductor", one("Bramble"), one("Bramble"), "Here.");
  expect(told()).toContain("that one stays who they are");
  expect(talk.drafts.all.map(({ title }) => title)).toEqual(["Amsel", "Bramble"]);
});

test("the title of a part is no name", async () => {
  somebody("Vera");
  const secret = { name: "Secrets", sections: [{ title: "Secrets", text: "Owes eleven coins." }] };
  await say("Give Vera a secret", { search: { words: "vera" } }, { draft: { ref: "character-1", ...secret } }, "Here.");
  expect(open()).toEqual(["Secrets"]);
});

test("a heading that was read along is no part of the text, and the line is no section", async () => {
  somebody("Vera");
  const sections = [{ title: "In one line", text: "### In one line\nMends nets all day." }, { title: "### Habits", text: "### Habits\nRises early." }];
  await say("Give Vera a habit", { search: { words: "vera" } }, { read: { ref: "character-1" } }, { draft: { ref: "character-1", sections } }, "Here.");
  expect(answerOf(talk).drafts[0]!.fields.map(({ what, text }) => [what, text])).toEqual([["line", "Mends nets all day."], ["section", "Rises early."]]);
});

test("the ways in which an AI says that there is a draft", () => {
  for (const yes of ["Hobart is drafted with every part.", "Drafts are on the screen.", "They're up, on your screen.", "I've added it."]) expect(saysDraft(yes), yes).toBe(true);
  for (const no of ["Nobody of that name is there.", "Nothing is drafted.", "He hums three notes."]) expect(saysDraft(no), no).toBe(false);
});

test("who speaks in the example lines goes by their own name", () => {
  const wanted = tidy({ name: "Ilse", examples: 'Somebody: "Is it open?"\nTheir name: "Until six."', sections: [] });
  expect(wanted.examples).toBe('Somebody: "Is it open?"\nIlse: "Until six."');
});
