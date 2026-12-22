import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Scene } from "../../protocol/Scene";
import { initSync } from "../../wasm/inn_wasm";
import { copyExample, examples } from "../characters/examples";
import { newPersona } from "../characters/personas";
import { recordsOf } from "../characters/records";
import { screenAt } from "../shell/address";
import Begin from "./Begin.svelte";
import { pretendData } from "./testing";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

let leave = () => {};
afterEach(() => leave());

/** Shows the beginning of the inn story, and presses the button. The story is
 * saved once `save` is called. */
async function begin() {
  location.hash = "#/begin";
  const { data, store } = pretendData();
  const records = recordsOf(await copyExample(examples[0]!, []));
  const persona = newPersona("Sam", "Tall.");
  await store.saveAll([
    ...records,
    { id: persona.id, collection: "persona", parent: null, content: persona },
  ]);
  const { saveAll } = store;
  let save = () => {};
  const waits = new Promise<void>((done) => (save = done));
  store.saveAll = async (drafts) => {
    await waits;
    return saveAll(drafts);
  };
  const scene = (records.at(-1)!.content as Scene).id;
  const page = mount(Begin, { target: document.body, props: { data, scene } });
  let gone = false;
  leave = () => {
    if (!gone) void unmount(page);
    gone = true;
  };
  const button = await vi.waitFor(() => {
    const found = [...document.querySelectorAll("button")].find((one) =>
      one.textContent?.includes("Begin the story"),
    );
    expect(found?.disabled).toBe(false);
    return found!;
  });
  button.click();
  flushSync();
  const stories = async () => (await store.list("chat")).length;
  return { save, stories };
}

test("a story that begins is opened", async () => {
  const { save } = await begin();
  save();
  await vi.waitFor(() => expect(screenAt(location.hash).name).toBe("play"));
});

test("whoever leaves while it is being saved is not pulled back", async () => {
  const { save, stories } = await begin();
  leave();
  location.hash = "#/";
  save();
  await vi.waitFor(async () => expect(await stories()).toBe(1));
  await new Promise((done) => setTimeout(done, 20));
  expect(location.hash).toBe("#/");
});
