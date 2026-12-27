import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { openMessage, openRoleplay } from "../../engine/saved";
import type { Piece } from "../../protocol/Piece";
import type { SavedMessage } from "../../protocol/SavedMessage";
import { initSync } from "../../wasm/inn_wasm";
import { newPersona } from "../characters/personas";
import { Tree } from "../chat/tree";
import { type FoundChat, playedByBoth, readChatFile, storyOf, type Who } from "./chat";

const root = resolve(import.meta.dirname, "../../../..");
beforeAll(() => {
  initSync({ module: readFileSync(resolve(root, "web/src/wasm/inn_wasm_bg.wasm")) });
});

const fileOf = (...lines: object[]) =>
  new File([lines.map((line) => JSON.stringify(line)).join("\n")], "chat.jsonl");
const says = (name: string, mes: string, more: object = {}) => ({ name, mes, is_user: name === "Sam", ...more });

const NOW = Date.parse("2026-01-01T00:00:00Z");
function make(found: FoundChat, more: { who?: [string, Who][]; note?: boolean } = {}) {
  const wishes = { name: "The tape", who: new Map(more.who), note: more.note ?? false, now: NOW };
  const { id, drafts } = storyOf(found, wishes);
  const of = (kind: string) => drafts.filter(({ collection }) => collection === kind);
  const messages = of("message").map(({ content }) => openMessage(JSON.stringify(content)));
  const roleplay = openRoleplay(JSON.stringify(of("chat")[0]!.content));
  expect(roleplay.id).toBe(id);
  expect(of("message").every(({ parent }) => parent === id)).toBe(true);
  const { messages: branch, whole } = new Tree(messages).branch(roleplay.newest);
  expect(whole).toBe(true);
  return { roleplay, messages, branch, pieces: [...of("persona"), ...of("character")] };
}

test("a group chat becomes a story with every version, and what was hidden stays hidden", async () => {
  const bytes = readFileSync(resolve(root, "crates/inn-engine/tests/fixtures/chat.jsonl"));
  const found = await readChatFile(new File([bytes], "chat.jsonl"));
  expect(found).toMatchObject({ versions: 1, hidden: 2, cut: 0, unreadable: 0 });
  expect(found.people.map(({ name, mine }) => [name, mine])).toEqual([["Sam", true], ["Ilse", false], ["Teodor", false]]);

  const { roleplay, messages, branch, pieces } = make(found, { note: true });
  expect(pieces.map(({ content }) => (content as Piece).name)).toEqual(["Sam", "Ilse", "Teodor"]);
  expect(branch.map(({ name, text, hidden }) => [name, text, hidden])).toEqual([
    ["Ilse", '"Hold this end of the tape."', false],
    ["Sam", "Hello, both.", false],
    ["Teodor", '"Rolls, anyone?"', false],
    ["", "The rain stops.", false],
    ["", "Remember the umbrella.", true],
    ["Sam", "Hidden from the AI.", true],
  ]);
  const versions = new Tree(messages).versions(branch[2]!);
  expect(versions.map(({ text }) => text)).toEqual(['"Rolls?"', '"Rolls, anyone?"']);
  // The AI's thinking stays behind.
  expect(JSON.stringify(messages)).not.toContain("He offers food");
  expect(branch[0]!.written).toBe(Date.parse("2025-05-06T07:08:09.123Z"));
  expect(roleplay).toMatchObject({
    name: "The tape",
    readers: [],
    note: { text: "It is late.", below: 3 },
    memory: { on: true, skips_imported: true },
    // Whoever is spoken to answers, as in a story that begins here.
    narrator: { style: { beside_cast: { speaks: "when_needed" } } },
  });
  // Nobody knows who was there, and the Ledger has nothing to read in it.
  for (const { present, ledger, model } of messages) {
    expect([present, ledger.read, model]).toEqual(["unknown", 0, null]);
  }
});

test("whoever is made for the chat is no template", async () => {
  const { pieces } = make(await readChatFile(fileOf(says("Ilse", "Hello."), says("Sam", "Hi."))));
  expect(pieces.map(({ content }) => content as Piece)).toMatchObject([{ name: "Sam", for_story: false }, { name: "Ilse", for_story: true }]);
});

test("nothing of the file is an id here, and twice is two stories", async () => {
  const found = await readChatFile(fileOf(says("Ilse", "Hello."), says("Sam", "Hi.")));
  const ids = ({ roleplay, messages, pieces }: ReturnType<typeof make>) => [
    roleplay.id,
    ...messages.map(({ id }) => id),
    ...pieces.map(({ id }) => id!),
  ];
  const all = [...ids(make(found)), ...ids(make(found))];
  expect(new Set(all).size).toBe(all.length);
});

test("who is who is up to the user", async () => {
  const found = await readChatFile(
    fileOf(says("Voice", "Night falls."), says("Ilse", "Hello."), says("Sam", "Hi.")),
  );
  const [sam, voice, ilse] = found.people.map(({ key }) => key);
  const mine = newPersona("Samuel", "");
  const hers = { ...newPersona("Ilse Marn", ""), kind: { built_in: "person" } as const };
  const own = (piece: Piece, kind: "persona" | "character"): Who => ({ as: "own", piece, kind });
  const who: [string, Who][] = [[sam!, own(mine, "persona")], [voice!, { as: "narrator" }], [ilse!, own(hers, "character")]];
  expect(playedByBoth(found, new Map(who))).toBeUndefined();
  const { roleplay, branch, pieces } = make(found, { who });
  expect(pieces).toEqual([]);
  expect(branch.map(({ from }) => from)).toEqual(["narrator", { character: hers.id }, { persona: mine.id }]);
  expect(roleplay).toMatchObject({ playing: mine.id, personas: [{ id: mine.id, kind: "persona" }], note: null });
  expect(roleplay.cast).toMatchObject([{ piece: hers.id, place: "stage" }]);

  const both = new Map([...who, [ilse!, own(mine, "persona")] as [string, Who]]);
  expect(playedByBoth(found, both)).toBe(mine);
});

