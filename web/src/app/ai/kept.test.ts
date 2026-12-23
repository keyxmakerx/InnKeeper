// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, test, vi } from "vitest";
import { initSync } from "../../wasm/inn_wasm";
import type { Item } from "../data";
import { Kept } from "./kept.svelte";
import type { Records } from "./mine.svelte";

vi.mock("./core", async () => ({ core: async () => await import("../../wasm/inn_wasm") }));
beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

test("settings are kept under a name, and a damaged or foreign one spoils only itself", async () => {
  const all = new Map<string, Item>();
  const put = (id: string, content: unknown, state = "open") =>
    all.set(id, { id, collection: "preset", parent: null, synced: true, state, content } as Item);
  const listeners = new Set<Parameters<Records["subscribe"]>[0]>();
  const tell = (id: string) => listeners.forEach((listener) => listener([all.get(id)!]));
  const records = {
    problem: null as Records["problem"],
    list: async () => [...all.values()],
    save: async ({ id, content }: { id: string; content: unknown }) => {
      put(id, content);
      tell(id);
      return id;
    },
    subscribe: (listener: Parameters<Records["subscribe"]>[0]) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  put("odd", { name: 7 });
  put("later", { id: "x" }, "newer");
  const kept = new Kept(records as unknown as Records);

  await kept.keep("  Slow burn ", { temperature: 0.6 });
  await vi.waitFor(() => expect(kept.all).toMatchObject([{ name: "Slow burn" }]));
  // The same name again takes its place.
  await kept.keep("Slow burn", { temperature: 0.8 });
  await vi.waitFor(() => expect(kept.all[0]?.settings.temperature).toBe(0.8));
  expect(kept.all).toHaveLength(1);
  await expect(kept.keep(" ", {})).rejects.toThrow();
  await expect(kept.keep("Wild", { temperature: 99 })).rejects.toThrow();

  records.problem = "closed";
  tell("odd");
  expect(kept.all).toEqual([]);
  expect(listeners.size).toBe(0);
});
