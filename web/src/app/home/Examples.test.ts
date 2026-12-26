import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import { examples } from "../characters/examples";
import type { NewRecord } from "../characters/records";
import { screenAt } from "../shell/address";
import Examples from "./Examples.svelte";
import type { Inside } from "../shell/screens";

beforeAll(() => {
  const file = resolve(import.meta.dirname, "../../wasm/inn_wasm_bg.wasm");
  initSync({ module: new Uint8Array(readFileSync(file)) });
});

/** Pictures that a browser was asked for and that have not arrived. */
let coming: (() => void)[] = [];
let slow = false;
class Picture {
  onload = () => {};
  set src(_url: string) {
    if (slow) coming.push(() => this.onload());
    else queueMicrotask(() => this.onload());
  }
}

let stop = () => {};
beforeEach(() => {
  coming = [];
  slow = false;
  vi.stubGlobal("Image", Picture);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

function show(saveAll: (records: NewRecord[]) => Promise<string[]>, more: object = {}) {
  location.hash = "";
  const data = { list: async () => [], saveAll, subscribe: () => () => {}, ...more };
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

test("the copy keeps the example's cover and faces, and everybody fetches every picture", async () => {
  const fetched = vi.fn(async (_url: string) => new Response(new Uint8Array([7])));
  vi.stubGlobal("fetch", fetched);
  const savePicture = vi.fn(async (id: string, _bytes: Uint8Array) => `of ${id}`);
  const save = vi.fn(async (_record: NewRecord) => {});
  const get = vi.fn(async (id: string) => ({ state: "open", content: { name: id } }));
  const saveAll = vi.fn(async (records: NewRecord[]) => records.map(({ id }) => id));
  try {
    show(saveAll, { savePicture, save, get }).click();
    await vi.waitFor(() => expect(location.hash).not.toBe(""));
    // Which one was opened cannot be told from what was fetched, nor who is shown the others.
    const urls = fetched.mock.calls.map(([url]) => url);
    const faces = new Set(examples.flatMap(({ cast }) => cast.flatMap(({ face }) => face ?? [])));
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toHaveLength(examples.length + faces.size);

    const records = saveAll.mock.calls[0]![0];
    const people = records.filter(({ collection }) => collection === "character");
    expect(people).toHaveLength(3);
    const kept = [...people, records.at(-1)!];
    expect(save).toHaveBeenCalledTimes(kept.length);
    for (const { id, collection } of kept) {
      expect(savePicture).toHaveBeenCalledWith(id, new Uint8Array([7]));
      const content = { name: id, picture: `of ${id}` };
      expect(save).toHaveBeenCalledWith({ id, collection, parent: null, content });
    }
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

const shown = () => [...document.querySelectorAll("li .title")].map((one) => one.textContent);
const chose = (nsfw: boolean) => ({
  list: async (collection: string) =>
    collection === "settings"
      ? [{ id: "1", state: "open", content: { about: "library_choices", nsfw, edge: false, hidden: [] } }]
      : [],
});

test("what is for adults is shown to whoever turned it on, and has its badge", async () => {
  const everybody = examples.filter(({ level }) => !level).map(({ name }) => name);
  show(async () => []);
  expect(shown()).toEqual(everybody);
  expect(document.querySelectorAll("li .cover > img")).toHaveLength(everybody.length);
  stop();

  show(async () => [], chose(false));
  await new Promise((resolve) => setTimeout(resolve));
  flushSync();
  expect(shown()).toEqual(everybody);
  stop();

  show(async () => [], chose(true));
  await vi.waitFor(() => {
    flushSync();
    expect(shown()).toEqual(examples.map(({ name }) => name));
  });
  expect(document.querySelectorAll("li .level.nsfw")).toHaveLength(2);
});

test("what is for adults waits until every picture has arrived, so that their order tells nothing", async () => {
  slow = true;
  const everybody = examples.filter(({ level }) => !level).length;
  show(async () => [], chose(true));
  const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    flushSync();
  };
  const last = coming.pop()!;
  for (const arrive of coming) arrive();
  await settled();
  expect(shown()).toHaveLength(everybody);
  last();
  await settled();
  expect(shown()).toHaveLength(examples.length);
});

test("a choice that arrives after the page counts", async () => {
  let records: object = {};
  let tell = (_changes: object[]) => {};
  show(async () => [], {
    list: async (collection: string) => (records as ReturnType<typeof chose>).list?.(collection) ?? [],
    subscribe: (listener: typeof tell) => {
      tell = listener;
      return () => {};
    },
  });
  await new Promise((resolve) => setTimeout(resolve));
  flushSync();
  expect(shown()).toHaveLength(examples.length - 2);
  records = chose(true);
  tell([{ id: "1", collection: "settings", parent: null }]);
  await vi.waitFor(() => {
    flushSync();
    expect(shown()).toHaveLength(examples.length);
  });
});
