import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { type Answer, playInn } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

const YOURS = "\n[Next: Sam]";
type Inn = Awaited<ReturnType<typeof playInn>>;
const quiet = ({ playing }: Inn) => vi.waitFor(() => expect(playing.stretch).toBeUndefined(), 5000);
const texts = ({ story }: Inn) => story.branch.map(({ text }) => text);

async function ask(answers: Answer[], reader: Parameters<Inn["playing"]["sendBeside"]>[0] = { only: "narrator" }) {
  const inn = await playInn(answers);
  inn.playing.beside = "Could it get livelier?";
  await inn.playing.sendBeside(reader);
  await quiet(inn);
  return inn;
}

test("whoever the AI names goes on after a talk about the story", async () => {
  const inn = await ask(["Marta could speak up.\n[Next: Marta Quill]", `“Right!”${YOURS}`]);
  const { playing, story, who } = inn;
  // The name is never shown.
  expect(story.branch.at(-1)).toMatchObject({ from: "outside", text: "Marta could speak up." });
  expect(playing.afterTalk({ only: "narrator" })).toEqual(who.Marta);
  await playing.goOnWithStory({ only: "narrator" });
  await quiet(inn);
  expect(story.branch.at(-1)).toMatchObject({ from: who.Marta, out_of_character: null });
  expect(playing.talkedOver).toEqual([]);
});

test("a character who alone heard it goes before the name, and the person's pick before both", async () => {
  const inn = await ask(["Osric then.\n[Next: Osric Vane]", `“Hm.”${YOURS}`]);
  const { playing, story, who } = inn;
  const reader = { only: who.Pim };
  expect(playing.afterTalk(reader)).toEqual(who.Pim);
  await playing.goOnWithStory(reader, who.Marta);
  await quiet(inn);
  expect(story.branch.at(-1)!.from).toEqual(who.Marta);
});

test("it counts as busy from sending to what the talk came to, also before the first word", async () => {
  const inn = await playInn([`Shall it storm?\n[Agreed: The storm breaks tonight.]`]);
  const { playing } = inn;
  playing.beside = "Could it get livelier?";
  const sent = playing.sendBeside({ only: "narrator" });
  expect(playing.isBusyBeside).toBe(true);
  await sent;
  expect([playing.isSending, playing.isBusyBeside]).toEqual([false, true]);
  await vi.waitFor(() => expect(playing.isBusyBeside).toBe(false), 5000);
  expect(playing.agreement?.lines).toEqual(["The storm breaks tonight."]);
  await quiet(inn);
});

test("the person can also leave it to whoever fits", async () => {
  const inn = await ask(["Gladly."]);
  const { playing } = inn;
  expect(playing.afterTalk({ only: "narrator" })).toBe("narrator");
  const going = playing.goOnWithStory({ only: "narrator" }, null);
  expect(playing.here.chosen).toBeUndefined();
  await going;
  await playing.stop();
});

test("without a name it is the narrator who read it, and nobody certain where everybody did", async () => {
  const { playing } = await ask(["Gladly."]);
  expect(playing.afterTalk({ only: "narrator" })).toBe("narrator");
  expect(playing.afterTalk("everyone")).toBeUndefined();
  expect(playing.afterTalk({ only: "outside" })).toBeUndefined();
});

test("a reply that is arriving in the story is finished before what is said beside it", async () => {
  const inn = await playInn([{ begins: "“Soup” " }, "Of course."]);
  const { playing } = inn;
  playing.draft = "Marta, is there soup?";
  await playing.send(undefined);
  await vi.waitFor(() => expect(playing.writing?.text).toContain("Soup"));
  playing.beside = "Slower, please.";
  const sent = playing.sendBeside({ only: "narrator" });
  await vi.waitFor(() => expect(playing.first).toBeDefined());
  expect(texts(inn)).not.toContain("Slower, please.");
  // Nobody needs to wait for it.
  await playing.stop();
  await sent;
  await quiet(inn);
  expect(texts(inn).slice(-3)).toEqual(["“Soup”", "Slower, please.", "Of course."]);
  expect([playing.beside, playing.first]).toEqual(["", undefined]);
});

