import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { examples } from "../characters/examples";
import type { NewRecord } from "../characters/records";
import { screenAt } from "./address";
import Examples from "./Examples.svelte";
import type { Inside } from "./screens";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

let stop = () => {};
afterEach(() => stop());

function show(saveAll: (records: NewRecord[]) => Promise<string[]>, more: object = {}) {
  location.hash = "";
  const data = { list: async () => [], saveAll, ...more };
  const page = mount(Examples, {
    target: document.body,
    props: { data } as unknown as Inside,
  });
  stop = () => void unmount(page);
  flushSync();
  const card = [...document.querySelectorAll("button")].find((one) =>
    one.textContent?.includes("Snowed In at the Lantern"),
  );
  return card!;
}

test("opening an example saves a copy and leads to its beginning", async () => {
  const saveAll = vi.fn(async (records: NewRecord[]) => records.map(({ id }) => id));
  const card = show(saveAll);
  card.click();
  card.click();
  await vi.waitFor(() => expect(location.hash).not.toBe(""));
  expect(saveAll).toHaveBeenCalledTimes(1);
  const scene = saveAll.mock.calls[0]![0].at(-1)!;
  expect(scene.collection).toBe("scene");
  expect(screenAt(location.hash)).toEqual({ name: "begin", scene: scene.id });
});

test("opening it again leads to the same copy, unless somebody in it is gone", async () => {
  const saved = new Map<string, NewRecord>();
  const opened = (one: NewRecord) => ({ id: one.id, state: "open", content: one.content });
  const saveAll = vi.fn(async (records: NewRecord[]) => {
    for (const record of records) saved.set(record.id, record);
    return records.map(({ id }) => id);
  });
  const more = {
    list: async (collection: string) =>
      [...saved.values()].filter((one) => one.collection === collection).map(opened),
    get: async (id: string) => saved.has(id) ? opened(saved.get(id)!) : undefined,
  };
  const go = async () => {
    show(saveAll, more).click();
    await vi.waitFor(() => expect(location.hash).not.toBe(""));
    const at = location.hash;
    stop();
    return at;
  };
  const first = await go();
  expect(await go()).toBe(first);
  expect(saveAll).toHaveBeenCalledTimes(1);
  const somebody = [...saved.values()].find(({ collection }) => collection === "character")!;
  saved.delete(somebody.id);
  expect(await go()).not.toBe(first);
  stop = () => {};
}, 20_000);

test("the copy keeps the example's cover, and every cover is fetched", async () => {
  const fetched = vi.fn(async () => new Response(new Uint8Array([7])));
  vi.stubGlobal("fetch", fetched);
  const savePicture = vi.fn(async () => "cover");
  const save = vi.fn(async () => {});
  const get = vi.fn(async () => ({ state: "open", content: { name: "Snowed In at the Lantern" } }));
  const saveAll = vi.fn(async (records: NewRecord[]) => records.map(({ id }) => id));
  try {
    show(saveAll, { savePicture, save, get }).click();
    await vi.waitFor(() => expect(location.hash).not.toBe(""));
    const scene = saveAll.mock.calls[0]![0].at(-1)!.id;
    // Which one was opened cannot be told from what was fetched.
    expect(fetched).toHaveBeenCalledTimes(examples.length);
    expect(savePicture).toHaveBeenCalledWith(scene, new Uint8Array([7]));
    expect(save).toHaveBeenCalledWith({
      id: scene,
      collection: "scene",
      parent: null,
      content: { name: "Snowed In at the Lantern", picture: "cover" },
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an example that cannot be saved says so and stays", async () => {
  show(async () => {
    throw new Error("full");
  }).click();
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("This story could not be opened"),
  );
  expect(location.hash).toBe("");
});

test("every example has a picture", () => {
  show(async () => []);
  expect(document.querySelectorAll("li")).toHaveLength(examples.length);
  expect(document.querySelectorAll("li img")).toHaveLength(examples.length);
});
