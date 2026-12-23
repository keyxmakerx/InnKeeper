import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { AiError, type stream } from "../ai";
import { playInn } from "../chat/testing";
import { MOST_SUGGESTED, Suggesting, upToASentence } from "./suggesting.svelte";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

async function inn(answer: string | Error = "Sam: I take off my hat.\nMarta Quill: Sit down.") {
  const made = await playInn();
  const chats: Parameters<typeof stream>[1][] = [];
  const pretend: typeof stream = async function* (_target, chat) {
    chats.push(chat);
    await new Promise((next) => setTimeout(next, 20));
    if (answer instanceof Error) throw answer;
    for (const word of answer.split(/(?<= )/)) yield { type: "delta", text: word };
    yield { type: "done", reason: "stop" };
  };
  Object.assign(made.playing, { stream: pretend });
  const suggesting = new Suggesting({
    playing: made.playing,
    models: () => [made.model],
    fallback: () => made.model.ref,
    tuningOf: () => null,
  });
  const sent = (at = 0) => chats[at]!.messages.map(({ content }) => content).join("\n");
  return { ...made, suggesting, chats, sent };
}

test("a suggestion goes into the box, is never sent, and can be undone", async () => {
  const { suggesting, playing, story, chats, sent, store } = await inn();
  const [before, records] = [story.branch.length, store.items.size];
  await suggesting.suggest();
  expect(playing.draft).toBe("I take off my hat.");
  expect([story.branch.length, store.items.size]).toEqual([before, records]);
  expect(chats[0]!.params?.max_tokens).toBe(MOST_SUGGESTED);
  expect(sent()).toContain("you suggest that person's next message");
  expect(sent()).toContain("Tall.");
  expect(sent()).toContain("under 18");
  expect(suggesting.canUndo).toBe(true);
  suggesting.undo();
  expect(playing.draft).toBe("");
});

test("nothing is asked while nobody knows what a change of the person's own says", async () => {
  const { suggesting, playing, story, store, chats } = await inn("I ask for tea.");
  const id = crypto.randomUUID();
  store.items.set(id, { id, collection: "own", parent: story.id, synced: true, state: "damaged" });
  await story.open();
  await suggesting.suggest();
  expect(suggesting.problem).toContain("does not open");
  expect(chats).toEqual([]);
  story.goOnWithout();
  await suggesting.suggest();
  expect(playing.draft).toBe("I ask for tea.");
});

test("what stands in the box is written out, and comes back", async () => {
  const { suggesting, playing, chats, sent } = await inn("I ask for tea, and wait.");
  playing.draft = "ask for tea";
  await suggesting.suggest();
  expect(sent()).toContain("next message:\nask for tea\n");
  expect(playing.draft).toBe("I ask for tea, and wait.");
  await suggesting.another();
  expect(chats).toHaveLength(2);
  expect(sent(1)).toContain("next message:\nask for tea\n");
  suggesting.undo();
  expect(playing.draft).toBe("ask for tea");
});

test("no secret of the others is told", async () => {
  const { suggesting, sent, pieces } = await inn();
  await suggesting.suggest();
  const secrets = [...pieces.values()].flatMap(({ sections }) =>
    sections.filter(({ reader, text }) => reader !== "everyone" && text.trim()),
  );
  expect(secrets.length).toBeGreaterThan(0);
  for (const { text } of secrets) expect(sent()).not.toContain(text.trim().slice(0, 40));
});

test("nothing is sent to a service that may not read the story", async () => {
  const { suggesting, story, chats, playing } = await inn();
  await story.save([], (now) => ({ ...now, readers: [] }));
  await suggesting.suggest();
  expect(chats).toHaveLength(0);
  expect(suggesting.asking?.name).toBe("small");
  await suggesting.allow();
  expect(chats).toHaveLength(1);
  expect(playing.draft).not.toBe("");
});

test("with others in the story it waits until all of them have said yes", async () => {
  const { suggesting, story, chats, playing } = await inn();
  await story.save([], (now) => ({ ...now, readers: [] }));
  // The host's own yes is kept, and the service is still not among those that may read.
  vi.spyOn(story, "allow").mockResolvedValue(true);
  await suggesting.suggest();
  await suggesting.allow();
  expect(suggesting.asking).toBeUndefined();
  expect(suggesting.problem).toContain("once they have said yes");
  expect(chats).toHaveLength(0);
  expect(playing.draft).toBe("");
});

test("words typed meanwhile stay", async () => {
  const { suggesting, playing } = await inn();
  const asked = suggesting.suggest();
  playing.draft = "No, wait";
  suggesting.look();
  await asked;
  expect(playing.draft).toBe("No, wait");
  expect(suggesting.busy).toBe(false);
});

test("one for somebody else than the user plays now is dropped", async () => {
  const { suggesting, playing, story, who } = await inn();
  const pim = who.Pim.character;
  await story.save([], (now) => ({ ...now, personas: [...now.personas, { id: pim, kind: "persona" as const }] }));
  await suggesting.suggest();
  expect(suggesting.canUndo).toBe(true);
  const sam = story.saved!.playing;
  const play = (id: string) => story.save([], (now) => ({ ...now, playing: id }));
  await play(pim);
  expect(suggesting.canUndo).toBe(false);
  await play(sam);
  suggesting.undo();

  const asked = suggesting.suggest();
  await play(pim);
  suggesting.look();
  await asked;
  expect(playing.draft).toBe("");
  expect(suggesting.canUndo).toBe(false);
  expect(suggesting.problem).toBeUndefined();
});

test("a long one ends with a whole sentence, and is not waited for", async () => {
  const { suggesting, playing } = await inn("I look around the room. ".repeat(200));
  await suggesting.suggest();
  expect(playing.draft.length).toBeLessThanOrEqual(1000);
  expect(playing.draft).toMatch(/room\.$/);
  expect(upToASentence("“Tea?” she asks. And th")).toBe("“Tea?” she asks.");
  expect(upToASentence("and then")).toBe("and then");
});

test("a failure is told in our own words", async () => {
  const { suggesting, playing } = await inn(new AiError("refused", "quoting the story"));
  await suggesting.suggest();
  expect(suggesting.problem).toBeTruthy();
  expect(suggesting.problem).not.toContain("quoting");
  expect(playing.draft).toBe("");
});