test("what is written last goes to whom the window says, whoever of one's own began the talk", async () => {
  const inn = await ask(["Gladly."], { only: "outside" });
  const { playing, story, data } = inn;
  const lena = newPersona("Lena", "Quick.");
  await data.save({ id: lena.id, collection: "persona", parent: null, content: lena });
  await playing.play(lena.id);
  expect(playing.readsNext).toEqual({ only: "outside" });
  // Without a line of one's own it is what was picked before.
  playing.picked = "everyone";
  for (const { id } of playing.talkedOver) await story.alter(id, (now) => ({ ...now, hidden: true }));
  expect(playing.readsNext).toBe("everyone");
});

const STORM = "[Agreed: The storm breaks tonight.]\n[Agreed: Pim stays outside.]";

test("what a talk came to goes along in place of the talk, as the person has changed it", async () => {
  const inn = await ask([`Shall it storm?\n${STORM}\n[Next: Marta Quill]`, `“Hear that?”${YOURS}`]);
  const { playing, story, who } = inn;
  expect(story.branch.at(-1)!.text).toBe("Shall it storm?");
  expect(playing.agreement).toMatchObject({ lines: ["The storm breaks tonight.", "Pim stays outside."], reader: { only: "narrator" }, standing: false });
  playing.agreeOn({ lines: ["A storm breaks before midnight."], reader: "everyone", standing: true });
  playing.beside = "Yeap!";
  await playing.goOnWithStory(playing.readsNext);
  await quiet(inn);
  const said = story.branch.findLast(({ out_of_character }) => out_of_character)!;
  expect(said).toMatchObject({ text: "A storm breaks before midnight.\nYeap!", hidden: false, out_of_character: { reader: "everyone", standing: true } });
  expect([playing.beside, playing.agreement]).toEqual(["", undefined]);
  expect(story.branch.at(-1)).toMatchObject({ from: who.Marta, out_of_character: null });
  // No AI is sent the talk any more, and it can be read again on wish.
  const sent = JSON.stringify(inn.asked.at(-1));
  expect(sent).toContain("before midnight");
  for (const words of ["Could it get livelier?", "Shall it storm?", "Pim stays outside."]) expect(sent).not.toContain(words);
  const talk = playing.putAway.get(said.id)!;
  expect(talk.map((id) => story.find(id)!.text)).toEqual(["Could it get livelier?", "Shall it storm?"]);
  await playing.reopen(said);
  expect(talk.map((id) => story.find(id)!.hidden)).toEqual([false, false]);
  expect(story.find(said.id)!.text).toBe("");
  expect(playing.putAway.size).toBe(0);
});

test("without anything agreed the talk is read as it is, and so is one whose lines were taken out", async () => {
  const inn = await ask([`Shall it storm?\n${STORM}`, `“Hear that?”${YOURS}`]);
  const { playing, story } = inn;
  playing.agreeOn({ lines: [] });
  expect(playing.agreement).toBeUndefined();
  await playing.goOnWithStory(playing.readsNext);
  await quiet(inn);
  expect(story.branch.some(({ hidden }) => hidden)).toBe(false);
  expect(playing.putAway.size).toBe(0);
});

test("another answer replaces what was agreed, and what was hidden by hand is no such talk", async () => {
  const inn = await ask([`Shall it storm?\n${STORM}`, "Then what?"]);
  const { playing, story } = inn;
  playing.beside = "Rather not.";
  await playing.sendBeside({ only: "narrator" });
  await quiet(inn);
  expect(playing.agreement).toBeUndefined();
  const [first] = playing.talkedOver;
  await story.hide(first!.id, true);
  expect(playing.putAway.size).toBe(0);
});

test("with others at the table nothing is made short", async () => {
  const inn = await playInn([`Shall it storm?\n${STORM}`]);
  inn.options.isShared = () => true;
  inn.playing.beside = "Could it get livelier?";
  await inn.playing.sendBeside({ only: "narrator" });
  await quiet(inn);
  expect(JSON.stringify(inn.asked.at(-1))).not.toContain("[Agreed:");
  expect(inn.playing.agreement).toBeUndefined();
});

