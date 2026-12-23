import { expect, test, vi } from "vitest";
import type { Change, Data } from "../data";

vi.mock("../../engine/saved", () => ({ openRoleplay: (saved: string) => JSON.parse(saved) }));
const { Own } = await import("./holdings.svelte");

/** A store with one story, which answers only when a test says so. */
function store() {
  let name = "old";
  let heard: (changes: Change[]) => void = () => {};
  const waiting: (() => void)[] = [];
  const data = {
    problem: null,
    subscribe: (listener: typeof heard) => {
      // The shelf listens too, and comes first.
      heard = listener;
      return () => {};
    },
    list: (collection: string) => {
      if (collection !== "chat") return Promise.resolve([]);
      const items = [{ id: "story", collection, parent: null, state: "open", content: { id: "story", name } }];
      return new Promise((answer) => waiting.push(() => answer(items)));
    },
  };
  return {
    data: data as unknown as Data,
    waiting,
    change: (to: string) => {
      name = to;
      heard([{ id: "story", collection: "chat", parent: null } as Change]);
    },
  };
}

const names = (own: InstanceType<typeof Own>) => own.all.stories.map(({ content }) => content.name);
const soon = () => new Promise((resolve) => setTimeout(resolve));

test("what changes while it opens, or while it is read again, is not missed", async () => {
  const { data, waiting, change } = store();
  const own = new Own(data);
  const opening = own.open();
  await soon();
  change("synced");
  expect(waiting).toHaveLength(1);
  waiting.shift()!();
  await soon();
  // It reads once more, and is open only then.
  expect(own.opening).toBe(true);
  waiting.shift()!();
  await opening;
  expect(names(own)).toEqual(["synced"]);

  change("newer");
  await soon();
  change("newest");
  change("newest");
  expect(waiting).toHaveLength(1);
  waiting.shift()!();
  await soon();
  expect(waiting).toHaveLength(1);
  waiting.shift()!();
  await soon();
  expect(names(own)).toEqual(["newest"]);
  expect(waiting).toHaveLength(0);
  own.close();
});