test("only the last who spoke are on stage", async () => {
  const names = ["Ada", "Ben", "Cleo", "Dov", "Eli", "Ada"];
  const { roleplay } = make(await readChatFile(fileOf(...names.map((name) => says(name, "Hello.")))));
  expect(roleplay.cast.map(({ place }) => place)).toEqual(["stage", "nearby", "stage", "stage", "stage"]);
  // Whoever goes on with it is somebody, although nobody wrote as themselves.
  expect(roleplay.personas).toHaveLength(1);
});

test("times that are missing, odd or in the future never mix up the order", async () => {
  const dates = ["2025-01-01T00:00:00Z", undefined, "2020-01-01T00:00:00Z", "2990-01-01T00:00:00Z", "soon", "-1"];
  const lines = dates.map((send_date, at) => says("Ilse", `${at}`, { send_date, swipes: ["a", "b", `${at}`], swipe_id: 2 }));
  const { branch, messages } = make(await readChatFile(fileOf(...lines)));
  expect(branch.map(({ text }) => text)).toEqual(["0", "1", "2", "3", "4", "5"]);
  const written = messages.map((one: SavedMessage) => one.written);
  expect(written).toEqual([...new Set(written)].sort((a, b) => a - b));
  expect(written.at(-1)).toBeLessThan(NOW + 100);
});

test("what a stranger wrote is only text", async () => {
  const odd = '<img src=x onerror="alert(1)"> {{random::a::b}} {{char}}';
  const note = { chat_metadata: { note_prompt: "{{char}} and {{User}}, {{random::a::b}} {{{{char}}}} {{{random::a::b}}}", note_depth: 1e9 } };
  const found = await readChatFile(fileOf(note, says(` Il\nse ${"x".repeat(300)}`, odd), says("Sam", "😀".repeat(100_001))));
  expect(found.cut).toBe(1);
  const { roleplay, branch, pieces } = make(found, { note: true });
  expect(branch[0]!.text).toBe(odd);
  expect(branch[0]!.name).toHaveLength(200);
  expect(branch[0]!.name).toMatch(/^Il se x/);
  expect(branch[1]!.text).toBe("😀".repeat(100_000));
  expect((pieces[1]!.content as Piece).sections.every(({ text }) => text === "")).toBe(true);
  expect(roleplay.note!.text).toBe("{{char}} and {{User}}, { {random::a::b}} { { {{char}}}} { { {random::a::b}}}");
  expect(roleplay.note!.below).toBe(1000);
});

test("empty messages stay behind", async () => {
  const lines = [says("Ilse", "", { swipes: ["One", " ", ""], swipe_id: 2 }), says("Sam", "  "), says("Sam", "Hi.")];
  const { branch } = make(await readChatFile(fileOf(...lines)));
  expect(branch.map(({ text }) => text)).toEqual(["One", "Hi."]);
});

test("files that are no chat, or have no end, are refused", async () => {
  const fault = (file: File) => readChatFile(file).then(() => "read", ({ fault }) => fault as string);
  expect(await fault(new File(["{}"], "a.jsonl"))).toBe("not_a_chat");
  expect(await fault(fileOf(says("Sam", " ")))).toBe("not_a_chat");
  const huge = { size: 60 << 20, arrayBuffer: () => { throw new Error("it was read"); } };
  expect(await fault(huge as unknown as File)).toBe("too_big");
  const gone = { size: 1, arrayBuffer: () => Promise.reject(new Error("gone")) };
  expect(await fault(gone as unknown as File)).toBe("unreadable");
  expect(await fault(fileOf(...Array.from({ length: 101 }, (_, at) => says(`N${at}`, "Hi."))))).toBe("too_many_people");
  expect(await fault(fileOf(says("Ilse", "Hi.", { swipes: Array(100_001).fill("a") })))).toBe("too_many_messages");
});

test("20,000 lines are no trouble", async () => {
  const lines = Array.from({ length: 20_000 }, (_, at) =>
    says(at % 2 ? "Sam" : "Ilse", `${at} ${"The rain goes on. ".repeat(20)}`, { swipes: ["Not this one."], swipe_id: 1 }),
  );
  const started = performance.now();
  const { branch, messages } = make(await readChatFile(fileOf(...lines)));
  expect([branch.length, messages.length]).toEqual([20_000, 40_000]);
  expect(performance.now() - started).toBeLessThan(20_000);
}, 40_000);

test("the user's scene director comes along with a chat, and may not read it yet", async () => {
  const found = await readChatFile(fileOf({ chat_metadata: {} }, says("Ilse", "Good evening.")));
  const director = { service: { own: crypto.randomUUID() }, model: "small-lantern" };
  const { drafts } = storyOf(found, { name: "The tape", who: new Map(), note: false, now: NOW, director });
  const roleplay = openRoleplay(JSON.stringify(drafts.find(({ collection }) => collection === "chat")!.content));
  expect([roleplay.director.model, roleplay.readers]).toEqual([director, []]);
});
