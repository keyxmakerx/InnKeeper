import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Change, Data, Draft, Item } from "../data";
import { Later, laterFor } from "./later";
import { readNotes } from "./notes";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const MINUTE = 60_000;

/** One person who follows Wen and has seen the first version of "a". */
function store() {
  const rows = new Map<string, unknown>([["1", { about: "library_follow", creator: "wen", seen: [["a", 1]] }]]);
  const listeners = new Set<(changes: Change[]) => void>();
  const save = vi.fn(async ({ id = "new", content }: Draft) => {
    rows.set(id, content);
    return id;
  });
  const data = {
    problem: null as Data["problem"],
    list: async () => [...rows].map(([id, content]) => ({ id, state: "open", content }) as Item<never>),
    save,
    saveAll: async () => [],
    remove: async (id: string) => void rows.delete(id),
    subscribe: (listener: (changes: Change[]) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const tell = async (changes: Change[]) => {
    for (const listener of listeners) listener(changes);
    await vi.advanceTimersByTimeAsync(0);
  };
  const seen = async () => (await readNotes(data)).follows[0]?.seen;
  return { data, rows, save, tell, seen, listeners };
}

const other: Change[] = [{ id: "x", collection: "message", parent: "story" }];
const looked = (item: string, revision: number) => new Map([["wen", new Map([[item, revision]])]]);

test("what somebody looked at is saved later, and only along with another change", async () => {
  const { data, save, tell, seen } = store();
  const later = new Later(data);
  later.add(looked("a", 2));
  expect(save).not.toHaveBeenCalled();
  expect(later.over((await readNotes(data)).follows)[0]!.seen).toEqual(new Map([["a", 2]]));

  await vi.advanceTimersByTimeAsync(3 * MINUTE);
  await tell(other);
  // Another look puts it off, so that it never follows right after one.
  later.add(looked("b", 1));
  await vi.advanceTimersByTimeAsync(3 * MINUTE);
  await tell(other);
  expect(save).not.toHaveBeenCalled();

  // Time alone saves nothing, and neither does a sync without a change.
  await vi.advanceTimersByTimeAsync(60 * MINUTE);
  await tell([]);
  expect(save).not.toHaveBeenCalled();

  await tell(other);
  expect(save).toHaveBeenCalledTimes(1);
  expect(await seen()).toEqual(new Map([["a", 2], ["b", 1]]));
  await tell(other);
  expect(save).toHaveBeenCalledTimes(1);
});

test("what could not be saved goes with the next change", async () => {
  const { data, save, tell, seen } = store();
  const later = new Later(data);
  later.add(looked("a", 2));
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  save.mockRejectedValueOnce(new Error("full"));
  await tell(other);
  expect(await seen()).toEqual(new Map([["a", 1]]));
  await tell(other);
  expect(await seen()).toEqual(new Map([["a", 2]]));
});

test("nothing is written for somebody who is no longer followed, or after the store closed", async () => {
  const { data, rows, save, tell, listeners } = store();
  const later = new Later(data);
  later.add(looked("a", 2));
  rows.clear();
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  await tell(other);
  expect(save).not.toHaveBeenCalled();

  later.add(looked("a", 3));
  data.problem = "closed";
  await tell([]);
  expect(listeners.size).toBe(0);
});

test("it is the same one for every screen on a store", () => {
  const { data } = store();
  expect(laterFor(data)).toBe(laterFor(data));
});
