import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, expect, test } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { Playing } from "./playing.svelte";
import { playInn } from "./testing";
import { unsentIn } from "./unsent";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: readFileSync(file) });
});

type Inn = Awaited<ReturnType<typeof playInn>>;

/** Opens the story anew, as coming back from another screen does. */
async function comeBack({ data, story }: Inn, id = story.id) {
  const playing = new Playing({ data, id, models: () => [], fallback: () => null, tuningOf: () => null, isShared: () => false });
  await playing.open();
  return playing;
}

test("what was typed and not sent is back when the story is opened again", async () => {
  const inn = await playInn();
  await inn.story.save([], (now) => ({ ...now, map: { ...now.map, on: true, seed: 7 } }));
  const { playing } = inn;
  playing.draft = playing.places.goTo("The harbour", "I put my coat on.");
  const { draft } = playing;
  playing.close();
  expect(playing.draft).toBe("");

  const again = await comeBack(inn);
  expect(again.draft).toBe(draft);
  expect(again.places.going?.place).toBe("The harbour");
  expect(again.held).toBe(true);
  expect(again.places.stay(again.draft)).toBe("I put my coat on.");

  // What is taken out of the box is gone.
  again.draft = "";
  again.close();
  const last = await comeBack(inn);
  expect([last.draft, last.places.going]).toEqual(["", undefined]);
});

test("words about the story do not come back as part of it", async () => {
  const inn = await playInn();
  Object.assign(inn.playing, { draft: "Is this too dark?", aside: true, picked: "narrator" });
  inn.playing.close();
  const { draft, aside, picked } = await comeBack(inn);
  expect({ draft, aside, picked }).toEqual({ draft: "Is this too dark?", aside: true, picked: "narrator" });
});

test("nothing typed is left once the vault has locked", async () => {
  const inn = await playInn();
  const kept = unsentIn(inn.data);
  inn.playing.draft = "My secret.";
  inn.playing.close();
  expect(kept.size).toBe(1);
  inn.store.close();
  expect(kept.size).toBe(0);

  // Nor of a story that is open while it locks.
  const open = await playInn();
  open.playing.draft = "My secret.";
  open.store.close();
  expect(unsentIn(open.data).size).toBe(0);
});

test("a message that was still being saved is not there twice", async () => {
  const inn = await playInn();
  const { playing } = inn;
  playing.draft = "Good evening.";
  const sending = playing.send(undefined);
  await Promise.resolve();
  playing.close();
  await sending;
  const again = await comeBack(inn);
  const isSaved = again.story.branch.at(-1)?.text === "Good evening.";
  expect(again.draft).toBe(isSaved ? "" : "Good evening.");
});
