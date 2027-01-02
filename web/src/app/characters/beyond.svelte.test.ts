import { flushSync } from "svelte";
import { expect, test } from "vitest";
import type { Piece } from "../../protocol/Piece";
import type { Change, Item } from "../data";
import { Beyond } from "./beyond.svelte";

const lore = (spoiler: boolean) => ({ state: "open", collection: "lore", content: { spoiler, plan: null, kind: { built_in: "event" } } }) as unknown as Item;
const settled = () => new Promise((done) => setTimeout(done));

function given(records: Map<string, Item>, lying = new Map<string, Item>()) {
  let tell: (changes: Change[]) => void = () => {};
  const data = {
    get: (id: string) => Promise.resolve(records.get(id)),
    getLying: (id: string) => Promise.resolve(lying.get(id)),
    subscribe: (listener: typeof tell) => ((tell = listener), () => {}),
  } as unknown as ConstructorParameters<typeof Beyond>[0];
  const vera = { id: "vera", ties: [...["flood", "fair", "closed", "late"].map((to) => ({ to })), { to: null }] } as unknown as Piece;
  let beyond!: Beyond;
  const stop = $effect.root(() => void (beyond = new Beyond(data, () => [vera])));
  flushSync();
  return { beyond, stop, tell: (id: string) => tell([{ id } as Change]) };
}

test("a surprise that is not on the page is covered, also when it only arrives or changes later", async () => {
  const records = new Map([
    ["flood", lore(true)],
    ["fair", lore(false)],
    ["closed", { state: "damaged", collection: "lore" } as unknown as Item],
  ]);
  const { beyond, stop, tell } = given(records);
  const covered = () => ["vera", "flood", "fair", "closed"].map((id) => beyond.covers(id));
  expect(covered()).toEqual([false, true, true, true]);
  await settled();
  expect(covered()).toEqual([false, true, false, true]);
  // Another device's first look at a story: its lore comes after its people.
  records.set("late", lore(true));
  tell("late");
  await settled();
  expect(beyond.covers("late")).toBe(true);
  records.set("fair", lore(true));
  tell("fair");
  await settled();
  expect(beyond.covers("fair")).toBe(true);
  stop();
});

test("a surprise in the trash can stays covered, and is only a name once it is gone", async () => {
  const lying = new Map([["flood", lore(true)], ["fair", lore(false)]]);
  const { beyond, stop, tell } = given(new Map(), lying);
  await settled();
  expect(["flood", "fair"].map((id) => beyond.covers(id))).toEqual([true, false]);
  lying.delete("flood");
  tell("flood");
  await settled();
  expect(beyond.covers("flood")).toBe(false);
  stop();
});
