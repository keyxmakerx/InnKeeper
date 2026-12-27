// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { ServiceUsage } from "../../protocol/ServiceUsage";
import { initSync } from "../../wasm/inn_wasm";
import type { Data, Item } from "../data";
import { type OwnService, readerOf, stream } from "./index";
import { limitsHere, meterOf, namedWeeks, unitOf } from "./meter";
import { keepCount, ownKey, Uses } from "./uses.svelte";

type Records = ConstructorParameters<typeof Uses>[0];

function memory(...start: [string, unknown][]) {
  const all = new Map<string, Item>();
  const listeners = new Set<Parameters<Data["subscribe"]>[0]>();
  const put = (id: string, content: unknown): Item => {
    const place = { id, collection: "settings", parent: null } as const;
    const item: Item = { ...place, synced: true, state: "open", content };
    all.set(id, item);
    return item;
  };
  for (const [id, content] of start) put(id, content);
  const records: { -readonly [Part in keyof Records]: Records[Part] } = {
    problem: null,
    list: async <T>() => [...all.values()] as Item<T>[],
    save: async ({ id = crypto.randomUUID(), content }) => {
      const item = put(id, content);
      for (const listener of listeners) listener([item]);
      return id;
    },
    remove: async (id) => void all.delete(id),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { records, all, listeners };
}

const own: OwnService = {
  id: "s1",
  kind: "openai_compatible",
  base_url: "http://localhost:1/v1",
  key: null,
  model: "small",
  no_retention: true,
};

/** Uses are counted by day, so no test may run into midnight. */
const NOW = new Date(2026, 11, 22, 12, 0).getTime();

const REPLY =
  'data: {"choices":[{"delta":{"content":"Tea."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

async function say() {
  const chat = { messages: [{ role: "user" as const, content: "A walrus walks in." }], params: {} };
  const target = { own };
  for await (const event of stream(target, chat, [readerOf(target)])) void event;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeAll(() => {
  const wasm = new URL("../../wasm/inn_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => void kept.set(name, value),
  });
  vi.stubGlobal("fetch", async () => new Response(REPLY));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("answers are counted by service and day, and nothing else is written down", async () => {
  const { records, all } = memory(["other", { about: "ai", default_model: null }]);
  const stop = keepCount(records, 5);
  const uses = new Uses(records);
  await say();
  await say();
  await settled();
  expect(uses.of(ownKey("s1")).map(({ count }) => count)).toEqual([0, 0, 0, 0, 0, 0, 2]);
  expect(uses.of(ownKey("s1")).at(-1)!.name).toBe("Today");
  expect(uses.of(ownKey("s2")).every(({ count }) => count === 0)).toBe(true);
  await say();
  await settled();
  const [, mine, ...more] = [...all.values()];
  expect(more).toEqual([]);
  const { days, ...rest } = (mine as Item<{ days: object }> & { content: { days: object } }).content;
  expect(rest).toEqual({ about: "ai_use", browser: expect.any(String) });
  expect(Object.values(days)).toEqual([{ "own s1": 3 }]);
  // One that does not answer was not used.
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  await expect(say()).rejects.toThrow();
  stop();
  vi.stubGlobal("fetch", async () => new Response(REPLY));
  await say();
  await settled();
  expect(uses.of(ownKey("s1")).at(-1)!.count).toBe(3);
  uses.close();
});

test("the server cannot tell from the number of saves how many answers there were", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  const { records } = memory();
  const save = vi.spyOn(records, "save");
  const tab = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", tab);
  const look = async (visibilityState: string) => {
    tab.visibilityState = visibilityState;
    tab.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  };
  const today = (uses: Uses) => uses.of(ownKey("s1")).at(-1)!.count;
  const stop = keepCount(records);
  const uses = new Uses(records);
  for (let count = 0; count < 20; count += 1) await say();
  await vi.advanceTimersByTimeAsync(14 * 60_000);
  expect(save).toHaveBeenCalledTimes(0);
  expect(today(uses)).toBe(20);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(save).toHaveBeenCalledTimes(1);
  expect(today(uses)).toBe(20);

  await say();
  await look("visible");
  expect(save).toHaveBeenCalledTimes(1);
  await look("hidden");
  await look("hidden");
  expect(save).toHaveBeenCalledTimes(2);

  await say();
  const page = new Uses(records);
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledTimes(3);
  expect(today(page)).toBe(22);

  // What could not be saved is not lost.
  save.mockRejectedValueOnce(new Error());
  await say();
  await look("hidden");
  expect(today(page)).toBe(23);
  await look("hidden");
  expect(save).toHaveBeenCalledTimes(5);
  const later = new Uses(records);
  await vi.advanceTimersByTimeAsync(0);
  expect(today(later)).toBe(23);
  await say();
  stop();
  // Nothing of it reaches whoever signs in next.
  expect(today(new Uses(memory().records))).toBe(0);
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(save).toHaveBeenCalledTimes(5);
});

test("a record of another shape counts nothing and changes nothing else", async () => {
  const today = new Date().toLocaleDateString("en-CA");
  const odd = [
    null,
    "hello",
    { [today]: null },
    { [today]: { "own s1": "9" } },
    { [today]: { "own s1": 1e308 } },
    { [today]: { "own s1": -1, "own s1 and more": 4 } },
    JSON.parse('{"__proto__":{"credentials":1,"own":2}}'),
    JSON.parse(`{"${today}":{"__proto__":{"credentials":1},"own s1":2}}`),
  ].map((days, at): [string, unknown] => [`r${at}`, { about: "ai_use", browser: `b${at}`, days }]);
  const { records } = memory(["none", null], ...odd);
  const stop = keepCount(records, 5);
  const uses = new Uses(records);
  await say();
  await settled();
  expect(uses.of(ownKey("s1")).at(-1)!.count).toBe(3);
  expect("credentials" in {}).toBe(false);
  stop();
  uses.close();
});

test("another device keeps its own record, and an old one goes", async () => {
  const today = new Date().toLocaleDateString("en-CA");
  const { records, all, listeners } = memory(
    ["phone", { about: "ai_use", browser: "phone", days: { [today]: { "own s1": 4 } } }],
    ["attic", { about: "ai_use", browser: "attic", days: { "2020-01-01": { "own s1": 9 } } }],
  );
  const stop = keepCount(records, 5);
  const uses = new Uses(records);
  await say();
  await settled();
  expect(uses.of(ownKey("s1")).at(-1)!.count).toBe(5);
  expect([...all.keys()]).toHaveLength(2);
  expect(all.has("phone")).toBe(true);
  // Nothing stays on the screen once the vault is locked.
  records.problem = "closed";
  for (const listener of listeners) listener([]);
  expect(uses.of(ownKey("s1")).at(-1)!.count).toBe(0);
  stop();
});

const HOUR = 3_600_000;
const plan: ServiceUsage = {
  plan: "Lite",
  active: true,
  limits: [],
  dollars_left: null,
  dollars_spent: null,
};

test("what a service says is put into words, and nothing is made up", () => {
  const until = NOW + 6 * 24 * HOUR;
  const limits: ServiceUsage["limits"] = [
    { of: "all", every: "week", used: 0.34, starts_again: new Date(until).toISOString() },
    { of: "pictures", every: "day", used: null, starts_again: null },
    { of: "reading", every: "month", used: 1.2, starts_again: NOW + 20 * 24 * HOUR },
    { of: "all", every: "day", used: 0, starts_again: NOW - HOUR },
  ];
  const { shares, balance, note } = meterOf({ ...plan, limits }, NOW);
  expect(shares[0]).toMatchObject({ label: "this week", used: 0.34, resets: "on Monday at 12:00" });
  expect(shares[0]!.passed).toBeCloseTo(1 / 7);
  expect(shares[1]).toEqual({ label: "for pictures today" });
  expect(shares[2]).toEqual({ label: "for text this month", used: 1.2, resets: "on 11 January" });
  expect(shares[3]).toEqual({ label: "today", used: 0 });
  expect([balance, note]).toEqual([undefined, undefined]);
  // Not a date, and nothing of it is shown.
  for (const starts_again of [1e300, "<b>soon</b>", "9999-01-01"]) {
    const limit = { of: "all", every: "week", used: 0.1, starts_again } as const;
    const [odd] = meterOf({ ...plan, limits: [limit] }, NOW).shares;
    expect(odd).toEqual({ label: "this week", used: 0.1 });
  }

  const spent = { week: 1.13, month: 7 };
  expect(meterOf({ ...plan, dollars_left: 7.42, dollars_spent: spent }).balance).toEqual({
    left: "$7.42",
    line: "$1.13 used this week",
    low: false,
  });
  expect(meterOf({ ...plan, dollars_left: 1.9 }).balance).toEqual({ left: "$1.90", low: true });
  expect(meterOf({ ...plan, dollars_spent: spent }).note).toBe("$1.13 used this week.");
  expect(meterOf({ ...plan, active: false }).note).toContain("used up or not running");
});

test("limits here and finished weeks have names", () => {
  const use = { tokens: { used: 30, daily: 120 }, pictures: { used: 0, daily: 0 } };
  expect(limitsHere(use).map(({ label, used }) => [label, used])).toEqual([
    ["for text today", 0.25],
    ["for pictures today", 1],
  ]);
  expect(limitsHere({ tokens: null, pictures: null })).toEqual([]);
  // A Tuesday, and then the first and the last moment of a week.
  const last = (iso: string) => namedWeeks([10, 20], Date.parse(iso)).map(({ name }) => name);
  expect(last("2026-12-22T12:00:00Z")).toEqual(["Week of 7 December", "Week of 14 December"]);
  expect(last("2026-12-21T00:00:00Z")).toEqual(["Week of 7 December", "Week of 14 December"]);
  expect(last("2026-12-20T23:59:59Z")).toEqual(["Week of 30 November", "Week of 7 December"]);
  expect(unitOf([{ name: "", count: 1 }], false)).toBe("reply");
  expect(unitOf([], true)).toBe("pictures");
});