test("a story with others has no agreed lines, whenever they come to it", async () => {
  const inn = await ask([`Shall it storm?\n${STORM}`]);
  const { playing, story, options } = inn;
  const before = texts(inn);
  expect(playing.agreement).toBeDefined();
  const going = playing.goOnWithStory(playing.readsNext);
  options.isShared = () => true;
  await going;
  expect(texts(inn)).toEqual(before);
  expect(story.branch.some(({ hidden }) => hidden)).toBe(false);
  expect(playing.agreement).toBeUndefined();
  expect(playing.stretch).toBeUndefined();
});

test("whoever goes on is told what is agreed about them alone, until the person picks who hears it", async () => {
  const inn = await ask(["Gladly.\n[Agreed: Pim is shyer now and comes over to Sam.]\n[Next: Pim Hallow]", `“Oh. Hello.”${YOURS}`], undefined);
  const { playing, story, who } = inn;
  const reader = () => playing.agreement!.reader;
  expect(reader()).toEqual({ only: who.Pim });
  // Whoever else goes on is not told.
  playing.tellWhoGoesOn(who.Marta);
  expect(reader()).toEqual({ only: "narrator" });
  playing.tellWhoGoesOn(who.Pim);
  expect(reader()).toEqual({ only: who.Pim });
  await playing.goOnWithStory(playing.readsNext);
  await quiet(inn);
  expect(story.branch.at(-1)!.from).toEqual(who.Pim);
  expect(JSON.stringify(inn.asked.at(-1))).toContain("Pim is shyer now");
});

test("a line that names somebody else, nobody, or what a person does not know is the narrator's", async () => {
  const lines = [
    "Marta tells Pim off.",
    "The storm breaks tonight.",
    "Pim doesn't know that the parcel is empty.",
    "Pim is shyer.]\n[Agreed: The storm breaks tonight.",
  ];
  for (const line of lines) {
    const { playing, who } = await ask([`Gladly.\n[Agreed: ${line}]\n[Next: Pim Hallow]`]);
    expect(playing.afterTalk({ only: "narrator" })).toEqual(who.Pim);
    expect(playing.agreement!.reader).toEqual({ only: "narrator" });
  }
});

test("who hears what is agreed stays as the person has picked it", async () => {
  const { playing, who } = await ask(["Gladly.\n[Agreed: Pim is shyer now.]\n[Next: Pim Hallow]"]);
  playing.agreeOn({ reader: { only: "narrator" } });
  playing.tellWhoGoesOn(who.Pim);
  expect(playing.agreement!.reader).toEqual({ only: "narrator" });
  const all = await ask(["Gladly.\n[Agreed: Pim is shyer now.]\n[Next: Pim Hallow]"], "everyone");
  expect(all.playing.agreement!.reader).toBe("everyone");
});

test("a changed line and the last words never bring in somebody who was not going to hear it", async () => {
  const pim = "Pim is shyer now.";
  const { playing, who } = await ask([`Gladly.\n[Agreed: ${pim}]\n[Agreed: The storm breaks tonight.]\n[Next: Pim Hallow]`]);
  const reader = () => playing.agreement!.reader;
  expect(reader()).toEqual({ only: "narrator" });
  // It is saved by the very press that goes on, so nobody would see another face.
  playing.agreeOn({ lines: [pim] });
  expect(reader()).toEqual({ only: "narrator" });
  playing.tellWhoGoesOn(who.Pim);
  expect(reader()).toEqual({ only: who.Pim });
  playing.beside = "Yeap!";
  expect(reader()).toEqual({ only: who.Pim });
  for (const words of ["Just don't tell him that the parcel is empty.", "Marta is up to something."]) {
    playing.beside = words;
    expect(reader()).toEqual({ only: "narrator" });
  }
  playing.beside = "";
  expect(reader()).toEqual({ only: who.Pim });
  playing.agreeOn({ lines: ["Pim has no idea that Marta is outside."] });
  expect(reader()).toEqual({ only: "narrator" });
});
