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

function show(saveAll: (records: NewRecord[]) => Promise<string[]>) {
  location.hash = "";
  const data = { list: async () => [], saveAll };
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
